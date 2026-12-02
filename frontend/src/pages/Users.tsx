import { useState, type FormEvent } from 'react'
import { Check, Minus, Plus } from 'lucide-react'
import { api } from '../services/api'
import { useAsync } from '../services/useAsync'
import { fechaCorta } from '../services/format'
import { NOMBRE_ROL, PERMISOS, type Permiso } from '../services/session'
import { Avatar, Modal, Panel } from '../components/ui'
import type { Role } from '../types'

const FILAS: { p: Permiso; label: string }[] = [
  { p: 'dashboard', label: 'Ver el resumen' }, { p: 'eventos:crear', label: 'Crear eventos' }, { p: 'eventos:capturar', label: 'Capturar asistentes el día del evento' },
  { p: 'mapa', label: 'Ver el mapa' }, { p: 'personas', label: 'Consultar personas' }, { p: 'etiquetar', label: 'Etiquetar personas' }, { p: 'usuarios', label: 'Administrar usuarios' },
]

export default function Users() {
  const { data: usuarios, recargar } = useAsync(() => api.listarUsuarios(), [])
  const [abierto, setAbierto] = useState(false)
  const roles = Object.keys(NOMBRE_ROL) as Role[]

  const toggleActivo = async (id: string, activo: boolean) => {
    await api.actualizarUsuario(id, { activo: !activo })
    recargar()
  }

  return (
    <>
      <div className="page-head">
        <div><h1>Usuarios</h1><p>Quién tiene acceso y qué puede hacer cada nivel.</p></div>
        <button className="btn primary" onClick={() => setAbierto(true)}><Plus size={17} />Nuevo usuario</button>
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
      {abierto && <NuevoUsuario onClose={() => setAbierto(false)} onCreado={() => { setAbierto(false); recargar() }} />}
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
