import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Role, Workspace } from '../types'
import { vizTheme, type Modo, type VizTheme } from '../theme'

export type Permiso = 'dashboard' | 'eventos:crear' | 'eventos:capturar' | 'mapa' | 'personas' | 'usuarios' | 'etiquetar'

export const PERMISOS: Record<Role, Permiso[]> = {
  admin: ['dashboard', 'eventos:crear', 'eventos:capturar', 'mapa', 'personas', 'usuarios', 'etiquetar'],
  coordinador: ['dashboard', 'eventos:crear', 'eventos:capturar', 'mapa', 'personas', 'etiquetar'],
  capturista: ['eventos:capturar'],
}
export const NOMBRE_ROL: Record<Role, string> = { admin: 'Administrador', coordinador: 'Coordinador', capturista: 'Capturista' }

interface Sesion {
  rol: Role
  setRol: (r: Role) => void
  workspace: Workspace
  setWorkspace: (w: Workspace) => void
  modo: Modo
  setModo: (m: Modo) => void
  viz: VizTheme
  can: (p: Permiso) => boolean
  usuario: string
}
const Ctx = createContext<Sesion | null>(null)

function modoInicial(): Modo {
  try {
    const g = localStorage.getItem('vot_modo')
    if (g === 'claro' || g === 'oscuro') return g
  } catch { /* almacenamiento no disponible */ }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'oscuro' : 'claro'
}

// DEMO: el rol y el espacio se eligen en pantalla. En producción vendrán del login/token.
export function SesionProvider({ children }: { children: ReactNode }) {
  const [rol, setRol] = useState<Role>('admin')
  const [workspace, setWorkspace] = useState<Workspace>('campana')
  const [modo, setModo] = useState<Modo>(modoInicial)

  useEffect(() => {
    document.documentElement.dataset.theme = workspace
    document.documentElement.dataset.modo = modo
    try { localStorage.setItem('vot_modo', modo) } catch { /* ignorar */ }
  }, [workspace, modo])

  const value = useMemo<Sesion>(() => ({
    rol, setRol, workspace, setWorkspace, modo, setModo,
    viz: vizTheme(modo, workspace),
    can: p => PERMISOS[rol].includes(p),
    usuario: rol === 'capturista' ? 'Capturista 01' : rol === 'coordinador' ? 'Coord. Zona Centro' : 'Administrador',
  }), [rol, workspace, modo])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
export function useSesion() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useSesion fuera de SesionProvider')
  return c
}
