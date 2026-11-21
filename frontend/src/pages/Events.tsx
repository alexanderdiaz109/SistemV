import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Lock, Plus, ScanLine } from 'lucide-react'
import { api } from '../services/api'
import { useAsync } from '../services/useAsync'
import { useSesion } from '../services/session'
import { estadoEvento, hoyISO, puedeCapturar } from '../services/scoring'
import { fechaCorta, fechaLarga, num } from '../services/format'
import { EstadoChip, Meter, Modal, Seg, ValorMark, Vacio } from '../components/ui'
import type { EventValue, VotEvent } from '../types'

type Tab = 'hoy' | 'proximos' | 'anteriores' | 'todos'

export default function Events() {
  const { workspace, can } = useSesion()
  const { data: eventos, recargar } = useAsync(() => api.listarEventos(workspace), [workspace])
  const { data: conteo } = useAsync(() => api.contarAsistentes(workspace), [workspace])
  const [tab, setTab] = useState<Tab | null>(null)
  const [abierto, setAbierto] = useState(false)

  if (!eventos) return <p className="muted">Cargando…</p>

  const est = (e: VotEvent) => estadoEvento(e)
  const hoy = eventos.filter(e => est(e) === 'hoy')
  const prox = eventos.filter(e => est(e) === 'programado')
  const ant = eventos.filter(e => est(e) === 'finalizado')
  const activa: Tab = tab ?? (hoy.length ? 'hoy' : 'proximos')
  const lista = { hoy, proximos: prox, anteriores: ant, todos: eventos }[activa]
    .slice().sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora) * (activa === 'anteriores' ? -1 : 1))

  const dias = [...new Set(lista.map(e => e.fecha))]

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Eventos</h1>
          <p>La captura solo se abre el día del evento. Los futuros se programan y los pasados quedan para consulta.</p>
        </div>
        {can('eventos:crear') && <button className="btn primary" onClick={() => setAbierto(true)}><Plus size={17} />Nuevo evento</button>}
      </div>

      <div style={{ marginBottom: 14, overflowX: 'auto' }}>
        <Seg<Tab> label="Filtrar por fecha" value={activa} onChange={setTab} options={[
          { value: 'hoy', label: 'Hoy', count: hoy.length }, { value: 'proximos', label: 'Próximos', count: prox.length },
          { value: 'anteriores', label: 'Anteriores', count: ant.length }, { value: 'todos', label: 'Todos', count: eventos.length },
        ]} />
      </div>

      {lista.length === 0 && (
        <Vacio titulo={activa === 'hoy' ? 'Hoy no hay eventos' : 'No hay eventos en esta lista'}>
          {can('eventos:crear') ? 'Crea uno con “Nuevo evento”.' : 'Pide a tu coordinador que programe el siguiente.'}
        </Vacio>
      )}

      {dias.map(d => (
        <section key={d}>
          <h2 className="agenda-day">{d === hoyISO() ? <>Hoy<span className="muted" style={{ fontWeight: 500 }}> · {fechaLarga(d)}</span></> : fechaLarga(d)}</h2>
          {lista.filter(e => e.fecha === d).map(e => {
            const ok = puedeCapturar(e)
            const n = conteo?.[e.id] ?? 0
            const e_ = est(e)
            return (
              <article key={e.id} className={`ev ${ok ? 'is-hoy' : ''}`}>
                <span className="hora">{e.hora}</span>
                <div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="tit">{e.nombre}</span>{e_ === 'hoy' && <EstadoChip estado="hoy" />}
                  </div>
                  <div className="meta">{e.tipo} · {e.lugar}, {e.municipio}</div>
                </div>
                <div>
                  <ValorMark valor={e.valor} corto />
                  {e_ === 'programado'
                    ? <div className="cap-l">Aforo previsto: {num(e.capacidad)}</div>
                    : <><div style={{ marginTop: 7 }}><Meter pct={(n / e.capacidad) * 100} label={`Aforo de ${e.nombre}`} /></div><div className="cap-l">{num(n)} de {num(e.capacidad)} asistentes</div></>}
                </div>
                <div className="acc">
                  {ok
                    ? <Link className="btn primary" to={`/eventos/${e.id}/captura`}><ScanLine size={17} />Abrir captura</Link>
                    : <span className="btn sm ghost" aria-disabled="true" title="La captura solo se abre el día del evento"><Lock size={14} />{e_ === 'programado' ? `Se abre el ${fechaCorta(e.fecha)}` : 'Captura cerrada'}</span>}
                </div>
              </article>
            )
          })}
        </section>
      ))}

      {abierto && <NuevoEvento onClose={() => setAbierto(false)} onCreado={() => { setAbierto(false); recargar() }} />}
    </>
  )
}

const AYUDA_VALOR: Record<EventValue, string> = {
  alto: 'El candidato habla y no hay regalos: quien asiste va por la propuesta.',
  medio: 'Recorridos y reuniones con mezcla de motivos.',
  bajo: 'Entrega de apoyos o regalos: la asistencia no indica intención de voto.',
}

function NuevoEvento({ onClose, onCreado }: { onClose: () => void; onCreado: () => void }) {
  const { workspace } = useSesion()
  const [f, setF] = useState({ nombre: '', fecha: hoyISO(), hora: '18:00', lugar: '', municipio: 'Mérida', valor: 'medio' as EventValue, tipo: '', capacidad: 200 })
  const [error, setError] = useState('')
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF(p => ({ ...p, [k]: v }))

  const enviar = async (ev: FormEvent) => {
    ev.preventDefault()
    setError('')
    if (!f.nombre.trim() || !f.lugar.trim()) return setError('Escribe el nombre y el lugar del evento.')
    try {
      await api.crearEvento({ ...f, nombre: f.nombre.trim(), lugar: f.lugar.trim(), workspace })
      onCreado()
    } catch (e) { setError((e as Error).message) }
  }

  return (
    <Modal title="Nuevo evento" onClose={onClose}>
      <form onSubmit={enviar} style={{ display: 'grid', gap: 14 }}>
        <div className="form-grid">
          <label className="field full">Nombre<input value={f.nombre} onChange={e => set('nombre', e.target.value)} autoFocus required /></label>
          <label className="field">Fecha<input type="date" min={hoyISO()} value={f.fecha} onChange={e => set('fecha', e.target.value)} required /></label>
          <label className="field">Hora<input type="time" value={f.hora} onChange={e => set('hora', e.target.value)} required /></label>
          <label className="field">Lugar<input value={f.lugar} onChange={e => set('lugar', e.target.value)} required /></label>
          <label className="field">Municipio<input value={f.municipio} onChange={e => set('municipio', e.target.value)} required /></label>
          <label className="field">Tipo de evento<input value={f.tipo} placeholder="Mitin, foro, entrega de apoyos…" onChange={e => set('tipo', e.target.value)} /></label>
          <label className="field">Aforo previsto<input type="number" min={1} value={f.capacidad} onChange={e => set('capacidad', Number(e.target.value))} /></label>
        </div>
        <div className="field">Valor del evento
          <Seg<EventValue> label="Valor del evento" value={f.valor} onChange={v => set('valor', v)} options={[{ value: 'alto', label: 'Alto' }, { value: 'medio', label: 'Medio' }, { value: 'bajo', label: 'Bajo' }]} />
          <small style={{ fontWeight: 450 }}>{AYUDA_VALOR[f.valor]}</small>
        </div>
        {error && <div className="msg bad" role="alert">{error}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary">Guardar evento</button>
        </div>
      </form>
    </Modal>
  )
}
