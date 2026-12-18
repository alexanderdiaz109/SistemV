import { useEffect, useState, type FormEvent } from 'react'
import { Check, KeyRound, Minus, Plus, SlidersHorizontal, Smartphone, Trash2 } from 'lucide-react'
import { api } from '../services/api'
import { useAsync } from '../services/useAsync'
import { fechaCorta } from '../services/format'
import { NOMBRE_ROL, PERMISOS, useSesion, type Permiso } from '../services/session'
import { vocabulario } from '../services/vocabulario'
import { Avatar, Modal, Panel, PasswordInput, Seg, Vacio } from '../components/ui'
import type { Configuracion, Role, Usuario } from '../types'

const FILAS: { p: Permiso; label: string }[] = [
  { p: 'dashboard', label: 'Ver el resumen' }, { p: 'eventos:crear', label: 'Crear eventos' }, { p: 'eventos:capturar', label: 'Capturar registros el día del evento' },
  { p: 'mapa', label: 'Ver el mapa' }, { p: 'personas', label: 'Consultar personas' }, { p: 'etiquetar', label: 'Etiquetar personas' }, { p: 'usuarios', label: 'Administrar usuarios' },
]

type TabAdmin = 'equipo' | 'config' | 'bitacora'

export default function Users() {
  const { workspace } = useSesion()
  const politico = vocabulario(workspace).politico
  const { data: usuarios, recargar } = useAsync(() => api.listarUsuarios(), [workspace])
  const { data: dispositivos, recargar: recargarDisp } = useAsync(() => api.listarDispositivos(), [workspace])
  const [tab, setTab] = useState<TabAdmin>('equipo')
  const [abierto, setAbierto] = useState(false)
  const [abiertoDisp, setAbiertoDisp] = useState(false)
  const [resetUser, setResetUser] = useState<Usuario | null>(null)
  const roles = Object.keys(NOMBRE_ROL) as Role[]

  const toggleActivo = async (id: string, activo: boolean) => {
    await api.actualizarUsuario(id, { activo: !activo })
    recargar()
  }

  const cambiarRol = async (id: string, rol: Role) => {
    await api.actualizarUsuario(id, { rol })
    recargar()
  }

  const revocar = async (id: string) => {
    await api.revocarDispositivo(id)
    recargarDisp()
  }

  return (
    <>
      <div className="page-head">
        <div><h1>Administración</h1><p>Equipo, teléfonos autorizados, parámetros {politico ? 'de campaña' : 'de la organización'} y bitácora de auditoría.</p></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn" onClick={() => setAbiertoDisp(true)} disabled={!usuarios?.length}>
            <Smartphone size={17} />Autorizar dispositivo
          </button>
          <button className="btn primary" onClick={() => setAbierto(true)}>
            <Plus size={17} />Nuevo usuario
          </button>
        </div>
      </div>

      <div style={{ marginBottom: 16 }}>
        <Seg<TabAdmin>
          label="Sección de administración"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'equipo', label: 'Equipo y dispositivos' },
            { value: 'config', label: 'Parámetros' },
            { value: 'bitacora', label: 'Bitácora' },
          ]}
        />
      </div>

      {tab === 'equipo' && (
        <>
          <div className="grid cols-7-5">
            <Panel title="Equipo">
              {!usuarios ? <p className="muted">Cargando…</p> : (
                <div className="table-wrap"><table className="tbl">
                  <thead><tr><th>Persona</th><th>Rol</th><th>Estado</th><th>Último acceso</th><th /></tr></thead>
                  <tbody>{usuarios.map(u => (
                    <tr key={u.id}>
                      <td><div className="who"><Avatar nombre={u.nombre} /><div><strong style={{ fontWeight: 600 }}>{u.nombre}</strong><br /><small>{u.correo}</small></div></div></td>
                      <td>
                        <select className="select-sm" aria-label={`Rol de ${u.nombre}`} value={u.rol} onChange={e => void cambiarRol(u.id, e.target.value as Role)}>
                          {roles.map(r => <option key={r} value={r}>{NOMBRE_ROL[r]}</option>)}
                        </select>
                      </td>
                      <td>
                        <button type="button" className={`chip ${u.activo ? '' : 'off'}`} onClick={() => toggleActivo(u.id, u.activo)} title="Cambiar estado activo/inactivo">
                          <span className="dot" style={{ background: u.activo ? 'var(--accent-mark)' : 'var(--line-strong)' }} />
                          {u.activo ? 'Activo' : 'Inactivo'}
                        </button>
                      </td>
                      <td><small>{u.ultimoAcceso ? fechaCorta(u.ultimoAcceso.slice(0, 10)) : 'Sin acceso'}</small></td>
                      <td style={{ textAlign: 'right' }}>
                        <button type="button" className="btn sm ghost" onClick={() => setResetUser(u)} title="Restablecer contraseña" aria-label={`Restablecer contraseña de ${u.nombre}`}>
                          <KeyRound size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </Panel>
            <Panel title="Qué puede hacer cada rol">
              <div className="table-wrap"><table className="tbl">
                <thead><tr><th>Permiso</th>{roles.map(r => <th key={r} style={{ textAlign: 'center' }}>{NOMBRE_ROL[r]}</th>)}</tr></thead>
                <tbody>{FILAS.filter(f => politico || f.p !== 'etiquetar').map(f => (
                  <tr key={f.p}><td>{f.label}</td>{roles.map(r => (
                    <td key={r}><span className="perm">{PERMISOS[r].includes(f.p)
                      ? <><Check size={18} color="var(--accent-mark)" /><span className="sr-only" style={{ position: 'absolute', left: -9999 }}>Sí</span></>
                      : <><Minus size={18} color="var(--muted)" /><span className="sr-only" style={{ position: 'absolute', left: -9999 }}>No</span></>}</span></td>
                  ))}</tr>
                ))}</tbody>
              </table></div>
            </Panel>
          </div>

          <div style={{ marginTop: 16 }}>
            <Panel title="Dispositivos autorizados" sub="Los teléfonos son personales: puedes revocar el acceso si alguno se extravía o cambia de manos.">
              {!dispositivos ? <p className="muted">Cargando…</p> : dispositivos.length === 0 ? (
                <Vacio titulo="Sin dispositivos registrados">Autoriza un teléfono con el botón “Autorizar dispositivo”.</Vacio>
              ) : (
                <div className="table-wrap"><table className="tbl">
                  <thead><tr><th>Dispositivo</th><th>Usuario</th><th>Registrado</th><th>Estado</th><th /></tr></thead>
                  <tbody>{dispositivos.map(d => {
                    const revocado = Boolean(d.revocadoEn)
                    return (
                      <tr key={d.id}>
                        <td><strong style={{ fontWeight: 600 }}>{d.nombre ?? 'Teléfono sin nombre'}</strong></td>
                        <td>{d.usuarioNombre ?? d.usuarioId}</td>
                        <td><small>{fechaCorta(d.registradoEn.slice(0, 10))}</small></td>
                        <td>
                          <span className={`chip ${revocado ? 'off' : ''}`}>
                            <span className="dot" style={{ background: revocado ? 'var(--down)' : 'var(--accent-mark)' }} />
                            {revocado ? 'Revocado' : 'Autorizado'}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {!revocado && (
                            <button type="button" className="btn sm ghost" style={{ color: 'var(--down)' }} onClick={() => void revocar(d.id)}>
                              <Trash2 size={14} />Revocar
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}</tbody>
                </table></div>
              )}
            </Panel>
          </div>
        </>
      )}

      {tab === 'config' && <PanelConfiguracion />}
      {tab === 'bitacora' && <PanelBitacora />}

      {abierto && <NuevoUsuario onClose={() => setAbierto(false)} onCreado={() => { setAbierto(false); recargar() }} />}
      {resetUser && <ResetPasswordModal user={resetUser} onClose={() => setResetUser(null)} onGuardado={() => { setResetUser(null); recargar() }} />}
      {abiertoDisp && usuarios && (
        <NuevoDispositivo
          usuarios={usuarios}
          onClose={() => setAbiertoDisp(false)}
          onCreado={() => { setAbiertoDisp(false); recargarDisp() }}
        />
      )}
    </>
  )
}

function PanelConfiguracion() {
  const { workspace } = useSesion()
  const politico = vocabulario(workspace).politico
  const { data: cfg, recargar } = useAsync(() => api.obtenerConfiguracion(), [])
  const [f, setF] = useState<Configuracion | null>(null)
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'bad'; texto: string } | null>(null)

  useEffect(() => {
    if (cfg) setF(cfg)
  }, [cfg])

  if (!f) return <p className="muted">Cargando parámetros…</p>

  const set = <K extends keyof Configuracion>(k: K, v: number) => setF(p => (p ? { ...p, [k]: v } : p))

  const guardar = async (e: FormEvent) => {
    e.preventDefault()
    setMsg(null)
    try {
      await api.actualizarConfiguracion(f)
      setMsg({ tipo: 'ok', texto: 'Parámetros guardados.' })
      recargar()
    } catch (err) {
      setMsg({ tipo: 'bad', texto: (err as Error).message })
    }
  }

  return (
    <Panel title="Parámetros de la organización" sub={politico ? 'Reglas de puntuación de afinidad, zona a reforzar y alertas de aforo.' : 'Alertas de aforo de los eventos.'}>
      <form onSubmit={guardar} style={{ display: 'grid', gap: 16 }}>
        <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          {politico && <>
          <label className="field">Escala de afinidad
            <input type="number" step="0.5" min="0.5" value={f.afinidadEscala} onChange={e => set('afinidadEscala', Number(e.target.value))} required />
            <small>Mayor escala exige más eventos para llegar a 100.</small>
          </label>
          <label className="field">Zona reforzar · margen (pts)
            <input type="number" step="0.5" min="0" value={f.zonaMargenPts} onChange={e => set('zonaMargenPts', Number(e.target.value))} required />
          </label>
          <label className="field">Zona reforzar · asistentes (&lt;)
            <input type="number" step="1" min="0" value={f.zonaAsistentes} onChange={e => set('zonaAsistentes', Number(e.target.value))} required />
          </label>
          </>}
          <label className="field">Alerta de aforo (%)
            <input type="number" step="1" min="1" max="100" value={f.alertaAforoPct} onChange={e => set('alertaAforoPct', Number(e.target.value))} required />
          </label>
          {politico && <>
          <label className="field">Peso evento Alto
            <input type="number" step="0.5" min="0.5" value={f.pesoAlto} onChange={e => set('pesoAlto', Number(e.target.value))} required />
          </label>
          <label className="field">Peso evento Medio
            <input type="number" step="0.5" min="0.5" value={f.pesoMedio} onChange={e => set('pesoMedio', Number(e.target.value))} required />
          </label>
          <label className="field">Peso evento Bajo
            <input type="number" step="0.5" min="0.5" value={f.pesoBajo} onChange={e => set('pesoBajo', Number(e.target.value))} required />
          </label>
          </>}
        </div>
        {msg && <div className={`msg ${msg.tipo}`} role="status">{msg.texto}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button className="btn primary"><SlidersHorizontal size={16} />Guardar parámetros</button>
        </div>
      </form>
    </Panel>
  )
}

function PanelBitacora() {
  const [tabla, setTabla] = useState('')
  const [accion, setAccion] = useState('')
  const { data: items } = useAsync(
    () => api.listarAuditoria({ tabla: tabla || undefined, accion: accion || undefined, limite: 100 }),
    [tabla, accion],
  )

  return (
    <Panel title="Bitácora de auditoría" sub="Registro inmutable de solo anexar. Nunca almacena claves de elector, CURP ni hashes.">
      <div className="filters">
        <label className="field">Tabla
          <select value={tabla} onChange={e => setTabla(e.target.value)}>
            <option value="">Todas</option>
            <option value="ops.eventos">ops.eventos</option>
            <option value="ops.personas">ops.personas</option>
            <option value="ops.asistencias">ops.asistencias</option>
            <option value="ops.etiquetas_persona">ops.etiquetas_persona</option>
            <option value="ops.consentimientos">ops.consentimientos</option>
            <option value="app.usuarios">app.usuarios</option>
          </select>
        </label>
        <label className="field">Acción
          <select value={accion} onChange={e => setAccion(e.target.value)}>
            <option value="">Todas</option>
            <option value="INSERT">INSERT</option>
            <option value="UPDATE">UPDATE</option>
            <option value="DELETE">DELETE</option>
          </select>
        </label>
      </div>
      {!items ? <p className="muted">Cargando bitácora…</p> : items.length === 0 ? (
        <Vacio titulo="Sin registros en la bitácora">Prueba quitando los filtros.</Vacio>
      ) : (
        <div className="table-wrap"><table className="tbl">
          <thead><tr><th>Fecha / Hora</th><th>Acción</th><th>Tabla</th><th>Rol</th><th>Registro</th></tr></thead>
          <tbody>{items.map(it => (
            <tr key={it.id}>
              <td><small className="num">{new Date(it.ocurridoEn).toLocaleString('es-MX')}</small></td>
              <td><span className="chip">{it.accion}</span></td>
              <td><code>{it.tabla}</code></td>
              <td>{it.rol ?? 'sistema'}</td>
              <td><small className="num">{it.registroId ?? '—'}</small></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </Panel>
  )
}

function NuevoUsuario({ onClose, onCreado }: { onClose: () => void; onCreado: () => void }) {
  const [nombre, setNombre] = useState('')
  const [correo, setCorreo] = useState('')
  const [rol, setRol] = useState<Role>('capturista')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      await api.crearUsuario({ nombre: nombre.trim(), correo: correo.trim(), rol, password })
      onCreado()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <Modal title="Nuevo usuario" onClose={onClose}>
      <form onSubmit={enviar} style={{ display: 'grid', gap: 14 }}>
        <div className="form-grid">
          <label className="field full">Nombre<input value={nombre} onChange={e => setNombre(e.target.value)} autoFocus required /></label>
          <label className="field">Correo<input type="email" value={correo} onChange={e => setCorreo(e.target.value)} required /></label>
          <label className="field">Rol
            <select value={rol} onChange={e => setRol(e.target.value as Role)}>
              {(['admin', 'coordinador', 'capturista'] as Role[]).map(r => <option key={r} value={r}>{NOMBRE_ROL[r]}</option>)}
            </select>
          </label>
          <label className="field full">Contraseña temporal (mín. 8 caracteres)
            <PasswordInput minLength={8} value={password} onChange={e => setPassword(e.target.value)} required />
          </label>
        </div>
        {error && <div className="msg bad" role="alert">{error}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary">Guardar usuario</button>
        </div>
      </form>
    </Modal>
  )
}

function ResetPasswordModal({ user, onClose, onGuardado }: { user: Usuario; onClose: () => void; onGuardado: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      await api.actualizarUsuario(user.id, { password })
      onGuardado()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <Modal title={`Restablecer clave · ${user.nombre}`} onClose={onClose}>
      <form onSubmit={enviar} style={{ display: 'grid', gap: 14 }}>
        <label className="field">Nueva contraseña temporal (mín. 8 caracteres)
          <PasswordInput minLength={8} value={password} onChange={e => setPassword(e.target.value)} autoFocus required />
        </label>
        {error && <div className="msg bad" role="alert">{error}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary">Guardar clave</button>
        </div>
      </form>
    </Modal>
  )
}

function NuevoDispositivo({
  usuarios,
  onClose,
  onCreado,
}: {
  usuarios: Usuario[]
  onClose: () => void
  onCreado: () => void
}) {
  const [usuarioId, setUsuarioId] = useState(usuarios[0]?.id ?? '')
  const [nombre, setNombre] = useState('')
  const [identificador, setIdentificador] = useState<string>(() => crypto.randomUUID())
  const [error, setError] = useState('')

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      await api.registrarDispositivo({
        usuarioId,
        nombre: nombre.trim(),
        identificadorInstalacion: identificador.trim(),
      })
      onCreado()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <Modal title="Autorizar dispositivo" onClose={onClose}>
      <form onSubmit={enviar} style={{ display: 'grid', gap: 14 }}>
        <div className="form-grid">
          <label className="field full">Usuario
            <select value={usuarioId} onChange={e => setUsuarioId(e.target.value)}>
              {usuarios.map(u => <option key={u.id} value={u.id}>{u.nombre} ({NOMBRE_ROL[u.rol]})</option>)}
            </select>
          </label>
          <label className="field full">Nombre del teléfono
            <input value={nombre} onChange={e => setNombre(e.target.value)} placeholder="Ej. Moto G14 · Brigada Centro" autoFocus required />
          </label>
          <label className="field full">Identificador de instalación
            <input value={identificador} onChange={e => setIdentificador(e.target.value)} minLength={8} required />
            <small>Se guarda únicamente su huella SHA-256 (nunca el IMEI).</small>
          </label>
        </div>
        {error && <div className="msg bad" role="alert">{error}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary">Autorizar</button>
        </div>
      </form>
    </Modal>
  )
}
