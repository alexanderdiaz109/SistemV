const nf = new Intl.NumberFormat('es-MX')
export const num = (n: number) => nf.format(n)
export const pct = (n: number) => `${Math.round(n)}%`

/** Evita exponer conteos exactos menores a 5 para no identificar personas en secciones pequeñas. */
export const conteoPrivado = (n: number) => (n > 0 && n < 5 ? '< 5' : num(n))

/** Interpreta YYYY-MM-DD como fecha local (sin desfase de zona horaria). */
export function parseISO(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
export const fechaLarga = (d: Date | string = new Date()) =>
  cap((typeof d === 'string' ? parseISO(d) : d).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' }))
export const fechaCorta = (iso: string) =>
  parseISO(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }).replace('.', '')
export const diaSemana = (iso: string) => cap(parseISO(iso).toLocaleDateString('es-MX', { weekday: 'short' }).replace('.', ''))
export const iniciales = (nombre: string) =>
  nombre.split(' ').filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase()

/** Singular o plural según la cantidad: pl(1, 'evento') → '1 evento'; pl(2, 'evento') → '2 eventos'. */
export const pl = (n: number, sing: string, plur = `${sing}s`) => `${num(n)} ${n === 1 ? sing : plur}`
