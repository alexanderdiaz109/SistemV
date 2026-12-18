import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Flashlight, FlashlightOff, RefreshCw, X } from 'lucide-react'
import { analizarCuadro, desplazamientoOrillas, evaluar, MENSAJE, UMBRALES, UMBRALES_RELAJADOS, type Estado, type Orillas } from '../services/ocr/calidadCuadro'

interface CamaraINEProps {
  lado: 'frente' | 'reverso'
  onCapturar: (archivo: File, previewUrl: string) => void
  onCerrar: () => void
  onUsarGaleria: () => void
}

interface Region { sx: number; sy: number; sw: number; sh: number }

const ANCHO_ANALISIS = 320    // px del cuadro chico que se analiza (rápido y suficiente)
const CADA_MS = 100           // ~10 revisiones por segundo
const LISTOS_SEGUIDOS = 2     // ~0.2 s estable antes de disparar
const HISTORIAL_NITIDEZ = 6   // ~0.6 s para comparar contra la mejor nitidez reciente
const RELAJAR_TRAS_MS = 1200  // encuadrada pero sin cumplir lo estricto: se aceptan umbrales relajados
const TOMAS = 3               // cuadros de la ráfaga; se usa el más nítido
const ENTRE_TOMAS_MS = 50

/**
 * Visor en vivo con marco CR-80 (85.6 × 54 mm). Revisa el video varias veces por segundo y,
 * cuando ve las cuatro orillas de la credencial, nítida, quieta y sin reflejos, toma la foto sola
 * (la más nítida de tres cuadros seguidos) y la recorta a las orillas de la credencial.
 * El botón "Capturar" sigue disponible para hacerlo a mano.
 */
export default function CamaraINE({ lado, onCapturar, onCerrar, onUsarGaleria }: CamaraINEProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const guideRef = useRef<HTMLDivElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const capturandoRef = useRef(false)

  const [listo, setListo] = useState(false)
  const [error, setError] = useState('')
  const [soportaFlash, setSoportaFlash] = useState(false)
  const [flashOn, setFlashOn] = useState(false)
  const [capturando, setCapturando] = useState(false)
  const [estado, setEstado] = useState<Estado>('buscando')
  const [avance, setAvance] = useState(0)

  const detener = useCallback(() => {
    if (streamRef.current) {
      for (const t of streamRef.current.getTracks()) t.stop()
      streamRef.current = null
    }
  }, [])

  const iniciar = useCallback(async () => {
    setError('')
    setListo(false)
    detener()
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Tu navegador no permite abrir la cámara en vivo aquí. Usa “Subir foto”.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } },
      })
      streamRef.current = stream
      const video = videoRef.current
      if (video) {
        video.srcObject = stream
        await video.play()
      }
      const track = stream.getVideoTracks()[0]
      if (track) {
        try {
          const caps = track.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean; focusMode?: string[] }) | undefined
          if (caps?.torch) setSoportaFlash(true)
          if (caps?.focusMode?.includes('continuous')) {
            await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] })
          }
        } catch {
          /* capacidades opcionales según dispositivo */
        }
      }
      setListo(true)
    } catch {
      setError('No se pudo acceder a la cámara. Revisa el permiso del navegador o usa “Subir foto”.')
    }
  }, [detener])

  useEffect(() => {
    void iniciar()
    return detener
  }, [iniciar, detener])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCerrar() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCerrar])

  /** Área del marco guía en píxeles reales del video (el video se muestra con object-fit: cover). */
  const regionGuia = useCallback((): Region | null => {
    const video = videoRef.current
    const guide = guideRef.current
    if (!video || !guide || !video.videoWidth || !video.videoHeight) return null
    const vRect = video.getBoundingClientRect()
    const gRect = guide.getBoundingClientRect()
    const vw = video.videoWidth, vh = video.videoHeight
    const scale = Math.max(vRect.width / vw, vRect.height / vh)
    const offsetX = (vw * scale - vRect.width) / 2
    const offsetY = (vh * scale - vRect.height) / 2
    const sx = Math.max(0, (gRect.left - vRect.left + offsetX) / scale)
    const sy = Math.max(0, (gRect.top - vRect.top + offsetY) / scale)
    return { sx, sy, sw: Math.min(vw - sx, gRect.width / scale), sh: Math.min(vh - sy, gRect.height / scale) }
  }, [])

  const toggleFlash = async () => {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track) return
    const next = !flashOn
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] })
      setFlashOn(next)
    } catch {
      /* el dispositivo rechazó torch */
    }
  }

  const enfocar = async () => {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track) return
    try {
      await track.applyConstraints({ advanced: [{ focusMode: 'single-shot' } as MediaTrackConstraintSet] })
      await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] })
    } catch {
      /* el dispositivo controla el enfoque automáticamente */
    }
  }

  /**
   * Toma la foto. Con `orillas` (captura automática) toma tres cuadros seguidos, se queda con el más
   * nítido y lo recorta a las orillas de la credencial; sin ellas, recorta al marco guía.
   */
  const tomarFoto = useCallback(async (orillas?: Orillas, mov = 0) => {
    const video = videoRef.current
    const guia = regionGuia()
    if (!video || !guia || capturandoRef.current) return
    capturandoRef.current = true
    setCapturando(true)
    try {
      let r: Region
      if (orillas && orillas.arriba !== null && orillas.abajo !== null && orillas.izquierda !== null && orillas.derecha !== null) {
        // Margen para no cortar la orilla; si la mano se está moviendo, la credencial puede correrse
        // entre la revisión y la ráfaga, así que el margen crece con el movimiento medido.
        const extra = Math.min(0.05, mov * 1.5)
        const mx = 0.015 + extra, my = 0.025 + extra
        const x0 = Math.max(0, orillas.izquierda - mx), x1 = Math.min(1, orillas.derecha + mx)
        const y0 = Math.max(0, orillas.arriba - my), y1 = Math.min(1, orillas.abajo + my)
        r = { sx: guia.sx + guia.sw * x0, sy: guia.sy + guia.sh * y0, sw: guia.sw * (x1 - x0), sh: guia.sh * (y1 - y0) }
      } else {
        const px = guia.sw * 0.02, py = guia.sh * 0.02
        const sx = Math.max(0, guia.sx - px), sy = Math.max(0, guia.sy - py)
        r = { sx, sy, sw: Math.min(video.videoWidth - sx, guia.sw + 2 * px), sh: Math.min(video.videoHeight - sy, guia.sh + 2 * py) }
      }

      const tomas = orillas ? TOMAS : 1
      let mejor: HTMLCanvasElement | null = null
      let mejorNitidez = -1
      for (let i = 0; i < tomas; i++) {
        if (i > 0) await new Promise(res => setTimeout(res, ENTRE_TOMAS_MS))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(r.sw))
        canvas.height = Math.max(1, Math.round(r.sh))
        const ctx = canvas.getContext('2d', { willReadFrequently: tomas > 1 })!
        ctx.drawImage(video, r.sx, r.sy, r.sw, r.sh, 0, 0, canvas.width, canvas.height)
        if (tomas === 1) { mejor = canvas; break }
        // Compara nitidez en una copia chica
        const chico = document.createElement('canvas')
        chico.width = ANCHO_ANALISIS
        chico.height = Math.max(1, Math.round(ANCHO_ANALISIS * canvas.height / canvas.width))
        const cctx = chico.getContext('2d', { willReadFrequently: true })!
        cctx.drawImage(canvas, 0, 0, chico.width, chico.height)
        const n = analizarCuadro(cctx.getImageData(0, 0, chico.width, chico.height)).nitidez
        if (n > mejorNitidez) { mejorNitidez = n; mejor = canvas }
      }
      if (!mejor) return

      navigator.vibrate?.(60)
      // JPEG de alta calidad: se codifica mucho más rápido que PNG en el teléfono y el OCR lee igual.
      const blob = await new Promise<Blob>((resolve, reject) =>
        mejor!.toBlob(b => (b ? resolve(b) : reject(new Error('No se pudo generar la imagen.'))), 'image/jpeg', 0.95),
      )
      const archivo = new File([blob], `ine-${lado}-${Date.now()}.jpg`, { type: 'image/jpeg' })
      const previewUrl = URL.createObjectURL(blob)
      detener()
      onCapturar(archivo, previewUrl)
    } finally {
      capturandoRef.current = false
      setCapturando(false)
    }
  }, [regionGuia, detener, onCapturar, lado])

  // Revisión continua del video para la captura automática.
  useEffect(() => {
    if (!listo || error) return
    const chico = document.createElement('canvas')
    const ctx = chico.getContext('2d', { willReadFrequently: true })!
    let anterior: Orillas | null = null
    let seguidos = 0
    let encuadradaDesde = 0
    const historial: number[] = []

    const id = window.setInterval(() => {
      const video = videoRef.current
      const guia = regionGuia()
      if (!video || !guia || capturandoRef.current || document.hidden) return
      chico.width = ANCHO_ANALISIS
      chico.height = Math.max(1, Math.round(ANCHO_ANALISIS * guia.sh / guia.sw))
      ctx.drawImage(video, guia.sx, guia.sy, guia.sw, guia.sh, 0, 0, chico.width, chico.height)
      const img = ctx.getImageData(0, 0, chico.width, chico.height)
      const calidad = analizarCuadro(img)
      const mov = anterior ? desplazamientoOrillas(anterior, calidad.orillas) : 1
      anterior = calidad.orillas

      // Cuánto tiempo lleva la credencial encuadrada (4 orillas y llenando el marco).
      const ahora = performance.now()
      const encuadrada = calidad.orillasVistas === 4 && (calidad.ocupacion ?? 0) >= 0.72
      if (!encuadrada) encuadradaDesde = 0
      else if (!encuadradaDesde) encuadradaDesde = ahora
      const relajar = encuadradaDesde > 0 && ahora - encuadradaDesde >= RELAJAR_TRAS_MS

      historial.push(calidad.nitidez)
      if (historial.length > HISTORIAL_NITIDEZ) historial.shift()
      let e = evaluar(calidad, mov, relajar ? UMBRALES_RELAJADOS : UMBRALES)
      // Además del mínimo absoluto, debe estar cerca de la mejor nitidez reciente (el enfoque ya terminó).
      if (e === 'listo' && !relajar && calidad.nitidez < 0.6 * Math.max(...historial)) e = 'borrosa'

      seguidos = e === 'listo' ? seguidos + 1 : 0
      setEstado(e)
      setAvance(Math.min(1, seguidos / LISTOS_SEGUIDOS))
      if (seguidos >= LISTOS_SEGUIDOS) {
        seguidos = 0
        void tomarFoto(calidad.orillas, mov)
      }
    }, CADA_MS)
    return () => window.clearInterval(id)
  }, [listo, error, regionGuia, tomarFoto])

  const bien = estado === 'listo' || capturando
  // Color del visor: blanco mientras busca, amarillo cuando hay que ajustar algo, verde cuando está lista.
  const tono = bien ? 'ok' : estado === 'buscando' ? 'buscando' : 'ajusta'

  return (
    <div className="cam-overlay" role="dialog" aria-modal="true" aria-label={`Cámara para ${lado} de la INE`}>
      <div className="cam-top">
        <div>
          <strong>{lado === 'frente' ? 'Frente de la INE' : 'Reverso de la INE'}</strong>
          <small>Llena el marco con la credencial. La foto se toma sola cuando se ve bien.</small>
        </div>
        <button type="button" className="cam-icon" onClick={onCerrar} aria-label="Cerrar cámara">
          <X size={20} />
        </button>
      </div>

      <div className="cam-stage" onClick={() => void enfocar()}>
        <video ref={videoRef} playsInline muted autoPlay className="cam-video" />

        {!error && (
          <div className="cam-mask">
            {listo && (
              <div className={`cam-estado ${tono}`} role="status" aria-live="polite">
                {capturando ? '¡Listo! Tomando la foto…' : MENSAJE[estado]}
              </div>
            )}
            <div ref={guideRef} className={`cam-guide ${tono}`} aria-hidden="true">
              <i className="c tl" /><i className="c tr" /><i className="c bl" /><i className="c br" />
              {estado === 'buscando' && (lado === 'frente' ? (
                <div className="cam-hint frente">
                  <span className="cam-hint-top">INSTITUTO NACIONAL ELECTORAL</span>
                  <span className="cam-hint-photo">Foto</span>
                </div>
              ) : (
                <div className="cam-hint reverso">
                  <span className="cam-hint-mrz">IDMEX &lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;</span>
                </div>
              ))}
              {avance > 0 && <span className="cam-avance" style={{ transform: `scaleX(${avance})` }} />}
            </div>
          </div>
        )}

        {capturando && <div className="cam-flash" aria-hidden="true" />}

        {error && (
          <div className="cam-err">
            <p>{error}</p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
              <button type="button" className="btn" onClick={() => void iniciar()}><RefreshCw size={16} />Reintentar</button>
              <button type="button" className="btn primary" onClick={() => { detener(); onCerrar(); onUsarGaleria() }}>Subir foto</button>
            </div>
          </div>
        )}
      </div>

      <div className="cam-bar">
        {soportaFlash ? (
          <button type="button" className="cam-icon" onClick={() => void toggleFlash()} aria-label={flashOn ? 'Apagar flash' : 'Encender flash'} aria-pressed={flashOn}>
            {flashOn ? <FlashlightOff size={20} /> : <Flashlight size={20} />}
          </button>
        ) : <span style={{ width: 44 }} />}

        <button
          type="button"
          className="cam-shutter"
          disabled={!listo || capturando}
          onClick={() => void tomarFoto()}
          aria-label="Capturar foto de la INE a mano"
        >
          <Camera size={22} />
          <span>{capturando ? 'Recortando…' : 'Capturar'}</span>
        </button>

        <button type="button" className="cam-link" onClick={() => { detener(); onCerrar(); onUsarGaleria() }}>
          Subir foto
        </button>
      </div>
    </div>
  )
}
