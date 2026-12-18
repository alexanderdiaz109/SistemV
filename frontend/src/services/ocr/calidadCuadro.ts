/**
 * Analiza un cuadro chico del video (solo el área del marco guía) para decidir si la credencial
 * está lista para fotografiarse: que se vean sus cuatro orillas, que esté nítida y sin reflejos.
 * Es código puro sobre píxeles: corre varias veces por segundo en el teléfono sin el motor de OCR.
 */

export interface Orillas {
  /** Posición de cada orilla de la credencial, en fracción del marco (0 a 1), o null si no se vio. */
  arriba: number | null
  abajo: number | null
  izquierda: number | null
  derecha: number | null
}

export interface CalidadCuadro {
  /** Varianza del laplaciano en el interior: más alto = más nítido. */
  nitidez: number
  orillas: Orillas
  /** Cuántas de las 4 orillas se encontraron. */
  orillasVistas: number
  /** Fracción del marco que ocupa la credencial (ancho × alto), si se vieron las 4 orillas. */
  ocupacion: number | null
  /** Fracción de píxeles quemados (reflejo) dentro de la credencial. */
  reflejo: number
  /** Brillo promedio (0-255). */
  brillo: number
}

/** Escala de grises (luma) de un ImageData. */
export function aGrises(img: ImageData): Uint8Array {
  const d = img.data
  const g = new Uint8Array(img.width * img.height)
  for (let i = 0, p = 0; i < d.length; i += 4, p++) g[p] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8
  return g
}

function nitidezLaplaciano(g: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number): number {
  let suma = 0, suma2 = 0, n = 0
  for (let y = Math.max(1, y0); y < Math.min(h - 1, y1); y++) {
    for (let x = Math.max(1, x0); x < Math.min(w - 1, x1); x++) {
      const i = y * w + x
      const lap = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]
      suma += lap; suma2 += lap * lap; n++
    }
  }
  if (!n) return 0
  const m = suma / n
  return suma2 / n - m * m
}

/**
 * Busca una línea recta larga (la orilla de la credencial) dentro de una franja del marco.
 * Para cada fila (o columna) cuenta qué fracción del largo tiene un cambio fuerte de brillo
 * en la dirección perpendicular; una orilla real da una fila con cambio a lo largo de casi todo el ancho.
 */
function buscarOrilla(
  g: Uint8Array, w: number, h: number,
  horizontal: boolean, desde: number, hasta: number, umbral: number,
): { pos: number; cobertura: number } | null {
  let mejor: { pos: number; cobertura: number } | null = null
  const largo = horizontal ? w : h
  const m0 = Math.round(largo * 0.08), m1 = Math.round(largo * 0.92) // ignora las esquinas
  for (let k = Math.max(1, desde); k < Math.min((horizontal ? h : w) - 1, hasta); k++) {
    let fuertes = 0
    for (let t = m0; t < m1; t++) {
      const i = horizontal ? k * w + t : t * w + k
      const paso = horizontal ? w : 1
      // diferencia a 2 píxeles: tolera una orilla un poco borrosa
      const dif = Math.abs(g[i + paso] - g[i - paso]) + Math.abs((g[i + 2 * paso] ?? g[i + paso]) - (g[i - 2 * paso] ?? g[i - paso])) / 2
      if (dif >= umbral) fuertes++
    }
    const cobertura = fuertes / (m1 - m0)
    if (!mejor || cobertura > mejor.cobertura) mejor = { pos: k, cobertura }
  }
  return mejor
}

export function analizarCuadro(img: ImageData): CalidadCuadro {
  const w = img.width, h = img.height
  const g = aGrises(img)

  let sumaBrillo = 0
  for (let i = 0; i < g.length; i++) sumaBrillo += g[i]
  const brillo = sumaBrillo / g.length

  // Umbral de contraste relativo al brillo: en poca luz las orillas tienen menos contraste.
  const umbral = Math.max(10, Math.min(28, brillo * 0.12))
  const banda = 0.2 // la orilla debe caer en el 20% exterior de cada lado del marco
  const COBERTURA = 0.55
  const by = Math.round(h * banda), bx = Math.round(w * banda)

  const sup = buscarOrilla(g, w, h, true, 1, by, umbral)
  const inf = buscarOrilla(g, w, h, true, h - by, h - 1, umbral)
  const izq = buscarOrilla(g, w, h, false, 1, bx, umbral)
  const der = buscarOrilla(g, w, h, false, w - bx, w - 1, umbral)

  const orillas: Orillas = {
    arriba: sup && sup.cobertura >= COBERTURA ? sup.pos / h : null,
    abajo: inf && inf.cobertura >= COBERTURA ? inf.pos / h : null,
    izquierda: izq && izq.cobertura >= COBERTURA ? izq.pos / w : null,
    derecha: der && der.cobertura >= COBERTURA ? der.pos / w : null,
  }
  const orillasVistas = Object.values(orillas).filter(v => v !== null).length

  const x0 = Math.round(((orillas.izquierda ?? 0.04) + 0.04) * w)
  const x1 = Math.round(((orillas.derecha ?? 0.96) - 0.04) * w)
  const y0 = Math.round(((orillas.arriba ?? 0.06) + 0.06) * h)
  const y1 = Math.round(((orillas.abajo ?? 0.94) - 0.06) * h)
  const nitidez = nitidezLaplaciano(g, w, h, x0, y0, x1, y1)

  let quemados = 0, total = 0
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { total++; if (g[y * w + x] >= 250) quemados++ }
  const reflejo = total ? quemados / total : 0

  const ocupacion = orillasVistas === 4
    ? (orillas.derecha! - orillas.izquierda!) * (orillas.abajo! - orillas.arriba!)
    : null

  return { nitidez, orillas, orillasVistas, ocupacion, reflejo, brillo }
}

/**
 * Cuánto se movió la credencial entre dos cuadros: el mayor desplazamiento de sus orillas, en fracción
 * del marco. Medir las orillas (y no cada píxel) tolera el pulso normal de la mano: un temblor de 1-2 px
 * sobre el texto de la credencial cambia muchos píxeles, pero casi no mueve las orillas.
 * Devuelve 1 si en alguno de los dos cuadros falta una orilla.
 */
export function desplazamientoOrillas(a: Orillas, b: Orillas): number {
  let max = 0
  for (const k of ['arriba', 'abajo', 'izquierda', 'derecha'] as const) {
    const x = a[k], y = b[k]
    if (x === null || y === null) return 1
    max = Math.max(max, Math.abs(x - y))
  }
  return max
}

export type Estado = 'buscando' | 'acerca' | 'reflejo' | 'borrosa' | 'quieto' | 'listo'

export interface Umbrales {
  nitidezMin: number
  /** Desplazamiento máximo de las orillas entre dos revisiones (fracción del marco). */
  movimientoMax: number
  reflejoMax: number
}

export const UMBRALES: Umbrales = { nitidezMin: 110, movimientoMax: 0.02, reflejoMax: 0.02 }
/** Si la credencial lleva un rato encuadrada y no se cumple lo estricto, se acepta algo menos perfecto. */
export const UMBRALES_RELAJADOS: Umbrales = { nitidezMin: 65, movimientoMax: 0.04, reflejoMax: 0.05 }

/** Traduce las mediciones a una indicación para la persona. */
export function evaluar(c: CalidadCuadro, mov: number, u: Umbrales = UMBRALES): Estado {
  if (c.orillasVistas < 3) return 'buscando'
  if (c.orillasVistas === 3 || (c.ocupacion !== null && c.ocupacion < 0.72)) return 'acerca'
  if (c.reflejo > u.reflejoMax) return 'reflejo'
  if (mov > u.movimientoMax) return 'quieto'
  if (c.nitidez < u.nitidezMin) return 'borrosa'
  return 'listo'
}

export const MENSAJE: Record<Estado, string> = {
  buscando: 'Coloca la credencial dentro del marco',
  acerca: 'Acerca la credencial hasta que llene el marco',
  reflejo: 'Hay un reflejo: inclina un poco la credencial',
  quieto: 'Mantén el teléfono quieto…',
  borrosa: 'Enfocando… acerca o aleja un poco',
  listo: '¡Listo! Tomando la foto…',
}
