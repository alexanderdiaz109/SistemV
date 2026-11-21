import type { EventValue, EventStatus, VotEvent } from '../types'

/** Peso configurable de cada tipo de evento. Un acto donde solo habla el
 *  candidato pesa más que uno con entrega de regalos. */
export const PESO_EVENTO: Record<EventValue, number> = { alto: 3, medio: 2, bajo: 1 }

export const NOMBRE_VALOR: Record<EventValue, string> = {
  alto: 'Alto',
  medio: 'Medio',
  bajo: 'Bajo',
}

/** Fecha local en formato YYYY-MM-DD (no UTC, para no desfasar por zona horaria). */
export function hoyISO(d = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function estadoEvento(e: Pick<VotEvent, 'fecha'>, hoy = hoyISO()): EventStatus {
  if (e.fecha === hoy) return 'hoy'
  return e.fecha > hoy ? 'programado' : 'finalizado'
}

/** Regla de negocio: solo se puede entrar a capturar el día del evento. */
export function puedeCapturar(e: Pick<VotEvent, 'fecha'>): boolean {
  return estadoEvento(e) === 'hoy'
}

/**
 * Puntuación de afinidad 0-100 basada en reglas (no es un modelo estadístico).
 * Suma el peso de cada evento al que asistió, con rendimientos decrecientes.
 */
export function puntuacionAfinidad(valores: EventValue[]): number {
  const bruto = valores.reduce((acc, v) => acc + PESO_EVENTO[v], 0)
  return Math.round(100 * (1 - Math.exp(-bruto / 6)))
}
