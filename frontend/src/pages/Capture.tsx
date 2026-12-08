import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Camera, CheckCircle2, Lock, RotateCcw, Wand2, WifiOff } from 'lucide-react'
import { api } from '../services/api'
import { useAsync } from '../services/useAsync'
import { useSesion } from '../services/session'
import { puedeCapturar } from '../services/scoring'
import { enmascara, normaliza, validaClaveElector, validaCurp, validaSeccion, validaVigencia } from '../services/validators'
import { contarOffline, eliminarOffline, encolarOffline, listarOffline, type AsistentePendiente } from '../services/offlineQueue'
import { Avatar, ValorMark, Vacio } from '../components/ui'

type Borrador = Omit<AsistentePendiente, 'opId' | 'capturadoEn'>
const vacio = (eventoId: string, por: string): Borrador => ({ eventoId, nombre: '', claveElector: '', curp: '', seccion: 0, vigencia: 0, consentimiento: false, registradoPor: por })

function Marco({ lado, url, onFile, onRepetir }: { lado: 'frente' | 'reverso'; url: string | null; onFile: (f: File) => void; onRepetir: () => void }) {
  return (
    <div>
      <div className="frame">
        {url ? <img src={url} alt={`Foto del ${lado} de la credencial`} /> : (
          <label>
            <Camera size={30} />
            <strong>Fotografía el {lado}</strong>
            <small>Alinea la credencial dentro del marco</small>
            <input type="file" accept="image/*" capture="environment" onChange={e => e.target.files?.[0] && onFile(e.target.files[0])} />
          </label>
        )}
        <i className="c tl" /><i className="c tr" /><i className="c bl" /><i className="c br" />
      </div>
      {url && <button className="btn ghost sm" style={{ marginTop: 8 }} onClick={onRepetir}><RotateCcw size={14} />Repetir foto</button>}
    </div>
  )
}

export default function Capture() {
  const { id = '' } = useParams()
  const { usuario, workspace } = useSesion()
  const { data: evento, loading } = useAsync(() => api.obtenerEvento(id), [id])
  const { data: registrados, recargar } = useAsync(() => api.listarAsistentes(id), [id])

  const [paso, setPaso] = useState(0)
  const [frente, setFrente] = useState<string | null>(null)
  const [reverso, setReverso] = useState<string | null>(null)
  const [b, setB] = useState<Borrador>(vacio(id, usuario))
  const [errores, setErrores] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'bad'; texto: string } | null>(null)
  const [enLinea, setEnLinea] = useState(navigator.onLine)
  const [pendientes, setPendientes] = useState(0)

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

  // DEMO: la lectura real (OCR) se conectará al backend. Aquí solo se rellenan datos de ejemplo.
  const leerDemo = () => {
    const n = Math.floor(Math.random() * 90000) + 10000
    const seccionesDemo = [101, 102, 103, 104, 105, 201, 301, 401, 501, 601, 701]
    setB(p => ({ ...p, nombre: 'PERSONA DE EJEMPLO', claveElector: `PRZJEM90010131H${String(n).slice(0, 3)}`, curp: `PEJP900101HYNRRS0${n % 10}`, seccion: seccionesDemo[n % seccionesDemo.length], vigencia: new Date().getFullYear() + 4 }))
    setPaso(2)
  }

  const valida = () => {
    const e: Record<string, string> = {}
    if (b.nombre.trim().length < 5) e.nombre = 'Escribe el nombre completo.'
    if (!validaClaveElector(b.claveElector)) e.claveElector = 'La clave de elector debe tener 18 caracteres.'
    if (!validaCurp(b.curp)) e.curp = 'La CURP debe tener 18 caracteres.'
    if (!validaSeccion(b.seccion)) e.seccion = 'Escribe una sección válida.'
    if (!validaVigencia(b.vigencia)) e.vigencia = 'La credencial está vencida o el año no es válido.'
    if (!b.consentimiento) e.consentimiento = 'Necesitas el consentimiento de la persona para registrarla.'
    setErrores(e)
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
      metodoCaptura: frente || reverso ? 'escaneo' : 'manual',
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
          setMsg({ tipo: 'ok', texto: 'Asistente registrado.' })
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
      setFrente(null); setReverso(null); setB(vacio(id, usuario)); setErrores({}); setPaso(0)
    } catch (e) { setMsg({ tipo: 'bad', texto: (e as Error).message }) }
  }

  const PASOS = ['Frente', 'Reverso', 'Datos']

  return (
    <>
      <p style={{ marginBottom: 12, textAlign: 'center' }}><Link to="/eventos" style={{ textDecoration: 'none' }}><ArrowLeft size={14} style={{ verticalAlign: -2 }} /> Volver a eventos</Link></p>
      <div className="capture-grid">
      <div className="phone">
        <div className="phone-h">
          <span className="t">{evento.nombre}</span>
          <span className="s">
            <span>{evento.lugar} · {evento.hora}</span>
            <span className="pill-net">{enLinea ? 'En línea' : <><WifiOff size={11} />Sin conexión</>}{pendientes > 0 && ` · ${pendientes} en cola`}</span>
          </span>
        </div>
        <div className="phone-b">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <ValorMark valor={evento.valor} />
            <small className="num">{registrados?.length ?? 0} registrados</small>
          </div>
          <div className="steps" aria-label={`Paso ${paso + 1} de 3`}>{PASOS.map((p, i) => <div key={p} className={i <= paso ? 'on' : ''}><i />{p}</div>)}</div>
          {msg && <div className={`msg ${msg.tipo}`} role="status">{msg.texto}</div>}

          {paso === 0 && (<>
            <Marco lado="frente" url={frente} onFile={f => setFrente(URL.createObjectURL(f))} onRepetir={() => setFrente(null)} />
            <button className="btn primary block" disabled={!frente} onClick={() => setPaso(1)}>Continuar con el reverso</button>
            <button className="btn ghost" onClick={() => setPaso(2)}>Capturar los datos a mano</button>
          </>)}

          {paso === 1 && (<>
            <Marco lado="reverso" url={reverso} onFile={f => setReverso(URL.createObjectURL(f))} onRepetir={() => setReverso(null)} />
            <button className="btn primary block" disabled={!reverso} onClick={leerDemo}><Wand2 size={17} />Leer datos (demo)</button>
            <button className="btn ghost" onClick={() => setPaso(0)}>Volver al frente</button>
          </>)}

          {paso === 2 && (<>
            <div className="msg warn">Revisa los datos antes de registrar. La lectura automática está en modo demostración.</div>
            <label className="field">Nombre completo<input value={b.nombre} onChange={e => set('nombre', e.target.value)} autoComplete="off" />{errores.nombre && <span className="err">{errores.nombre}</span>}</label>
            <label className="field">Clave de elector<input maxLength={18} value={b.claveElector} onChange={e => set('claveElector', e.target.value.toUpperCase())} autoComplete="off" />{errores.claveElector && <span className="err">{errores.claveElector}</span>}</label>
            <label className="field">CURP<input maxLength={18} value={b.curp} onChange={e => set('curp', e.target.value.toUpperCase())} autoComplete="off" />{errores.curp && <span className="err">{errores.curp}</span>}</label>
            <div className="form-grid">
              <label className="field">Sección<input inputMode="numeric" value={b.seccion || ''} onChange={e => set('seccion', Number(e.target.value.replace(/\D/g, '')))} />{errores.seccion && <span className="err">{errores.seccion}</span>}</label>
              <label className="field">Vigencia (año)<input inputMode="numeric" value={b.vigencia || ''} onChange={e => set('vigencia', Number(e.target.value.replace(/\D/g, '')))} />{errores.vigencia && <span className="err">{errores.vigencia}</span>}</label>
            </div>
            <label className="chk">
              <input type="checkbox" checked={b.consentimiento} onChange={e => set('consentimiento', e.target.checked)} />
              <span>Le informé a la persona el aviso de privacidad y acepta que se registren sus datos.</span>
            </label>
            {errores.consentimiento && <span className="field"><span className="err">{errores.consentimiento}</span></span>}
            <button className="btn primary block" onClick={guardar}><CheckCircle2 size={18} />Registrar asistente</button>
            <button className="btn ghost" onClick={() => setPaso(0)}>Cancelar</button>
          </>)}
        </div>
      </div>

      <div className="phone">
        <div className="phone-b">
          <h3 className="display">Registrados en este evento</h3>
          {!registrados || registrados.length === 0 ? <Vacio titulo="Todavía no hay registros">Los asistentes aparecerán aquí al registrarlos.</Vacio> : registrados.slice().reverse().map(a => (
            <div key={a.id} className="reg">
              <Avatar nombre={a.nombre} />
              <div><strong style={{ fontWeight: 600 }}>{a.nombre}</strong><br /><small>Clave {enmascara(a.claveElector)} · sección {a.seccion}</small></div>
              <small className="num">{new Date(a.registradoEn).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}</small>
            </div>
          ))}
        </div>
      </div>
      </div>
    </>
  )
}
