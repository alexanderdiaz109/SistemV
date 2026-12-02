import type { Workspace } from '../types'

export const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '/api/v1'

const SESSION_KEY = 'vot_tokens'

export interface StoredTokens {
  accessToken: string
  refreshToken: string
  workspace: Workspace
}

let onUnauthorized: (() => void) | null = null
let refreshInFlight: Promise<StoredTokens | null> | null = null

export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn
}

export function loadTokens(): StoredTokens | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredTokens>
    if (parsed.accessToken && parsed.refreshToken && (parsed.workspace === 'campana' || parsed.workspace === 'gobierno')) {
      return parsed as StoredTokens
    }
  } catch {
    /* sessionStorage no disponible */
  }
  return null
}

export function saveTokens(tokens: StoredTokens | null) {
  try {
    if (tokens) sessionStorage.setItem(SESSION_KEY, JSON.stringify(tokens))
    else sessionStorage.removeItem(SESSION_KEY)
  } catch {
    /* ignorar */
  }
}

async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const data = await res.json()
    if (data && typeof data.mensaje === 'string') return data.mensaje
    if (data && data.detail) {
      if (typeof data.detail === 'string') return data.detail
      if (typeof data.detail?.mensaje === 'string') return data.detail.mensaje
      if (Array.isArray(data.detail) && data.detail[0]?.msg) return String(data.detail[0].msg)
    }
  } catch {
    /* cuerpo no JSON */
  }
  return `Error HTTP ${res.status}`
}

async function tryRefresh(tokens: StoredTokens): Promise<StoredTokens | null> {
  if (refreshInFlight) return refreshInFlight
  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: tokens.refreshToken, workspace: tokens.workspace }),
      })
      if (!res.ok) return null
      const data = await res.json()
      const next: StoredTokens = {
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        workspace: tokens.workspace,
      }
      saveTokens(next)
      return next
    } catch {
      return null
    } finally {
      refreshInFlight = null
    }
  })()
  return refreshInFlight
}

export async function apiFetch<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')

  let tokens = auth ? loadTokens() : null
  if (auth) {
    if (!tokens) throw new Error('Sesión no iniciada.')
    headers.set('Authorization', `Bearer ${tokens.accessToken}`)
  }

  let res = await fetch(`${API_BASE}${path}`, { ...init, headers })

  if (auth && res.status === 401 && tokens) {
    const refreshed = await tryRefresh(tokens)
    if (refreshed) {
      headers.set('Authorization', `Bearer ${refreshed.accessToken}`)
      res = await fetch(`${API_BASE}${path}`, { ...init, headers })
    } else {
      saveTokens(null)
      onUnauthorized?.()
    }
  }

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res))
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}
