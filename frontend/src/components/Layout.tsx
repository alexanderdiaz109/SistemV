import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { CalendarDays, LayoutDashboard, Map, Moon, ShieldCheck, Sun, UserCog, Users } from 'lucide-react'
import { NOMBRE_ROL, useSesion, type Permiso } from '../services/session'
import { fechaLarga } from '../services/format'
import type { Role, Workspace } from '../types'
import StitchMark from './StitchMark'

const NAV: { to: string; label: string; icon: typeof Map; perm: Permiso }[] = [
  { to: '/', label: 'Resumen', icon: LayoutDashboard, perm: 'dashboard' },
  { to: '/eventos', label: 'Eventos', icon: CalendarDays, perm: 'eventos:capturar' },
  { to: '/mapa', label: 'Mapa', icon: Map, perm: 'mapa' },
  { to: '/personas', label: 'Personas', icon: Users, perm: 'personas' },
  { to: '/usuarios', label: 'Usuarios', icon: UserCog, perm: 'usuarios' },
]

function Controles() {
  const { rol, setRol, modo, setModo, usuario } = useSesion()
  const nav = useNavigate()
  const cambia = (r: Role) => { setRol(r); if (r === 'capturista') nav('/eventos') }
  return (
    <>
      <select className="select-sm" aria-label="Rol (demostración)" value={rol} onChange={e => cambia(e.target.value as Role)}>
        {(Object.keys(NOMBRE_ROL) as Role[]).map(r => <option key={r} value={r}>Rol: {NOMBRE_ROL[r]}</option>)}
      </select>
      <button className="icon-btn" onClick={() => setModo(modo === 'claro' ? 'oscuro' : 'claro')} aria-label={modo === 'claro' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'} title={usuario}>
        {modo === 'claro' ? <Moon size={18} /> : <Sun size={18} />}
      </button>
    </>
  )
}

export default function Layout() {
  const { workspace, setWorkspace, can, usuario } = useSesion()
  return (
    <div className="app">
      <aside className="rail">
        <div className="brand"><StitchMark /><b>Vot</b></div>
        <nav className="nav" aria-label="Principal">
          {NAV.filter(n => can(n.perm)).map(n => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
              <n.icon size={19} />{n.label}
            </NavLink>
          ))}
        </nav>
        <div className="rail-foot">
          <small>{usuario}</small>
          <Controles />
        </div>
      </aside>
      <div className="stage">
        <header className="topbar">
          <span className="date">{fechaLarga()}</span>
          <div className="tb-right">
            <div className="tb-controls"><Controles /></div>
            <div className="seg ws-switch" role="group" aria-label="Espacio de trabajo">
              <span className="shield" title="Los datos de cada espacio están separados y no se cruzan"><ShieldCheck size={14} />Datos separados</span>
              {(['campana', 'gobierno'] as Workspace[]).map(w => (
                <button key={w} aria-pressed={workspace === w} onClick={() => setWorkspace(w)}>{w === 'campana' ? 'Campaña' : 'Gobierno'}</button>
              ))}
            </div>
          </div>
        </header>
        <main className="page"><Outlet /></main>
      </div>
    </div>
  )
}
