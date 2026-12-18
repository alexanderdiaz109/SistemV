import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Role, Workspace } from '../types'
import { esTema, TEMAS, vizTheme, type Modo, type Tema, type VizTheme } from '../theme'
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
  /** Tono base (claro/oscuro) del tema en uso. */
  modo: Modo
  /** Cambia entre Clásico y Oscuro (atajo del inicio de sesión). */
  setModo: (m: Modo) => void
  tema: Tema
  setTema: (t: Tema) => void
  viz: VizTheme
  can: (p: Permiso) => boolean
  usuario: string
  correo: string
  login: (correo: string, password: string, workspace: Workspace) => Promise<void>
  logout: () => Promise<void>
}

const Ctx = createContext<Sesion | null>(null)

function temaInicial(): Tema {
  try {
    const g = localStorage.getItem('vot_modo')
    if (esTema(g)) return g
  } catch { /* almacenamiento no disponible */ }
  return 'auto'
}

const consultaOscuro = () => window.matchMedia?.('(prefers-color-scheme: dark)')

/** Tema concreto y su tono ("auto" se resuelve con la preferencia del teléfono). */
function resolverTema(tema: Tema, oscuro: boolean): { efectivo: Tema; tono: Modo } {
  const efectivo: Tema = tema === 'auto' ? (oscuro ? 'oscuro' : 'claro') : tema
  return { efectivo, tono: TEMAS.find(t => t.id === efectivo)?.tono ?? 'claro' }
}

function aplicarTema(efectivo: Tema, tono: Modo) {
  // data-tono = claro/oscuro (reglas compartidas); data-modo = el tema concreto (sus propios colores).
  document.documentElement.dataset.tono = tono
  document.documentElement.dataset.modo = efectivo
}

// Antes de dibujar la primera pantalla, para que no se vea un destello del tema claro al abrir la app.
{
  const r = resolverTema(temaInicial(), consultaOscuro()?.matches ?? false)
  aplicarTema(r.efectivo, r.tono)
}

export function SesionProvider({ children }: { children: ReactNode }) {
  const [yo, setYo] = useState<YoPayload | null>(null)
  const [cargando, setCargando] = useState<boolean>(() => loadTokens() !== null)
  const [tema, setTemaCrudo] = useState<Tema>(temaInicial)
  // Solo cuando la persona cambia de tema los colores se funden (al abrir la app se aplican de inmediato).
  const setTema = useCallback((t: Tema) => {
    const html = document.documentElement
    html.classList.add('tema-transicion')
    window.setTimeout(() => html.classList.remove('tema-transicion'), 450)
    setTemaCrudo(t)
  }, [])
  const [sistemaOscuro, setSistemaOscuro] = useState<boolean>(() => consultaOscuro()?.matches ?? false)
  useEffect(() => {
    const q = consultaOscuro()
    if (!q) return
    const cambio = (e: MediaQueryListEvent) => setSistemaOscuro(e.matches)
    q.addEventListener('change', cambio)
    return () => q.removeEventListener('change', cambio)
  }, [])
  // "Automático" se resuelve al tema Clásico u Oscuro según el teléfono.
  const { efectivo: temaEfectivo, tono: modo } = resolverTema(tema, sistemaOscuro)
  const setModo = useCallback((m: Modo) => setTema(m), [setTema])
  const [previewWs, setPreviewWs] = useState<Workspace>(() => loadTokens()?.workspace ?? 'campana')

  const workspace: Workspace = yo?.workspace ?? previewWs
  const rol: Role = yo?.rol ?? 'capturista'

  useEffect(() => {
    document.documentElement.dataset.theme = workspace
    aplicarTema(temaEfectivo, modo)
    try { localStorage.setItem('vot_modo', tema) } catch { /* ignorar */ }
  }, [workspace, modo, tema, temaEfectivo])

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
    tema,
    setTema,
    viz: vizTheme(modo, workspace),
    can: p => (yo ? yo.permisos.includes(p) : false),
    usuario: yo?.nombre ?? '',
    correo: yo?.correo ?? '',
    login,
    logout,
  }), [yo, cargando, rol, workspace, modo, setModo, tema, login, logout])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSesion() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useSesion fuera de SesionProvider')
  return c
}
