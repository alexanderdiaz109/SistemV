// Colores de datos (gráficas y mapa). Validados con el script de paletas:
// partidos (3 series, todos los pares) y escalas ordinales, en claro y oscuro.
// Los colores de la interfaz (botones, fondos) viven en styles.css.
import type { Etiqueta, EventValue, Partido, Workspace } from './types'

/** Tono base de la interfaz: decide los colores de gráficas y mapa. */
export type Modo = 'claro' | 'oscuro'

/** Tema que elige la persona. "auto" sigue al teléfono; cada tema tiene un tono base claro u oscuro. */
export type Tema = 'auto' | 'claro' | 'oscuro' | 'sol' | 'calido' | 'medianoche' | 'oceano'

export interface InfoTema {
  id: Tema
  nombre: string
  desc: string
  /** Tono base, o null si depende del teléfono. */
  tono: Modo | null
  /** Colores para la muestra del selector: fondo, tarjeta, texto, acento. */
  muestra: [string, string, string, string]
}

export const TEMAS: InfoTema[] = [
  { id: 'auto', nombre: 'Automático', desc: 'Igual que tu teléfono', tono: null, muestra: ['#eef1f0', '#171d1c', '#0e1b2e', '#2a78d6'] },
  { id: 'claro', nombre: 'Clásico', desc: 'Claro y limpio', tono: 'claro', muestra: ['#eef1f0', '#fbfcfb', '#0e1b2e', '#184f95'] },
  { id: 'oscuro', nombre: 'Oscuro', desc: 'Descansa la vista', tono: 'oscuro', muestra: ['#0e1312', '#171d1c', '#ecf0ee', '#86b6ef'] },
  { id: 'sol', nombre: 'Pleno sol', desc: 'Máximo contraste para la calle', tono: 'claro', muestra: ['#ffffff', '#ffffff', '#000000', '#0b3d91'] },
  { id: 'calido', nombre: 'Cálido', desc: 'Tonos de papel, suave', tono: 'claro', muestra: ['#f3ece0', '#fbf6ee', '#3b2a1a', '#a0522d'] },
  { id: 'medianoche', nombre: 'Medianoche', desc: 'Negro puro, ahorra batería', tono: 'oscuro', muestra: ['#000000', '#0b0f17', '#e8edf5', '#5b9cff'] },
  { id: 'oceano', nombre: 'Océano', desc: 'Azul profundo', tono: 'oscuro', muestra: ['#0a1a2b', '#10263d', '#e3eef9', '#4fd1c5'] },
]

export function esTema(v: unknown): v is Tema {
  return TEMAS.some(t => t.id === v)
}

export interface VizTheme {
  modo: Modo
  surface: string
  ink: string
  ink2: string
  muted: string
  grid: string
  axis: string
  accent: string
  partido: Record<Partido, string>
  valor: Record<EventValue, string>
  etiqueta: Record<Etiqueta, string>
}

const CLARO = { surface: '#fbfcfb', ink: '#0e1b2e', ink2: '#4a5568', muted: '#7b8494', grid: '#e4e8ea', axis: '#c9cfd3' }
const OSCURO = { surface: '#171d1c', ink: '#ecf0ee', ink2: '#b4bdba', muted: '#7f8a87', grid: '#262e2c', axis: '#38413f' }

export function vizTheme(modo: Modo, ws: Workspace): VizTheme {
  const claro = modo === 'claro'
  const base = claro ? CLARO : OSCURO
  const campana = ws === 'campana'
  return {
    modo,
    ...base,
    accent: campana ? (claro ? '#2a78d6' : '#3987e5') : claro ? '#6250d6' : '#9085e9',
    partido: claro
      ? { A: '#2a78d6', B: '#eb6834', C: '#1baf7a' }
      : { A: '#3987e5', B: '#d95926', C: '#199e70' },
    // Escala ordinal de un solo tono: más valor = más presencia.
    valor: campana
      ? claro ? { bajo: '#86b6ef', medio: '#3987e5', alto: '#184f95' } : { bajo: '#1c5cab', medio: '#3987e5', alto: '#86b6ef' }
      : claro ? { bajo: '#a79fe8', medio: '#6250d6', alto: '#3b2d94' } : { bajo: '#5b4cc4', medio: '#9085e9', alto: '#b9b1f4' },
    // Polaridad: azul (propio) ↔ gris (indeciso) ↔ rojo (contrario).
    etiqueta: claro
      ? { propio: '#1c5cab', afin: '#6da7ec', indeciso: '#898781', contrario: '#e34948', sin_etiqueta: '#c9cfd3' }
      : { propio: '#3987e5', afin: '#9ec5f4', indeciso: '#898781', contrario: '#e66767', sin_etiqueta: '#38413f' },
  }
}

/** Mezcla dos colores hex (t = proporción del primero). */
export function mezcla(a: string, b: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
  const [ar, ag, ab] = p(a), [br, bg, bb] = p(b)
  const c = (x: number, y: number) => Math.round(x * t + y * (1 - t)).toString(16).padStart(2, '0')
  return `#${c(ar, br)}${c(ag, bg)}${c(ab, bb)}`
}
