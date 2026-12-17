import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Flashlight, FlashlightOff, RefreshCw, X } from 'lucide-react'

interface CamaraINEProps {
  lado: 'frente' | 'reverso'
  onCapturar: (archivo: File, previewUrl: string) => void
  onCerrar: () => void
  onUsarGaleria: () => void
}

/**
 * Visor en vivo con marco CR-80 (85.6 × 54 mm) que delimita exactamente donde colocar
 * la credencial INE y recorta la imagen capturada al área del marco para mejorar el OCR.
 */
export default function CamaraINE({ lado, onCapturar, onCerrar, onUsarGaleria }: CamaraINEProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const guideRef = useRef<HTMLDivElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)

  const [listo, setListo] = useState(false)
  const [error, setError] = useState('')
  const [soportaFlash, setSoportaFlash] = useState(false)
  const [flashOn, setFlashOn] = useState(false)
  const [capturando, setCapturando] = useState(false)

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
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 2560 },
          height: { ideal: 1440 },
        },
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

  const tomarFoto = async () => {
    const video = videoRef.current
    const guide = guideRef.current
    if (!video || !guide || !video.videoWidth || !video.videoHeight) return
    setCapturando(true)
    try {
      const vRect = video.getBoundingClientRect()
      const gRect = guide.getBoundingClientRect()

      // Mapea coordenadas visibles (object-fit: cover) a píxeles reales del sensor de video.
      const vw = video.videoWidth
      const vh = video.videoHeight
      const scale = Math.max(vRect.width / vw, vRect.height / vh)
      const renderedW = vw * scale
      const renderedH = vh * scale
      const offsetX = (renderedW - vRect.width) / 2
      const offsetY = (renderedH - vRect.height) / 2

      const relX = gRect.left - vRect.left + offsetX
      const relY = gRect.top - vRect.top + offsetY

      // Margen mínimo del 2% alrededor del marco para no cortar bordes útiles.
      const padX = (gRect.width / scale) * 0.02
      const padY = (gRect.height / scale) * 0.02

      const sx = Math.max(0, Math.round(relX / scale - padX))
      const sy = Math.max(0, Math.round(relY / scale - padY))
      const sw = Math.min(vw - sx, Math.round((gRect.width / scale) + padX * 2))
      const sh = Math.min(vh - sy, Math.round((gRect.height / scale) + padY * 2))

      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, sw)
      canvas.height = Math.max(1, sh)
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)

      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(b => (b ? resolve(b) : reject(new Error('No se pudo generar la imagen.'))), 'image/png'),
      )
      const archivo = new File([blob], `ine-${lado}-${Date.now()}.png`, { type: 'image/png' })
      const previewUrl = URL.createObjectURL(blob)
      detener()
      onCapturar(archivo, previewUrl)
    } finally {
      setCapturando(false)
    }
  }

  return (
    <div className="cam-overlay" role="dialog" aria-modal="true" aria-label={`Cámara para ${lado} de la INE`}>
      <div className="cam-top">
        <div>
          <strong>{lado === 'frente' ? 'Frente de la INE' : 'Reverso de la INE'}</strong>
          <small>Encuadra la credencial completa dentro del rectángulo, sin reflejos</small>
        </div>
        <button type="button" className="cam-icon" onClick={onCerrar} aria-label="Cerrar cámara">
          <X size={20} />
        </button>
      </div>

      <div className="cam-stage" onClick={() => void enfocar()}>
        <video ref={videoRef} playsInline muted autoPlay className="cam-video" />

        {!error && (
          <div className="cam-mask" aria-hidden="true">
            <div ref={guideRef} className="cam-guide">
              <i className="c tl" /><i className="c tr" /><i className="c bl" /><i className="c br" />
              {lado === 'frente' ? (
                <div className="cam-hint frente">
                  <span className="cam-hint-top">INSTITUTO NACIONAL ELECTORAL</span>
                  <span className="cam-hint-photo">Foto</span>
                </div>
              ) : (
                <div className="cam-hint reverso">
                  <span className="cam-hint-mrz">IDMEX &lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;</span>
                </div>
              )}
            </div>
          </div>
        )}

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
          aria-label="Capturar foto de la INE"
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
