import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Camera, CheckCircle2, Lock, RotateCcw, ScanText, Upload, WifiOff } from 'lucide-react'
import { api } from '../services/api'
import { useAsync } from '../services/useAsync'
import { useSesion } from '../services/session'
import { vocabulario } from '../services/vocabulario'
import { puedeCapturar } from '../services/scoring'
import { enmascara, normaliza, validaClaveElector, validaCurp, validaSeccion, validaVigencia } from '../services/validators'
import { contarOffline, eliminarOffline, encolarOffline, listarOffline, type AsistentePendiente } from '../services/offlineQueue'
import { Avatar, ValorMark, Vacio } from '../components/ui'
import CamaraINE from '../components/CamaraINE'
import { leerCredencial, precalentarOcr } from '../services/ocr/leerCredencial'
import { lecturaVacia, type Campo } from '../services/ocr/parseCredencial'

type Borrador = Omit<AsistentePendiente, 'opId' | 'capturadoEn'>
// Catálogo de secciones guardado en el teléfono: la lectura lo usa para detectar una sección mal leída,
// también sin conexión. Son números públicos de la cartografía electoral, no datos personales.
const CLAVE_CATALOGO = 'vot.catalogoSecciones'
function catalogoGuardado(): Set<number> {
  try { return new Set((JSON.parse(localStorage.getItem(CLAVE_CATALOGO) ?? '[]') as unknown[]).filter((n): n is number => typeof n === 'number')) }
  catch { return new Set() }
}

const vacio = (eventoId: string, por: string): Borrador => ({ eventoId, nombre: '', claveElector: '', curp: '', seccion: 0, vigencia: 0, consentimiento: false, registradoPor: por })

function Marco({
  lado,
  url,
  onAbrirCamara,
  onSubirArchivo,
  onRepetir,
}: {
  lado: 'frente' | 'reverso'
  url: string | null
  onAbrirCamara: () => void
  onSubirArchivo: (f: File) => void
  onRepetir: () => void
}) {
  const fileRef = useRef<HTMLInputElement | null>(null)
  return (
    <div>
      <div className="frame">
        {url ? <img src={url} alt={`Foto del ${lado} de la credencial`} /> : (
          <button type="button" className="frame-trigger" onClick={onAbrirCamara}>
            <Camera size={30} />
            <strong>Fotografía el {lado} de la INE</strong>
            <small>Abre la cámara con guía para encuadrar la credencial</small>
          </button>
        )}
        <i className="c tl" /><i className="c tr" /><i className="c bl" /><i className="c br" />
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={e => {
          const f = e.target.files?.[0]
          if (f) onSubirArchivo(f)
          e.target.value = ''
        }}
      />
      <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        {url ? (
          <>
            <button type="button" className="btn ghost sm" onClick={onAbrirCamara}><Camera size={14} />Tomar otra</button>
            <button type="button" className="btn ghost sm" onClick={onRepetir}><RotateCcw size={14} />Quitar</button>
          </>
        ) : (
          <button type="button" className="btn ghost sm" onClick={() => fileRef.current?.click()}>
            <Upload size={14} />Subir foto de galería
          </button>
        )}
      </div>
    </div>
  )
}

export default function Capture() {
  const { id = '' } = useParams()
  const { usuario, workspace } = useSesion()
  const voc = vocabulario(workspace)
  const { data: evento, loading } = useAsync(() => api.obtenerEvento(id), [id])
  const { data: registrados, recargar } = useAsync(() => api.listarAsistentes(id), [id])

  const [paso, setPaso] = useState(0)
  const [camaraLado, setCamaraLado] = useState<'frente' | 'reverso' | null>(null)
  const [frente, setFrente] = useState<string | null>(null)
  const [reverso, setReverso] = useState<string | null>(null)
  // Las fotos se quedan en la memoria del teléfono: solo sirven para leer los datos y nunca se envían.
  const [archivoFrente, setArchivoFrente] = useState<File | null>(null)
  const [archivoReverso, setArchivoReverso] = useState<File | null>(null)
  const [leyendo, setLeyendo] = useState<{ etapa: string; fraccion: number } | null>(null)
  const [dudosos, setDudosos] = useState<Campo[]>([])
  const [avisosLectura, setAvisosLectura] = useState<string[]>([])
  const [leidoAuto, setLeidoAuto] = useState(false)
  const [b, setB] = useState<Borrador>(vacio(id, usuario))
  const [errores, setErrores] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'bad'; texto: string } | null>(null)
  const [enLinea, setEnLinea] = useState(navigator.onLine)
  const [pendientes, setPendientes] = useState(0)
  const galeriaInputRef = useRef<HTMLInputElement | null>(null)

  const sincronizarPendientes = useCallback(async () => {
    const lote = await listarOffline(workspace)
    setPendientes(lote.length)
    if (!navigator.onLine || lote.length === 0) return
    try {
      const resultados = await api.sincronizarAsistentes(lote)
      const resueltos = resultados
        .filter(r => r.ok || r.codigo_error === 'duplicado')
        .map(r => r.op_id)
      await eliminarOffline(resueltos)
      const restantes = await contarOffline(workspace)
      setPendientes(restantes)
      if (resueltos.length > 0) recargar()
    } catch {
      /* sigue sin conexión o sesión expirada: conserva cola cifrada */
    }
  }, [workspace, recargar])

  useEffect(() => {
    const on = () => { setEnLinea(true); void sincronizarPendientes() }
    const off = () => setEnLinea(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    void sincronizarPendientes()
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [sincronizarPendientes])

  useEffect(() => () => { if (frente) URL.revokeObjectURL(frente); if (reverso) URL.revokeObjectURL(reverso) }, [frente, reverso])

  // Con conexión, deja listo el motor de lectura para que después funcione también sin red.
  useEffect(() => { if (navigator.onLine) precalentarOcr() }, [])

  // El mensaje sale arriba de la tarjeta y el botón está abajo: sin desplazarlo, parece que "no pasa nada".
  const msgRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => { if (msg) msgRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }, [msg])

  const [catalogo, setCatalogo] = useState<Set<number>>(catalogoGuardado)
  useEffect(() => {
    if (!navigator.onLine) return
    api.numerosDeSeccion()
      .then(nums => {
        localStorage.setItem(CLAVE_CATALOGO, JSON.stringify(nums))
        setCatalogo(new Set(nums))
      })
      .catch(() => { /* se usa el catálogo guardado */ })
  }, [])

  if (loading) return <p className="muted">Cargando…</p>
  if (!evento) return <Vacio titulo="Ese evento no existe"><Link to="/eventos">Volver a eventos</Link></Vacio>
  if (!puedeCapturar(evento)) {
    return (
      <div className="phone"><div className="phone-b" style={{ textAlign: 'center', padding: 28 }}>
        <Lock size={34} style={{ margin: '0 auto' }} />
        <h3 className="display">La captura aún no está disponible</h3>
        <p className="sub">“{evento.nombre}” es el {evento.fecha}. Solo se abre el día del evento.</p>
        <Link className="btn" to="/eventos"><ArrowLeft size={16} />Volver a eventos</Link>
      </div></div>
    )
  }

  const set = <K extends keyof Borrador>(k: K, v: Borrador[K]) => setB(p => ({ ...p, [k]: v }))

  const aplicarFoto = (lado: 'frente' | 'reverso', archivo: File, previewUrl?: string) => {
    const url = previewUrl ?? URL.createObjectURL(archivo)
    if (lado === 'frente') {
      if (frente) URL.revokeObjectURL(frente)
      setArchivoFrente(archivo)
      setFrente(url)
    } else {
      if (reverso) URL.revokeObjectURL(reverso)
      setArchivoReverso(archivo)
      setReverso(url)
    }
  }

  const leer = async () => {
    if (!archivoFrente) return
    setMsg(null)
    setLeyendo({ etapa: 'Preparando…', fraccion: 0 })
    try {
      const l = await leerCredencial(archivoFrente, archivoReverso, (etapa, fraccion) => setLeyendo({ etapa, fraccion }), {
        seccionesValidas: catalogo.size ? catalogo : undefined,
      })
      if (lecturaVacia(l)) {
        setMsg({ tipo: 'bad', texto: 'No se pudo leer la credencial. Repite la foto encuadrando bien la INE dentro del marco, sin reflejos, o captura los datos a mano.' })
        return
      }
      setB(p => ({ ...p, nombre: l.nombre ?? '', claveElector: l.claveElector ?? '', curp: l.curp ?? '', seccion: l.seccion ?? 0, vigencia: l.vigencia ?? 0 }))
      setDudosos(l.dudosos); setAvisosLectura(l.avisos); setLeidoAuto(true)
      setPaso(2)
    } catch {
      setMsg({ tipo: 'bad', texto: 'No se pudo iniciar la lectura automática (¿es la primera vez y no hay conexión?). Puedes capturar los datos a mano.' })
    } finally { setLeyendo(null) }
  }

  const dudoso = (c: Campo) => leidoAuto && dudosos.includes(c)

  const valida = () => {
    const e: Record<string, string> = {}
    if (b.nombre.trim().length < 5) e.nombre = 'Escribe el nombre completo.'
    if (!validaClaveElector(b.claveElector)) e.claveElector = 'La clave de elector debe tener 18 caracteres.'
    if (!validaCurp(b.curp)) e.curp = 'La CURP debe tener 18 caracteres.'
    if (!validaSeccion(b.seccion)) e.seccion = 'Escribe una sección válida.'
    if (!validaVigencia(b.vigencia)) e.vigencia = 'La credencial está vencida o el año no es válido.'
    if (!b.consentimiento) e.consentimiento = 'Necesitas el consentimiento de la persona para registrarla.'
    setErrores(e)
    // Lleva a la persona al primer dato con error (puede estar fuera de la vista).
    if (Object.keys(e).length) requestAnimationFrame(() => document.querySelector('.err')?.closest('label, .field')?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
    return Object.keys(e).length === 0
  }

  const guardar = async () => {
    setMsg(null)
    if (!valida()) return
    const payload: AsistentePendiente = {
      ...b,
      nombre: b.nombre.trim().toUpperCase(),
      claveElector: normaliza(b.claveElector),
      curp: normaliza(b.curp),
      registradoPor: usuario,
      opId: crypto.randomUUID(),
      metodoCaptura: leidoAuto ? 'escaneo' : 'manual',
      metodoConsentimiento: 'aviso_en_app',
      capturadoEn: new Date().toISOString(),
    }
    try {
      if (!enLinea) {
        await encolarOffline(workspace, payload)
        setPendientes(await contarOffline(workspace))
        setMsg({ tipo: 'ok', texto: 'Sin conexión: guardado cifrado en el dispositivo para enviarlo al reconectar.' })
      } else {
        try {
          await api.registrarAsistente(payload)
          setMsg({ tipo: 'ok', texto: `${voc.Asistente} registrado.` })
          recargar()
        } catch (err) {
          if (!navigator.onLine || (err instanceof TypeError && err.message.toLowerCase().includes('fetch'))) {
            await encolarOffline(workspace, payload)
            setPendientes(await contarOffline(workspace))
            setMsg({ tipo: 'ok', texto: 'Sin red: guardado cifrado en el dispositivo para enviarlo al reconectar.' })
          } else {
            throw err
          }
        }
      }
      setFrente(null); setReverso(null); setArchivoFrente(null); setArchivoReverso(null); setDudosos([]); setAvisosLectura([]); setLeidoAuto(false); setB(vacio(id, usuario)); setErrores({}); setPaso(0)
    } catch (e) {
      const texto = (e as Error).message
      setMsg({ tipo: 'bad', texto: /catálogo/i.test(texto) ? `${texto} Revisa que el número de sección esté bien leído; si es correcto, pide al administrador que la agregue al catálogo.` : texto })
    }
  }

  const PASOS = ['Frente', 'Reverso', 'Datos']

  return (
    <>
      <div className="capture-grid">
      <div className="phone">
        <div className="phone-h">
          <span className="t">
            <Link to="/eventos" className="phone-back" aria-label="Volver a eventos" title="Volver a eventos"><ArrowLeft size={18} /></Link>
            {evento.nombre}
          </span>
          <span className="s">
            <span>{evento.lugar} · {evento.hora}</span>
            <span className="pill-net">{enLinea ? 'En línea' : <><WifiOff size={11} />Sin conexión</>}{pendientes > 0 && ` · ${pendientes} en cola`}</span>
          </span>
        </div>
        <div className="phone-b">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            {voc.politico && <ValorMark valor={evento.valor} />}
            <small className="num">{registrados?.length ?? 0} registrados</small>
          </div>
          <div className="steps" aria-label={`Paso ${paso + 1} de 3`}>{PASOS.map((p, i) => <div key={p} className={i <= paso ? 'on' : ''}><i />{p}</div>)}</div>
          {msg && <div ref={msgRef} className={`msg ${msg.tipo}`} role="status">{msg.texto}</div>}

          {paso === 0 && (<>
            <Marco
              lado="frente"
              url={frente}
              onAbrirCamara={() => setCamaraLado('frente')}
              onSubirArchivo={f => aplicarFoto('frente', f)}
              onRepetir={() => { setArchivoFrente(null); setFrente(null) }}
            />
            <small className="muted">La foto se queda en tu teléfono: solo se usa para leer los datos y no se envía.</small>
            {leyendo ? (
              <div className="leyendo" role="status" aria-live="polite">
                <strong>{leyendo.etapa}</strong>
                <div className="barra"><i style={{ width: `${Math.round(leyendo.fraccion * 100)}%` }} /></div>
                <small>La primera lectura puede tardar un poco más mientras se prepara el motor.</small>
              </div>
            ) : (<>
              {/* El frente basta casi siempre; el reverso solo ayuda a confirmar el nombre y la vigencia. */}
              <button className="btn primary block" disabled={!archivoFrente} onClick={leer}><ScanText size={17} />{archivoReverso ? 'Leer datos de la INE' : 'Leer datos con el frente'}</button>
              <button className="btn block" disabled={!frente} onClick={() => setPaso(1)}>{archivoReverso ? 'Cambiar foto del reverso' : 'Agregar el reverso (más exacto)'}</button>
              <button className="btn ghost" onClick={() => setPaso(2)}>Capturar los datos a mano</button>
            </>)}
          </>)}

          {paso === 1 && (<>
            <Marco
              lado="reverso"
              url={reverso}
              onAbrirCamara={() => setCamaraLado('reverso')}
              onSubirArchivo={f => aplicarFoto('reverso', f)}
              onRepetir={() => { setArchivoReverso(null); setReverso(null) }}
            />
            {leyendo ? (
              <div className="leyendo" role="status" aria-live="polite">
                <strong>{leyendo.etapa}</strong>
                <div className="barra"><i style={{ width: `${Math.round(leyendo.fraccion * 100)}%` }} /></div>
                <small>La primera lectura puede tardar un poco más mientras se prepara el motor.</small>
              </div>
            ) : (<>
              <button className="btn primary block" disabled={!archivoFrente} onClick={leer}><ScanText size={17} />{reverso ? 'Leer datos de la INE' : 'Leer solo con el frente'}</button>
              <button className="btn ghost" onClick={() => setPaso(0)}>Volver al frente</button>
            </>)}
          </>)}

          {paso === 2 && (<>
            {leidoAuto && <div className="msg warn">Compara cada dato con la credencial antes de registrar. {dudosos.length > 0 ? 'Los campos marcados no se leyeron con seguridad.' : 'La lectura pasó las validaciones, pero siempre confirma tú.'}{avisosLectura.map(a => <span key={a} style={{ display: 'block', marginTop: 4 }}>• {a}</span>)}</div>}
            <label className={`field${dudoso('nombre') ? ' dudoso' : ''}`}>Nombre completo<input value={b.nombre} onChange={e => set('nombre', e.target.value)} autoComplete="off" />{errores.nombre && <span className="err">{errores.nombre}</span>}</label>
            <label className={`field${dudoso('claveElector') ? ' dudoso' : ''}`}>Clave de elector<input maxLength={18} value={b.claveElector} onChange={e => set('claveElector', e.target.value.toUpperCase())} autoComplete="off" />{errores.claveElector && <span className="err">{errores.claveElector}</span>}</label>
            <label className={`field${dudoso('curp') ? ' dudoso' : ''}`}>CURP<input maxLength={18} value={b.curp} onChange={e => set('curp', e.target.value.toUpperCase())} autoComplete="off" />{errores.curp && <span className="err">{errores.curp}</span>}</label>
            <div className="form-grid">
              <label className={`field${dudoso('seccion') ? ' dudoso' : ''}`}>Sección<input inputMode="numeric" value={b.seccion || ''} onChange={e => set('seccion', Number(e.target.value.replace(/\D/g, '')))} />{errores.seccion && <span className="err">{errores.seccion}</span>}</label>
              <label className={`field${dudoso('vigencia') ? ' dudoso' : ''}`}>Vigencia (año)<input inputMode="numeric" value={b.vigencia || ''} onChange={e => set('vigencia', Number(e.target.value.replace(/\D/g, '')))} />{errores.vigencia && <span className="err">{errores.vigencia}</span>}</label>
            </div>
            <label className="chk">
              <input type="checkbox" checked={b.consentimiento} onChange={e => set('consentimiento', e.target.checked)} />
              <span>Le informé a la persona el aviso de privacidad y acepta que se registren sus datos.</span>
            </label>
            {errores.consentimiento && <span className="field"><span className="err">{errores.consentimiento}</span></span>}
            <button className="btn primary block" onClick={guardar}><CheckCircle2 size={18} />Registrar {voc.asistente}</button>
            <button className="btn ghost" onClick={() => setPaso(0)}>Cancelar</button>
          </>)}
        </div>
      </div>

      <div className="phone">
        <div className="phone-b">
          <h3 className="display">Registrados en este evento</h3>
          {!registrados || registrados.length === 0 ? <Vacio titulo="Todavía no hay registros">Los {voc.asistentes} aparecerán aquí al registrarlos.</Vacio> : registrados.slice().reverse().map(a => (
            <div key={a.id} className="reg">
              <Avatar nombre={a.nombre} />
              <div><strong style={{ fontWeight: 600 }}>{a.nombre}</strong><br /><small>Clave {enmascara(a.claveElector)} · sección {a.seccion}</small></div>
              <small className="num">{new Date(a.registradoEn).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}</small>
            </div>
          ))}
        </div>
      </div>
      </div>

      {camaraLado && (
        <CamaraINE
          lado={camaraLado}
          onCapturar={(archivo, url) => {
            aplicarFoto(camaraLado, archivo, url)
            setCamaraLado(null)
          }}
          onCerrar={() => setCamaraLado(null)}
          onUsarGaleria={() => galeriaInputRef.current?.click()}
        />
      )}
      <input
        ref={galeriaInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={e => {
          const f = e.target.files?.[0]
          if (f) {
            aplicarFoto(camaraLado ?? (paso === 0 ? 'frente' : 'reverso'), f)
            setCamaraLado(null)
          }
          e.target.value = ''
        }}
      />
    </>
  )
}
