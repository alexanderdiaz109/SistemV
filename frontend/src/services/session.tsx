import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Role, Workspace } from '../types'
import { vizTheme, type Modo, type VizTheme } from '../theme'
import { apiFetch, loadTokens, saveTokens, setUnauthorizedHandler } from './http'
import { limpiarColaOffline } from './offlineQueue'

export type Permiso = 'dashboard' | 'eventos:crear' | 'eventos:capturar' | 'mapa' | 'personas' | 'usuarios' | 'etiquetar'

export const PERMISOS: Record<Role, Permiso[]> = {
  admin: ['dashboard', 'eventos:crear', 'eventos:capturar', 'mapa', 'personas', 'usuarios', 'etiquetar'],
  coordinador: ['dashboard', 'eventos:crear', 'eventos:capturar', 'mapa', 'personas', 'etiquetar'],
  capturista: ['eventos:capturar'],
}
export const NOMBRE_ROL: Record<Role, string> = { admin: 'Administrador', coordinador: 'Coordinador', capturista: 'Capturista' }

interface YoPayload {
  id: string
  organizacion_id: string
  nombre: string
  correo: string
  rol: Role
  workspace: Workspace
  permisos: Permiso[]
}

interface Sesion {
  autenticado: boolean
  cargando: boolean
  rol: Role
  workspace: Workspace
  modo: Modo
  setModo: (m: Modo) => void
  viz: VizTheme
  can: (p: Permiso) => boolean
  usuario: string
  correo: string
  login: (correo: string, password: string, workspace: Workspace) => Promise<void>
  logout: () => Promise<void>
}

const Ctx = createContext<Sesion | null>(null)

function modoInicial(): Modo {
  try {
    const g = localStorage.getItem('vot_modo')
    if (g === 'claro' || g === 'oscuro') return g
  } catch { /* almacenamiento no disponible */ }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'oscuro' : 'claro'
}

export function SesionProvider({ children }: { children: ReactNode }) {
  const [yo, setYo] = useState<YoPayload | null>(null)
  const [cargando, setCargando] = useState<boolean>(() => loadTokens() !== null)
  const [modo, setModo] = useState<Modo>(modoInicial)
  const [previewWs, setPreviewWs] = useState<Workspace>(() => loadTokens()?.workspace ?? 'campana')

  const workspace: Workspace = yo?.workspace ?? previewWs
  const rol: Role = yo?.rol ?? 'capturista'

  useEffect(() => {
    document.documentElement.dataset.theme = workspace
    document.documentElement.dataset.modo = modo
    try { localStorage.setItem('vot_modo', modo) } catch { /* ignorar */ }
  }, [workspace, modo])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setYo(null)
    })
    return () => setUnauthorizedHandler(null)
  }, [])

  useEffect(() => {
    const tok = loadTokens()
    if (!tok) {
      setCargando(false)
      return
    }
    apiFetch<YoPayload>('/yo')
      .then(data => {
        setYo(data)
        setPreviewWs(data.workspace)
      })
      .catch(() => {
        saveTokens(null)
        setYo(null)
      })
      .finally(() => setCargando(false))
  }, [])

  const login = useCallback(async (correo: string, password: string, ws: Workspace) => {
    setPreviewWs(ws)
    const tok = await apiFetch<{ access_token: string; refresh_token: string }>(
      '/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ correo, password, workspace: ws }),
      },
      false,
    )
    saveTokens({ accessToken: tok.access_token, refreshToken: tok.refresh_token, workspace: ws })
    try {
      const me = await apiFetch<YoPayload>('/yo')
      setYo(me)
    } catch (e) {
      saveTokens(null)
      throw e
    }
  }, [])

  const logout = useCallback(async () => {
    const tok = loadTokens()
    saveTokens(null)
    await limpiarColaOffline()
    setYo(null)
    if (tok) {
      try {
        await apiFetch<void>(
          '/auth/logout',
          {
            method: 'POST',
            body: JSON.stringify({ refresh_token: tok.refreshToken, workspace: tok.workspace }),
          },
          false,
        )
      } catch {
        /* sesión local ya cerrada */
      }
    }
  }, [])

  const value = useMemo<Sesion>(() => ({
    autenticado: yo !== null,
    cargando,
    rol,
    workspace,
    modo,
    setModo,
    viz: vizTheme(modo, workspace),
    can: p => (yo ? yo.permisos.includes(p) : false),
    usuario: yo?.nombre ?? '',
    correo: yo?.correo ?? '',
    login,
    logout,
  }), [yo, cargando, rol, workspace, modo, login, logout])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSesion() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useSesion fuera de SesionProvider')
  return c
}
