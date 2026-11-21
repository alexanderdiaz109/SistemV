import { useState } from 'react'
import type { VizTheme } from '../../theme'
import { num } from '../../services/format'
import { eje, niceTicks, Tip, useSize } from './utils'

export interface Punto { etiqueta: string; largo: string; y: number }

/** Línea de 2 px con área tenue, un solo color. Pasa el cursor o usa las flechas para explorar. */
export default function AreaLine({ data, theme, unidad, ariaLabel }: { data: Punto[]; theme: VizTheme; unidad: string; ariaLabel: string }) {
  const [ref, w] = useSize<HTMLDivElement>()
  const [act, setAct] = useState<number | null>(null)
  const H = 244, m = { t: 14, r: 54, b: 28, l: 42 }
  const iw = Math.max(40, w - m.l - m.r), ih = H - m.t - m.b
  const n = data.length
  const ticks = niceTicks(Math.max(1, ...data.map(d => d.y)), 4)
  const ymax = ticks[ticks.length - 1]
  const X = (i: number) => m.l + (n === 1 ? iw / 2 : (i * iw) / (n - 1))
  const Y = (v: number) => m.t + ih - (v / ymax) * ih
  const linea = data.map((d, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(d.y).toFixed(1)}`).join('')
  const area = `${linea}L${X(n - 1)},${Y(0)}L${X(0)},${Y(0)}Z`
  const cada = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 64))))
  const ultimo = data[n - 1]

  const mover = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    setAct(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1)))))
  }
  const teclas = (e: React.KeyboardEvent) => {
    const i = act ?? n - 1
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null
    if (next !== null) { e.preventDefault(); setAct(Math.max(0, Math.min(n - 1, next))) }
    if (e.key === 'Escape') setAct(null)
  }

  return (
    <div className="chart" ref={ref}>
      <svg width={w} height={H} role="img" aria-label={`${ariaLabel}. Usa las flechas para recorrer los días.`} tabIndex={0} onKeyDown={teclas} onFocus={() => act === null && setAct(n - 1)} onBlur={() => setAct(null)}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={m.l} x2={m.l + iw} y1={Y(t)} y2={Y(t)} stroke={t === 0 ? theme.axis : theme.grid} strokeWidth={1} />
            <text x={m.l - 10} y={Y(t) + 4} textAnchor="end" fontSize={11} fill={theme.muted}>{eje(t)}</text>
          </g>
        ))}
        {data.map((d, i) => (n - 1 - i) % cada === 0 && (
          <text key={d.etiqueta} x={X(i)} y={H - 6} textAnchor="middle" fontSize={11} fill={theme.muted}>{d.etiqueta}</text>
        ))}
        <g className="reveal">
          <path d={area} fill={theme.accent} opacity={0.1} />
          <path d={linea} fill="none" stroke={theme.accent} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        </g>
        {act !== null && <line x1={X(act)} x2={X(act)} y1={m.t} y2={m.t + ih} stroke={theme.axis} strokeWidth={1} />}
        <circle cx={X(n - 1)} cy={Y(ultimo.y)} r={4.5} fill={theme.accent} stroke={theme.surface} strokeWidth={2} />
        <text x={X(n - 1) + 11} y={Y(ultimo.y) + 4} fontSize={12.5} fontWeight={650} fill={theme.ink}>{num(ultimo.y)}</text>
        {act !== null && act !== n - 1 && <circle cx={X(act)} cy={Y(data[act].y)} r={4.5} fill={theme.accent} stroke={theme.surface} strokeWidth={2} />}
        <rect x={m.l} y={m.t} width={iw} height={ih} fill="transparent" onPointerMove={mover} onPointerDown={mover} onPointerLeave={() => setAct(null)} />
      </svg>
      {act !== null && (
        <Tip x={X(act)} y={Y(data[act].y)}>
          <div style={{ color: 'var(--ink-2)' }}>{data[act].largo}</div>
          <div className="k"><span className="sw" style={{ background: theme.accent }} /><b>{num(data[act].y)}</b> {unidad}</div>
        </Tip>
      )}
    </div>
  )
}
