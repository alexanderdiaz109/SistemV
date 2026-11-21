import { useState } from 'react'
import { num } from '../../services/format'
import { textoSobre, Tip } from './utils'

export interface Parte { id: string; nombre: string; valor: number; color: string }

/** Barra segmentada de 28 px: una sola totalidad repartida en partes (máx. 6). */
export default function SegBar({ partes, unidad }: { partes: Parte[]; unidad: string }) {
  const [act, setAct] = useState<{ id: string; x: number } | null>(null)
  const total = partes.reduce((a, p) => a + p.valor, 0)
  const visibles = partes.filter(p => p.valor > 0)
  const p = partes.find(x => x.id === act?.id)
  const mostrar = (id: string) => (e: React.PointerEvent | React.FocusEvent) => {
    const cont = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect()
    const el = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setAct({ id, x: 'clientX' in e ? e.clientX - cont.left : el.left - cont.left + el.width / 2 })
  }
  const resumen = partes.map(x => `${x.nombre}: ${num(x.valor)} ${unidad} (${total ? Math.round((x.valor / total) * 100) : 0}%)`).join('; ')
  return (
    <div className="chart">
      <div className="segbar" role="img" aria-label={resumen} style={{ position: 'relative' }}>
        {visibles.map(x => {
          const share = x.valor / total
          return (
            <div key={x.id} tabIndex={0} style={{ flex: `${x.valor} 1 0`, background: x.color, color: textoSobre(x.color) }}
              onPointerMove={mostrar(x.id)} onPointerLeave={() => setAct(null)} onFocus={mostrar(x.id)} onBlur={() => setAct(null)}>
              {share >= 0.12 ? `${Math.round(share * 100)}%` : ''}
            </div>
          )
        })}
        {act && p && <Tip x={act.x} y={0}><b>{p.nombre}</b><div className="k"><span className="sw" style={{ background: p.color }} />{num(p.valor)} {unidad} · {Math.round((p.valor / total) * 100)}%</div></Tip>}
      </div>
      <div className="legend" style={{ marginTop: 12 }}>{partes.map(x => <span key={x.id}><i className="sq" style={{ background: x.color }} />{x.nombre}</span>)}</div>
    </div>
  )
}
