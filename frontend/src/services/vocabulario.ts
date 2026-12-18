import type { Workspace } from '../types'

/**
 * Palabras que cambian según el espacio. Campaña habla de asistentes y afinidad;
 * Gobierno atiende a toda la ciudadanía: habla de beneficiarios y nunca clasifica por preferencia política.
 */
export interface Vocabulario {
  politico: boolean
  asistente: string
  asistentes: string
  Asistente: string
  Asistentes: string
  abrevAsist: string
}

const CAMPANA: Vocabulario = {
  politico: true,
  asistente: 'asistente', asistentes: 'asistentes',
  Asistente: 'Asistente', Asistentes: 'Asistentes',
  abrevAsist: 'asist.',
}

const GOBIERNO: Vocabulario = {
  politico: false,
  asistente: 'beneficiario', asistentes: 'beneficiarios',
  Asistente: 'Beneficiario', Asistentes: 'Beneficiarios',
  abrevAsist: 'benef.',
}

export function vocabulario(ws: Workspace): Vocabulario {
  return ws === 'gobierno' ? GOBIERNO : CAMPANA
}
