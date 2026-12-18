import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { CalendarDays, ChevronsLeft, ChevronsRight, CircleUser, LayoutDashboard, Map, UserCog, Users } from 'lucide-react'
import { NOMBRE_ROL, useSesion, type Permiso } from '../services/session'
import { iniciales } from '../services/format'
import StitchMark from './StitchMark'

type Modulo = { to: string; label: string; icon: typeof Map; perm: Permiso | null }

const NAV: Modulo[] = [
  { to: '/', label: 'Resumen', icon: LayoutDashboard, perm: 'dashboard' },
  { to: '/eventos', label: 'Eventos', icon: CalendarDays, perm: 'eventos:capturar' },
  { to: '/mapa', label: 'Mapa', icon: Map, perm: 'mapa' },
  { to: '/personas', label: 'Personas', icon: Users, perm: 'personas' },
  { to: '/usuarios', label: 'Usuarios', icon: UserCog, perm: 'usuarios' },
  { to: '/perfil', label: 'Perfil', icon: CircleUser, perm: null },
]

/** Módulo activo según la ruta ("/eventos/123/captura" pertenece a Eventos). */
function indiceActivo(mods: Modulo[], ruta: string): number {
  let mejor = -1, largo = -1
  mods.forEach((m, i) => {
    const coincide = m.to === '/' ? ruta === '/' : ruta === m.to || ruta.startsWith(m.to + '/')
    if (coincide && m.to.length > largo) { mejor = i; largo = m.to.length }
  })
  return Math.max(0, mejor)
}

/**
 * Barra inferior del celular, como una rueda: el módulo actual queda siempre en el círculo del centro
 * y los demás se acomodan a los lados en orden circular, más chicos y tenues hacia las orillas.
 * Al elegir otro, todos se deslizan con un pequeño rebote. Se ven hasta 5; con más, el resto
 * entra desde la orilla al girar. Con menos de 5 (p. ej. capturista) los módulos quedan fijos
 * y es el círculo el que se mueve al elegido.
 */
function NavMovil({ mods }: { mods: Modulo[] }) {
  const { pathname } = useLocation()
  const n = mods.length
  const activo = indiceActivo(mods, pathname)
  const gira = n >= 5
  const visibles = gira ? 5 : n
  const lado = Math.floor(visibles / 2)

  // Posición de cada módulo respecto al centro (-2…+2 a la vista; fuera de ese rango, escondido en la orilla).
  const posicion = (i: number) => {
    if (!gira) return i - (n - 1) / 2
    let d = (((i - activo) % n) + n) % n
    if (d > n / 2) d -= n
    return d
  }
  const posActivo = posicion(activo)

  // Un módulo que da la vuelta (de una orilla a la otra) no debe cruzar la barra: cambia de lado sin animación.
  const anterior = useRef<number[]>([])
  const posiciones = mods.map((_, i) => posicion(i))
  useEffect(() => { anterior.current = posiciones })

  return (
    <nav className="nav-movil" aria-label="Principal" style={{ ['--slot' as string]: `${100 / visibles}%` }}>
      <span className="nm-carril" style={{ ['--pos' as string]: posActivo }} aria-hidden="true">
        <span key={activo} className="nm-burbuja" />
      </span>
      {mods.map((m, i) => {
        const pos = posiciones[i]
        const dist = Math.abs(pos - posActivo)
        const antes = anterior.current[i]
        const salto = antes !== undefined && Math.abs(antes - pos) > lado + 1
        const oculto = Math.abs(pos) > lado
        const centro = i === activo
        return (
          <NavLink
            key={m.to}
            to={m.to}
            end={m.to === '/'}
            aria-label={m.label}
            aria-current={centro ? 'page' : undefined}
            tabIndex={oculto ? -1 : undefined}
            aria-hidden={oculto || undefined}
            onClick={() => { if (!centro) navigator.vibrate?.(8) }}
            className={`nm-item${centro ? ' centro' : ''}${salto ? ' salto' : ''}${oculto ? ' oculto' : ''}`}
            style={{ ['--pos' as string]: pos, ['--dist' as string]: Math.min(dist, 3) }}
          >
            <span className="nm-ico"><m.icon size={22} strokeWidth={centro ? 2.3 : 2} /></span>
            <span className="nm-lbl">{m.label}</span>
          </NavLink>
        )
      })}
    </nav>
  )
}

export default function Layout() {
  const { rol, can, usuario } = useSesion()
  const [abierto, setAbierto] = useState(() => {
    try { return localStorage.getItem('vot_menu_abierto') === '1' } catch { return false }
  })
  useEffect(() => {
    try { localStorage.setItem('vot_menu_abierto', abierto ? '1' : '0') } catch { /* sin almacenamiento */ }
  }, [abierto])

  const mods = NAV.filter(n => n.perm === null || can(n.perm))
  const principales = mods.filter(m => m.to !== '/perfil')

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
          {principales.map(n => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} aria-label={n.label} data-tip={n.label} className={({ isActive }) => (isActive ? 'active' : '')}>
              <n.icon size={24} /><span className="lbl">{n.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="rail-foot">
          <NavLink to="/perfil" className={({ isActive }) => `rail-user${isActive ? ' active' : ''}`} aria-label="Perfil" data-tip={`Perfil · ${usuario}`}>
            <span className="rail-avatar" aria-hidden="true">{iniciales(usuario)}</span>
            <span className="lbl"><strong>{usuario}</strong><small>{NOMBRE_ROL[rol]}</small></span>
          </NavLink>
        </div>
      </aside>
      <div className="stage">
        {/* Sin barra superior: el espacio de trabajo (Campaña/Gobierno) se ve en el Perfil. */}
        <main className="page"><Outlet /></main>
      </div>
      <NavMovil mods={mods} />
    </div>
  )
}
