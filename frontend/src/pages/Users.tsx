import { Check, Minus } from 'lucide-react'
import { api } from '../services/api'
import { useAsync } from '../services/useAsync'
import { NOMBRE_ROL, PERMISOS, type Permiso } from '../services/session'
import { Avatar, Panel } from '../components/ui'
import type { Role } from '../types'

const FILAS: { p: Permiso; label: string }[] = [
  { p: 'dashboard', label: 'Ver el resumen' }, { p: 'eventos:crear', label: 'Crear eventos' }, { p: 'eventos:capturar', label: 'Capturar asistentes el día del evento' },
  { p: 'mapa', label: 'Ver el mapa' }, { p: 'personas', label: 'Consultar personas' }, { p: 'etiquetar', label: 'Etiquetar personas' }, { p: 'usuarios', label: 'Administrar usuarios' },
]

export default function Users() {
  const { data: usuarios } = useAsync(() => api.listarUsuarios(), [])
  const roles = Object.keys(NOMBRE_ROL) as Role[]
  return (
    <>
      <div className="page-head"><div><h1>Usuarios</h1><p>Quién tiene acceso y qué puede hacer cada nivel.</p></div></div>
      <div className="grid cols-7-5">
        <Panel title="Equipo">
          {!usuarios ? <p className="muted">Cargando…</p> : (
            <div className="table-wrap"><table className="tbl">
              <thead><tr><th>Persona</th><th>Rol</th><th>Estado</th><th>Último acceso</th></tr></thead>
              <tbody>{usuarios.map(u => (
                <tr key={u.id}>
                  <td><div className="who"><Avatar nombre={u.nombre} /><div><strong style={{ fontWeight: 600 }}>{u.nombre}</strong><br /><small>{u.correo}</small></div></div></td>
                  <td className="role-chip">{NOMBRE_ROL[u.rol]}</td>
                  <td><span className={`chip ${u.activo ? '' : 'off'}`}><span className="dot" style={{ background: u.activo ? 'var(--accent-mark)' : 'var(--line-strong)' }} />{u.activo ? 'Activo' : 'Inactivo'}</span></td>
                  <td><small>{u.ultimoAcceso}</small></td>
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
    </>
  )
}
