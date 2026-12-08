import { useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { CalendarDays, ChevronsLeft, ChevronsRight, LayoutDashboard, LogOut, Map, Moon, ShieldCheck, Sun, UserCog, Users } from 'lucide-react'
import { NOMBRE_ROL, useSesion, type Permiso } from '../services/session'
import { fechaLarga, iniciales } from '../services/format'
import StitchMark from './StitchMark'

const NAV: { to: string; label: string; icon: typeof Map; perm: Permiso }[] = [
  { to: '/', label: 'Resumen', icon: LayoutDashboard, perm: 'dashboard' },
  { to: '/eventos', label: 'Eventos', icon: CalendarDays, perm: 'eventos:capturar' },
  { to: '/mapa', label: 'Mapa', icon: Map, perm: 'mapa' },
  { to: '/personas', label: 'Personas', icon: Users, perm: 'personas' },
  { to: '/usuarios', label: 'Usuarios', icon: UserCog, perm: 'usuarios' },
]

function Controles({ tip = false }: { tip?: boolean }) {
  const { modo, setModo, usuario, logout } = useSesion()
  return (
    <>
      <button
        className="icon-btn"
        onClick={() => setModo(modo === 'claro' ? 'oscuro' : 'claro')}
        aria-label={modo === 'claro' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
        {...(tip ? { 'data-tip': modo === 'claro' ? 'Modo oscuro' : 'Modo claro' } : { title: usuario })}
      >
        {modo === 'claro' ? <Moon size={18} /> : <Sun size={18} />}
      </button>
      <button className="icon-btn" onClick={() => void logout()} aria-label="Cerrar sesión" {...(tip ? { 'data-tip': 'Cerrar sesión' } : { title: 'Cerrar sesión' })}>
        <LogOut size={18} />
      </button>
    </>
  )
}

export default function Layout() {
  const { workspace, rol, can, usuario } = useSesion()
  const [abierto, setAbierto] = useState(() => {
    try { return localStorage.getItem('vot_menu_abierto') === '1' } catch { return false }
  })
  useEffect(() => {
    try { localStorage.setItem('vot_menu_abierto', abierto ? '1' : '0') } catch { /* sin almacenamiento */ }
  }, [abierto])
  return (
    <div className={`app ${abierto ? 'rail-open' : ''}`}>
      <aside className="rail">
        <div className="brand"><StitchMark size={36} /><b className="lbl">Vot</b></div>
        <button
          type="button"
          className="rail-toggle"
          onClick={() => setAbierto(v => !v)}
          aria-expanded={abierto}
          aria-label={abierto ? 'Contraer menú' : 'Expandir menú'}
          data-tip={abierto ? 'Contraer menú' : 'Expandir menú'}
        >
          <span className="lbl">Contraer</span>
          {abierto ? <ChevronsLeft size={18} /> : <ChevronsRight size={18} />}
        </button>
        <nav className="nav" aria-label="Principal">
          {NAV.filter(n => can(n.perm)).map(n => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} aria-label={n.label} data-tip={n.label} className={({ isActive }) => (isActive ? 'active' : '')}>
              <n.icon size={24} /><span className="lbl">{n.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="rail-foot">
          <div className="rail-user" data-tip={`${usuario} · ${NOMBRE_ROL[rol]}`}>
            <span className="rail-avatar" aria-hidden="true">{iniciales(usuario)}</span>
            <span className="lbl"><strong>{usuario}</strong><small>{NOMBRE_ROL[rol]}</small></span>
          </div>
          <Controles tip />
        </div>
      </aside>
      <div className="stage">
        <header className="topbar">
          <span className="date">{fechaLarga()}</span>
          <div className="tb-right">
            <div className="tb-controls"><Controles /></div>
            <div className="seg ws-switch" role="status" aria-label="Espacio de trabajo actual">
              <span className="shield" title="Los datos de cada espacio están separados y no se cruzan">
                <ShieldCheck size={14} />Datos separados
              </span>
              <span style={{ padding: '4px 10px', fontWeight: 600 }}>
                {workspace === 'campana' ? 'Campaña' : 'Gobierno'}
              </span>
            </div>
          </div>
        </header>
        <main className="page"><Outlet /></main>
      </div>
    </div>
  )
}
