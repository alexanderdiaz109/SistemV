import type { VizTheme } from '../../theme'

/** Mini línea de 12–14 puntos: el periodo actual va en el color de acento. */
export default function Spark({ valores, theme, ancho = 96, alto = 30 }: { valores: number[]; theme: VizTheme; ancho?: number; alto?: number }) {
  const max = Math.max(...valores, 1), min = Math.min(...valores, 0)
  const X = (i: number) => 4 + (i * (ancho - 12)) / (valores.length - 1)
  const Y = (v: number) => 4 + (alto - 8) - ((v - min) / (max - min || 1)) * (alto - 8)
  const d = valores.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('')
  const u = valores.length - 1
  return (
    <svg width={ancho} height={alto} aria-hidden="true">
      <path d={d} fill="none" stroke={theme.muted} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" opacity={0.7} />
      <circle cx={X(u)} cy={Y(valores[u])} r={4} fill={theme.accent} stroke={theme.surface} strokeWidth={2} />
    </svg>
  )
}
