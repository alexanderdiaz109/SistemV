import { useState } from 'react'
import { Meter } from '../ui'
import { Tip } from './utils'
import { num } from '../../services/format'

export interface FilaMedidor { id: string; nombre: string; valor: number; total: number; detalle: string }

/** Una barra por fila contra su propio total; las barras quedan alineadas. */
export default function MeterList({ filas, unidad }: { filas: FilaMedidor[]; unidad: string }) {
  const [act, setAct] = useState<{ id: string; x: number; y: number } | null>(null)
  const f = filas.find(r => r.id === act?.id)
  const mostrar = (id: string) => (e: React.PointerEvent | React.FocusEvent) => {
    const cont = (e.currentTarget as HTMLElement).closest('.chart')!.getBoundingClientRect()
    const el = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const x = 'clientX' in e ? e.clientX - cont.left : el.left - cont.left + el.width / 2
    setAct({ id, x, y: el.top - cont.top + 4 })
  }
  return (
    <div className="chart">
      <div className="meterlist">
        {filas.map(r => (
          <div key={r.id} className="ml-row" tabIndex={0} onPointerMove={mostrar(r.id)} onPointerLeave={() => setAct(null)} onFocus={mostrar(r.id)} onBlur={() => setAct(null)}
            aria-label={`${r.nombre}: ${r.valor} de ${r.total} ${unidad}`}>
            <span className="nm">{r.nombre}</span>
            <Meter pct={(r.valor / Math.max(1, r.total)) * 100} label={r.nombre} />
            <span className="fg"><b>{Math.round((r.valor / Math.max(1, r.total)) * 100)}%</b> · {num(r.valor)}/{num(r.total)}</span>
          </div>
        ))}
      </div>
      {act && f && <Tip x={act.x} y={act.y}><b>{f.nombre}</b><div style={{ color: 'var(--ink-2)' }}>{f.detalle}</div></Tip>}
    </div>
  )
}
