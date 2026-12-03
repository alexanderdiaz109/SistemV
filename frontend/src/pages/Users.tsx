import { useState, type FormEvent } from 'react'
import { Check, Minus, Plus, Smartphone, Trash2 } from 'lucide-react'
import { api } from '../services/api'
import { useAsync } from '../services/useAsync'
import { fechaCorta } from '../services/format'
import { NOMBRE_ROL, PERMISOS, type Permiso } from '../services/session'
import { Avatar, Modal, Panel, Vacio } from '../components/ui'
import type { Role, Usuario } from '../types'

const FILAS: { p: Permiso; label: string }[] = [
  { p: 'dashboard', label: 'Ver el resumen' }, { p: 'eventos:crear', label: 'Crear eventos' }, { p: 'eventos:capturar', label: 'Capturar asistentes el día del evento' },
  { p: 'mapa', label: 'Ver el mapa' }, { p: 'personas', label: 'Consultar personas' }, { p: 'etiquetar', label: 'Etiquetar personas' }, { p: 'usuarios', label: 'Administrar usuarios' },
]

export default function Users() {
  const { data: usuarios, recargar } = useAsync(() => api.listarUsuarios(), [])
  const { data: dispositivos, recargar: recargarDisp } = useAsync(() => api.listarDispositivos(), [])
  const [abierto, setAbierto] = useState(false)
  const [abiertoDisp, setAbiertoDisp] = useState(false)
  const roles = Object.keys(NOMBRE_ROL) as Role[]

  const toggleActivo = async (id: string, activo: boolean) => {
    await api.actualizarUsuario(id, { activo: !activo })
    recargar()
  }

  const revocar = async (id: string) => {
    await api.revocarDispositivo(id)
    recargarDisp()
  }

  return (
    <>
      <div className="page-head">
        <div><h1>Usuarios</h1><p>Quién tiene acceso, qué puede hacer cada nivel y teléfonos autorizados.</p></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn" onClick={() => setAbiertoDisp(true)} disabled={!usuarios?.length}>
            <Smartphone size={17} />Autorizar dispositivo
          </button>
          <button className="btn primary" onClick={() => setAbierto(true)}>
            <Plus size={17} />Nuevo usuario
          </button>
        </div>
      </div>

      <div className="grid cols-7-5">
        <Panel title="Equipo">
          {!usuarios ? <p className="muted">Cargando…</p> : (
            <div className="table-wrap"><table className="tbl">
              <thead><tr><th>Persona</th><th>Rol</th><th>Estado</th><th>Último acceso</th></tr></thead>
              <tbody>{usuarios.map(u => (
                <tr key={u.id}>
                  <td><div className="who"><Avatar nombre={u.nombre} /><div><strong style={{ fontWeight: 600 }}>{u.nombre}</strong><br /><small>{u.correo}</small></div></div></td>
                  <td className="role-chip">{NOMBRE_ROL[u.rol]}</td>
                  <td>
                    <button type="button" className={`chip ${u.activo ? '' : 'off'}`} onClick={() => toggleActivo(u.id, u.activo)} title="Cambiar estado activo/inactivo">
                      <span className="dot" style={{ background: u.activo ? 'var(--accent-mark)' : 'var(--line-strong)' }} />
                      {u.activo ? 'Activo' : 'Inactivo'}
                    </button>
                  </td>
                  <td><small>{u.ultimoAcceso ? fechaCorta(u.ultimoAcceso.slice(0, 10)) : 'Sin acceso'}</small></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </Panel>
        <Panel title="Qué puede hacer cada rol">
          <div className="table-wrap"><table className="tbl">
            <thead><tr><th>Permiso</th>{roles.map(r => <th key={r} style={{ textAlign: 'center' }}>{NOMBRE_ROL[r]}</th>)}</tr></thead>
            <tbody>{FILAS.map(f => (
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

      {abierto && <NuevoUsuario onClose={() => setAbierto(false)} onCreado={() => { setAbierto(false); recargar() }} />}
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
          <label className="field full">Contraseña temporal (mín. 8 caracteres)<input type="password" minLength={8} value={password} onChange={e => setPassword(e.target.value)} required /></label>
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
