import { useState, type ReactNode } from 'react'
import { Panel, Seg } from '../ui'

export interface TablaDatos { cols: string[]; filas: (string | number)[][] }

/** Panel de gráfica con alternancia Gráfica / Tabla (la tabla es la vista accesible). */
export default function ChartPanel({ title, sub, tabla, children, extra }: { title: string; sub?: ReactNode; tabla: TablaDatos; children: ReactNode; extra?: ReactNode }) {
  const [vista, setVista] = useState<'grafica' | 'tabla'>('grafica')
  return (
    <Panel
      title={title}
      sub={sub}
      action={<Seg label={`Vista de ${title}`} value={vista} onChange={setVista} options={[{ value: 'grafica', label: 'Gráfica' }, { value: 'tabla', label: 'Tabla' }]} />}
    >
      {vista === 'grafica' ? <>{children}{extra}</> : (
        <div className="vt-scroll">
          <table className="vt">
            <thead><tr>{tabla.cols.map((c, i) => <th key={c} className={i > 0 ? 'r' : ''}>{c}</th>)}</tr></thead>
            <tbody>{tabla.filas.map((f, i) => <tr key={i}>{f.map((c, j) => <td key={j} className={j > 0 ? 'r' : ''}>{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}
