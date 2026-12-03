import { useState } from 'react'
import type { VizTheme } from '../../theme'
import type { Partido } from '../../types'
import { eje, niceTicks, Tip, useSize } from './utils'

export interface PuntoDisp { id: string; x: number; y: number; partido: Partido; titulo: string; detalle: string }

/** Dispersión con una zona resaltada: poco margen histórico y poca asistencia. */
export default function Scatter({ puntos, theme, xTitulo, yTitulo, zona }: { puntos: PuntoDisp[]; theme: VizTheme; xTitulo: string; yTitulo: string; zona: { x: number; y: number; etiqueta: string } }) {
  const [ref, w] = useSize<HTMLDivElement>()
  const [act, setAct] = useState<string | null>(null)
  const H = 300, m = { t: 10, r: 14, b: 44, l: 50 }
  const iw = Math.max(60, w - m.l - m.r), ih = H - m.t - m.b
  const xt = niceTicks(Math.max(...puntos.map(p => p.x), zona.x, 10), 3), yt = niceTicks(Math.max(...puntos.map(p => p.y), zona.y, 10), 4)
  const xmax = xt[xt.length - 1], ymax = yt[yt.length - 1]
  const X = (v: number) => m.l + (v / xmax) * iw, Y = (v: number) => m.t + ih - (v / ymax) * ih
  const zx1 = Math.max(m.l, X(0)), zx2 = Math.min(m.l + iw, X(zona.x))
  const zy1 = Math.max(m.t, Y(zona.y)), zy2 = Math.min(m.t + ih, Y(0))
  const a = puntos.find(p => p.id === act)
  const partidos: Partido[] = ['A', 'B', 'C']

  const mover = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - r.left + m.l, py = e.clientY - r.top + m.t
    let mejor: PuntoDisp | null = null, d2 = 22 * 22
    for (const p of puntos) { const d = (X(p.x) - px) ** 2 + (Y(p.y) - py) ** 2; if (d < d2) { d2 = d; mejor = p } }
    setAct(mejor?.id ?? null)
  }

  return (
    <div className="chart" ref={ref}>
      <div className="legend" style={{ marginBottom: 8 }}>{partidos.map(p => <span key={p}><i style={{ background: theme.partido[p] }} />Partido {p}</span>)}</div>
      <svg width={w} height={H} role="img" aria-label={`${yTitulo} contra ${xTitulo}, un punto por sección. La vista Tabla lista las secciones a reforzar.`}>
        <rect x={zx1} y={zy1} width={Math.max(0, zx2 - zx1)} height={Math.max(0, zy2 - zy1)} fill={theme.ink} opacity={0.05} />
        <text x={zx1 + 8} y={zy1 + 16} fontSize={11.5} fontWeight={600} fill={theme.ink2}>{zona.etiqueta}</text>
        {yt.map(t => (
          <g key={t}>
            <line x1={m.l} x2={m.l + iw} y1={Y(t)} y2={Y(t)} stroke={t === 0 ? theme.axis : theme.grid} />
            <text x={m.l - 9} y={Y(t) + 4} textAnchor="end" fontSize={11} fill={theme.muted}>{eje(t)}</text>
          </g>
        ))}
        {xt.map(t => <text key={t} x={X(t)} y={m.t + ih + 18} textAnchor="middle" fontSize={11} fill={theme.muted}>{t}</text>)}
        <text x={m.l + iw / 2} y={H - 6} textAnchor="middle" fontSize={11.5} fill={theme.ink2}>{xTitulo}</text>
        <text transform={`translate(13 ${m.t + ih / 2}) rotate(-90)`} textAnchor="middle" fontSize={11.5} fill={theme.ink2}>{yTitulo}</text>
        {puntos.map(p => <circle key={p.id} cx={X(p.x)} cy={Y(p.y)} r={act === p.id ? 7 : 5} fill={theme.partido[p.partido]} stroke={theme.surface} strokeWidth={2} />)}
        <rect x={m.l} y={m.t} width={iw} height={ih} fill="transparent" onPointerMove={mover} onPointerDown={mover} onPointerLeave={() => setAct(null)} />
      </svg>
      {a && <Tip x={X(a.x)} y={Y(a.y)}><b>{a.titulo}</b><div className="k"><span className="sw" style={{ background: theme.partido[a.partido] }} />Partido {a.partido}</div><div style={{ color: 'var(--ink-2)' }}>{a.detalle}</div></Tip>}
    </div>
  )
}
