import { Eye, EyeOff, X } from 'lucide-react'
import { useEffect, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import type { Etiqueta, EventStatus, EventValue } from '../types'
import { NOMBRE_VALOR } from '../services/scoring'
import { iniciales } from '../services/format'
import { useSesion } from '../services/session'

export const NOMBRE_ETIQUETA: Record<Etiqueta, string> = { propio: 'Propio', afin: 'Afín', indeciso: 'Indeciso', contrario: 'Contrario', sin_etiqueta: 'Sin etiqueta' }

export function Panel({ title, sub, action, children, className = '' }: { title?: string; sub?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      {(title || action) && (
        <header className="panel-h">
          <div><h3>{title}</h3>{sub && <p className="sub">{sub}</p>}</div>
          {action}
        </header>
      )}
      {children}
    </section>
  )
}

/** Glifo de tres barras: el valor se lee por la altura, no solo por el color. */
export function ValorMark({ valor, corto = false }: { valor: EventValue; corto?: boolean }) {
  const { viz } = useSesion()
  const n = valor === 'alto' ? 3 : valor === 'medio' ? 2 : 1
  return (
    <span className="valor" title={`Valor ${NOMBRE_VALOR[valor].toLowerCase()}`}>
      <span className="bars" aria-hidden="true">
        {[0, 1, 2].map(i => <i key={i} style={i < n ? { background: viz.valor[valor] } : undefined} />)}
      </span>
      {corto ? NOMBRE_VALOR[valor] : `Valor ${NOMBRE_VALOR[valor].toLowerCase()}`}
    </span>
  )
}

const ESTADOS: Record<EventStatus, string> = { hoy: 'Hoy', programado: 'Programado', finalizado: 'Finalizado' }
export function EstadoChip({ estado }: { estado: EventStatus }) {
  return <span className={`chip ${estado === 'hoy' ? 'hoy' : estado === 'finalizado' ? 'off' : ''}`}>{estado === 'hoy' && <span className="dot" />}{ESTADOS[estado]}</span>
}

export function EtiquetaChip({ e, partido }: { e: Etiqueta; partido?: string }) {
  const { viz } = useSesion()
  return (
    <span className="chip">
      <span className="dot" style={e === 'sin_etiqueta' ? { background: 'transparent', boxShadow: `inset 0 0 0 1.5px ${viz.muted}` } : { background: viz.etiqueta[e] }} />
      {NOMBRE_ETIQUETA[e]}{partido ? ` · P${partido}` : ''}
    </span>
  )
}

export function Meter({ pct, label }: { pct: number; label?: string }) {
  const v = Math.max(0, Math.min(100, pct))
  return <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v)} aria-label={label}><i style={{ width: `${v}%` }} /></div>
}

export const Avatar = ({ nombre }: { nombre: string }) => <span className="avatar" aria-hidden="true">{iniciales(nombre)}</span>

export function Seg<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; count?: number }[]; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(o => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}{o.count !== undefined && <span className="count">{o.count}</span>}
        </button>
      ))}
    </div>
  )
}

function useEscape(onClose: () => void) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEscape(onClose)
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={title} onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <header className="panel-h"><h3>{title}</h3><button className="icon-btn" onClick={onClose} aria-label="Cerrar"><X size={18} /></button></header>
        {children}
      </div>
    </div>
  )
}

export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEscape(onClose)
  return (
    <div className="overlay right" role="dialog" aria-modal="true" aria-label={title} onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <aside className="drawer">
        <header className="panel-h"><h3 className="display" style={{ fontSize: '1.4rem' }}>{title}</h3><button className="icon-btn" onClick={onClose} aria-label="Cerrar"><X size={18} /></button></header>
        {children}
      </aside>
    </div>
  )
}

export const Vacio = ({ titulo, children }: { titulo?: string; children?: ReactNode }) => (
  <div className="vacio">{titulo && <strong>{titulo}</strong>}{children}</div>
)

export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [visible, setVisible] = useState(false)
  return (
    <span className="pw">
      <input {...props} type={visible ? 'text' : 'password'} />
      <button
        type="button"
        className="pw-toggle"
        onClick={() => setVisible(v => !v)}
        aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
        aria-pressed={visible}
        title={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
      >
        {visible ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </span>
  )
}
