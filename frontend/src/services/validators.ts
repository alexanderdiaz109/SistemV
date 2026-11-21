const CURP_RE = /^[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d$/
const CLAVE_RE = /^[A-Z]{6}\d{8}[HM]\d{3}$/

export const normaliza = (s: string) => s.trim().toUpperCase().replace(/\s+/g, '')

export function validaCurp(v: string): boolean {
  return CURP_RE.test(normaliza(v))
}
export function validaClaveElector(v: string): boolean {
  return CLAVE_RE.test(normaliza(v))
}
export function validaSeccion(v: string | number): boolean {
  const n = Number(v)
  return Number.isInteger(n) && n >= 1 && n <= 9999
}
export function validaVigencia(v: string | number): boolean {
  const n = Number(v)
  return Number.isInteger(n) && n >= new Date().getFullYear() && n <= new Date().getFullYear() + 15
}
/** Muestra solo los últimos 4 caracteres de un dato sensible. */
export function enmascara(v: string): string {
  return v.length <= 4 ? v : '•'.repeat(v.length - 4) + v.slice(-4)
}
