import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Ban, Lock, Pencil, Plus, RotateCcw, ScanLine } from 'lucide-react'
import { api } from '../services/api'
import { useAsync } from '../services/useAsync'
import { useSesion } from '../services/session'
import { vocabulario } from '../services/vocabulario'
import { estadoEvento, hoyISO, puedeCapturar } from '../services/scoring'
import { fechaCorta, fechaLarga, num } from '../services/format'
import { EstadoChip, Meter, Modal, Seg, ValorMark, Vacio } from '../components/ui'
import type { EventValue, Seccion, VotEvent } from '../types'

type Tab = 'hoy' | 'proximos' | 'anteriores' | 'todos'

export default function Events() {
  const { workspace, can } = useSesion()
  const voc = vocabulario(workspace)
  const { data: eventos, recargar } = useAsync(() => api.listarEventos(workspace), [workspace])
  const { data: secciones } = useAsync(
    () => (can('mapa') ? api.listarSecciones() : Promise.resolve([] as Seccion[])),
    [workspace],
  )
  const [tab, setTab] = useState<Tab | null>(null)
  const [modalEvento, setModalEvento] = useState<VotEvent | 'nuevo' | null>(null)

  if (!eventos) return <p className="muted">Cargando…</p>

  const est = (e: VotEvent) => estadoEvento(e)
  const hoy = eventos.filter(e => est(e) === 'hoy')
  const prox = eventos.filter(e => est(e) === 'programado')
  const ant = eventos.filter(e => est(e) === 'finalizado')
  const activa: Tab = tab ?? (hoy.length ? 'hoy' : 'proximos')
  const lista = { hoy, proximos: prox, anteriores: ant, todos: eventos }[activa]
    .slice().sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora) * (activa === 'anteriores' ? -1 : 1))

  const dias = [...new Set(lista.map(e => e.fecha))]

  const toggleCancelar = async (e: VotEvent) => {
    await api.actualizarEvento(e.id, { cancelar: !e.canceladoEn }, workspace)
    recargar()
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Eventos</h1>
          <p>La captura solo se abre el día del evento. Los futuros se programan y los pasados quedan para consulta.</p>
        </div>
        {can('eventos:crear') && (
          <button className="btn primary" onClick={() => setModalEvento('nuevo')}>
            <Plus size={17} />Nuevo evento
          </button>
        )}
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
          <div className="ev-grid">
          {lista.filter(e => e.fecha === d).map(e => {
            const cancelado = Boolean(e.canceladoEn)
            const ok = !cancelado && puedeCapturar(e)
            const n = e.asistentes ?? 0
            const e_ = est(e)
            return (
              <article key={e.id} className={`ev ${ok ? 'is-hoy' : ''}`} style={cancelado ? { opacity: 0.65 } : undefined}>
                <span className="hora">{e.hora}</span>
                <div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="tit">{e.nombre}</span>
                    {e_ === 'hoy' && !cancelado && <EstadoChip estado="hoy" />}
                    {cancelado && <span className="chip off">Cancelado</span>}
                  </div>
                  <div className="meta">
                    {e.tipo} · {e.lugar}, {e.municipio}
                    {e.seccion ? ` · Sección ${e.seccion}` : ''}
                  </div>
                </div>
                <div>
                  {voc.politico && <ValorMark valor={e.valor} corto />}
                  {e_ === 'programado'
                    ? <div className="cap-l">Aforo previsto: {num(e.capacidad)}</div>
                    : <><div style={{ marginTop: 7 }}><Meter pct={(n / e.capacidad) * 100} label={`Aforo de ${e.nombre}`} /></div><div className="cap-l">{num(n)} de {num(e.capacidad)} {voc.asistentes}</div></>}
                </div>
                <div className="acc" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {can('eventos:crear') && e_ !== 'finalizado' && (
                    <>
                      <button type="button" className="btn sm ghost" onClick={() => setModalEvento(e)} title="Editar evento" aria-label={`Editar ${e.nombre}`}>
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        className="btn sm ghost"
                        onClick={() => void toggleCancelar(e)}
                        title={cancelado ? 'Reactivar evento' : 'Cancelar evento'}
                        aria-label={cancelado ? `Reactivar ${e.nombre}` : `Cancelar ${e.nombre}`}
                      >
                        {cancelado ? <RotateCcw size={14} /> : <Ban size={14} />}
                      </button>
                    </>
                  )}
                  {ok
                    ? <Link className="btn primary" to={`/eventos/${e.id}/captura`}><ScanLine size={17} />Abrir captura</Link>
                    : <span className="btn sm ghost" aria-disabled="true" title={cancelado ? 'Evento cancelado' : 'La captura solo se abre el día del evento'}><Lock size={14} />{cancelado ? 'Cancelado' : e_ === 'programado' ? `Se abre el ${fechaCorta(e.fecha)}` : 'Captura cerrada'}</span>}
                </div>
              </article>
            )
          })}
          </div>
        </section>
      ))}

      {modalEvento && (
        <EventoModal
          inicial={modalEvento === 'nuevo' ? null : modalEvento}
          secciones={secciones ?? []}
          onClose={() => setModalEvento(null)}
          onGuardado={() => { setModalEvento(null); recargar() }}
        />
      )}
    </>
  )
}

const AYUDA_VALOR: Record<EventValue, string> = {
  alto: 'El candidato habla y no hay regalos: quien asiste va por la propuesta.',
  medio: 'Recorridos y reuniones con mezcla de motivos.',
  bajo: 'Entrega de apoyos o regalos: la asistencia no indica intención de voto.',
}

function EventoModal({
  inicial,
  secciones,
  onClose,
  onGuardado,
}: {
  inicial: VotEvent | null
  secciones: Seccion[]
  onClose: () => void
  onGuardado: () => void
}) {
  const { workspace } = useSesion()
  const politico = vocabulario(workspace).politico
  const esEdicion = inicial !== null
  const [f, setF] = useState({
    nombre: inicial?.nombre ?? '',
    fecha: inicial?.fecha ?? hoyISO(),
    hora: inicial?.hora ?? '18:00',
    lugar: inicial?.lugar ?? '',
    municipio: inicial?.municipio ?? 'Mérida',
    seccion: inicial?.seccion ? String(inicial.seccion) : '',
    valor: (inicial?.valor ?? 'medio') as EventValue,
    tipo: inicial?.tipo ?? '',
    capacidad: inicial?.capacidad ?? 200,
  })
  const [error, setError] = useState('')
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF(p => ({ ...p, [k]: v }))

  const seleccionarSeccion = (secVal: string) => {
    const found = secciones.find(s => String(s.id) === secVal)
    setF(p => ({
      ...p,
      seccion: secVal,
      municipio: found ? found.municipio : p.municipio,
    }))
  }

  const enviar = async (ev: FormEvent) => {
    ev.preventDefault()
    setError('')
    if (!f.nombre.trim() || !f.lugar.trim()) return setError('Escribe el nombre y el lugar del evento.')
    const seccionNum = f.seccion.trim() ? Number(f.seccion) : null
    try {
      if (esEdicion && inicial) {
        await api.actualizarEvento(
          inicial.id,
          {
            nombre: f.nombre.trim(),
            fecha: f.fecha !== inicial.fecha ? f.fecha : undefined,
            hora: f.hora,
            lugar: f.lugar.trim(),
            municipio: f.municipio.trim(),
            seccion: seccionNum,
            valor: f.valor,
            tipo: f.tipo.trim(),
            capacidad: f.capacidad,
          },
          workspace,
        )
      } else {
        await api.crearEvento({
          nombre: f.nombre.trim(),
          fecha: f.fecha,
          hora: f.hora,
          lugar: f.lugar.trim(),
          municipio: f.municipio.trim(),
          seccion: seccionNum,
          valor: f.valor,
          tipo: f.tipo.trim(),
          capacidad: f.capacidad,
          workspace,
        })
      }
      onGuardado()
    } catch (e) { setError((e as Error).message) }
  }

  return (
    <Modal title={esEdicion ? 'Editar evento' : 'Nuevo evento'} onClose={onClose}>
      <form onSubmit={enviar} style={{ display: 'grid', gap: 14 }}>
        <div className="form-grid">
          <label className="field full">Nombre<input value={f.nombre} onChange={e => set('nombre', e.target.value)} autoFocus required /></label>
          <label className="field">Fecha<input type="date" min={hoyISO()} value={f.fecha} onChange={e => set('fecha', e.target.value)} required /></label>
          <label className="field">Hora<input type="time" value={f.hora} onChange={e => set('hora', e.target.value)} required /></label>
          <label className="field">Lugar<input value={f.lugar} onChange={e => set('lugar', e.target.value)} required /></label>
          <label className="field">Municipio<input value={f.municipio} onChange={e => set('municipio', e.target.value)} required /></label>
          <label className="field">{politico ? 'Sección electoral' : 'Sección'} (opcional)
            {secciones.length > 0 ? (
              <select value={f.seccion} onChange={e => seleccionarSeccion(e.target.value)}>
                <option value="">Sin asignar</option>
                {secciones.map(s => <option key={s.id} value={String(s.id)}>Sección {s.id} · {s.municipio}</option>)}
              </select>
            ) : (
              <input inputMode="numeric" placeholder="Ej. 101" value={f.seccion} onChange={e => set('seccion', e.target.value.replace(/\D/g, ''))} />
            )}
          </label>
          <label className="field">Tipo de evento<input value={f.tipo} placeholder={politico ? 'Mitin, foro, recorrido…' : 'Entrega de apoyos, jornada de salud, inauguración…'} onChange={e => set('tipo', e.target.value)} /></label>
          <label className="field full">Aforo previsto<input type="number" min={1} value={f.capacidad} onChange={e => set('capacidad', Number(e.target.value))} /></label>
        </div>
        {politico && <div className="field">Valor del evento
          <Seg<EventValue> label="Valor del evento" value={f.valor} onChange={v => set('valor', v)} options={[{ value: 'alto', label: 'Alto' }, { value: 'medio', label: 'Medio' }, { value: 'bajo', label: 'Bajo' }]} />
          <small style={{ fontWeight: 450 }}>{AYUDA_VALOR[f.valor]}</small>
        </div>}
        {error && <div className="msg bad" role="alert">{error}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary">{esEdicion ? 'Guardar cambios' : 'Guardar evento'}</button>
        </div>
      </form>
    </Modal>
  )
}
