import { useMemo, useState } from 'react'
import { Search, Trash2 } from 'lucide-react'
import { api } from '../services/api'
import { useAsync } from '../services/useAsync'
import { useSesion } from '../services/session'
import { fechaCorta } from '../services/format'
import { vocabulario } from '../services/vocabulario'
import { Avatar, Drawer, EtiquetaChip, Meter, NOMBRE_ETIQUETA, Panel, ValorMark, Vacio } from '../components/ui'
import SegBar from '../components/charts/SegBar'
import type { Etiqueta, Partido, Persona } from '../types'

const ORDEN: Etiqueta[] = ['propio', 'afin', 'indeciso', 'contrario', 'sin_etiqueta']

export default function People() {
  const { can, viz, workspace } = useSesion()
  const politico = vocabulario(workspace).politico
  const { data: personas, recargar } = useAsync(() => api.listarPersonas(), [])
  const [q, setQ] = useState('')
  const [fe, setFe] = useState<Etiqueta | 'todas'>('todas')
  const [sel, setSel] = useState<Persona | null>(null)

  const filas = useMemo(() => (personas ?? [])
    .filter(p => (fe === 'todas' || p.etiqueta === fe) && (p.nombre.toLowerCase().includes(q.toLowerCase()) || String(p.seccion).includes(q)))
    .map(p => ({ p, score: p.afinidad ?? 0 }))
    .sort((a, b) => politico ? b.score - a.score : a.p.nombre.localeCompare(b.p.nombre, 'es')), [personas, q, fe, politico])

  if (!personas) return <p className="muted">Cargando…</p>
  const partes = ORDEN.map(e => ({ id: e, nombre: NOMBRE_ETIQUETA[e], valor: personas.filter(p => p.etiqueta === e).length, color: viz.etiqueta[e] }))

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Personas</h1>
          <p>{politico
            ? 'La afinidad se calcula con reglas: pesa más asistir a un evento de valor alto que a uno donde se entregan apoyos.'
            : `${personas.length} personas atendidas en los eventos y programas. Aquí no se registra ninguna preferencia política.`}</p>
        </div>
      </div>

      {politico && (
        <Panel title="Cómo están etiquetadas" sub={`${personas.length} personas registradas.`}>
          <SegBar partes={partes} unidad="personas" />
        </Panel>
      )}

      <div className="panel" style={{ marginTop: politico ? 16 : 0 }}>
        <div className="filters">
          <label className="field" style={{ minWidth: 240 }}>Buscar
            <span className="search"><Search size={16} /><input placeholder="Nombre o sección" value={q} onChange={e => setQ(e.target.value)} /></span>
          </label>
          {politico && (
            <label className="field">Etiqueta
              <select value={fe} onChange={e => setFe(e.target.value as Etiqueta | 'todas')}>
                <option value="todas">Todas</option>{ORDEN.map(k => <option key={k} value={k}>{NOMBRE_ETIQUETA[k]}</option>)}
              </select>
            </label>
          )}
        </div>
        {filas.length === 0 ? <Vacio titulo="Sin resultados">{politico ? 'Prueba con otro nombre o quita el filtro de etiqueta.' : 'Prueba con otro nombre o sección.'}</Vacio> : (
          <div className="table-wrap"><table className="tbl">
            <thead><tr><th>Persona</th><th className="col-wide">Municipio</th><th>Sección</th><th className="col-wide">Credencial</th>{politico && <th>Etiqueta</th>}<th>Eventos</th>{politico && <th style={{ width: 190 }}>Afinidad</th>}</tr></thead>
            <tbody>
              {filas.slice(0, 40).map(({ p, score }) => (
                <tr key={p.id} className="click" tabIndex={0} onClick={() => setSel(p)} onKeyDown={e => e.key === 'Enter' && setSel(p)}>
                  <td><div className="who"><Avatar nombre={p.nombre} /><div><strong style={{ fontWeight: 600 }}>{p.nombre}</strong><br className="hide-wide" /><small className="hide-wide">{p.municipio}</small></div></div></td>
                  <td className="col-wide">{p.municipio}</td>
                  <td className="num">{p.seccion}</td>
                  <td className="col-wide num"><small>{p.claveUlt4 ? `••••${p.claveUlt4}` : '—'}</small></td>
                  {politico && <td><EtiquetaChip e={p.etiqueta} partido={p.partidoAfin} /></td>}
                  <td className="num">{p.eventosAsistidos ?? p.asistencias.length}</td>
                  {politico && <td><div style={{ display: 'grid', gridTemplateColumns: '1fr 34px', gap: 10, alignItems: 'center' }}><Meter pct={score} label={`Afinidad de ${p.nombre}`} /><span className="num" style={{ fontWeight: 650 }}>{score}</span></div></td>}
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        {filas.length > 40 && <p className="sub" style={{ marginTop: 10 }}>Mostrando 40 de {filas.length}. Afina la búsqueda para ver el resto.</p>}
      </div>
      {sel && (
        <Detalle
          p={sel}
          politico={politico}
          puedeEtiquetar={politico && can('etiquetar')}
          puedeCancelar={can('usuarios')}
          onClose={() => setSel(null)}
          onGuardado={() => { setSel(null); recargar() }}
        />
      )}
    </>
  )
}

function Detalle({
  p,
  politico,
  puedeEtiquetar,
  puedeCancelar,
  onClose,
  onGuardado,
}: {
  p: Persona
  politico: boolean
  puedeEtiquetar: boolean
  puedeCancelar: boolean
  onClose: () => void
  onGuardado: () => void
}) {
  const { data: detalle } = useAsync(() => api.obtenerPersona(p.id), [p.id])
  const [et, setEt] = useState<Etiqueta>(p.etiqueta)
  const [partido, setPartido] = useState<Partido | ''>(p.partidoAfin ?? '')
  const [baseLegal, setBaseLegal] = useState('Consentimiento expreso recabado en evento')
  const [error, setError] = useState('')
  const [confirmArco, setConfirmArco] = useState(false)
  const [motivoArco, setMotivoArco] = useState('')
  const eventos = detalle?.eventosDetalle ?? []
  const score = detalle?.afinidad ?? p.afinidad ?? 0

  const guardar = async () => {
    setError('')
    try {
      await api.etiquetarPersona(p.id, { etiqueta: et, partidoAfin: partido || undefined, baseLegal })
      onGuardado()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const ejecutarCancelacion = async () => {
    setError('')
    if (motivoArco.trim().length < 3) {
      setError('Escribe el motivo de la cancelación ARCO (mínimo 3 caracteres).')
      return
    }
    try {
      await api.cancelarPersona(p.id, motivoArco.trim())
      onGuardado()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <Drawer title={p.nombre} onClose={onClose}>
      <p className="sub">{p.municipio} · sección {p.seccion}{p.claveUlt4 ? ` · ••••${p.claveUlt4}` : ''}</p>
      {politico && (
        <>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, margin: '18px 0 6px' }}>
            <span className="display num" style={{ fontSize: '3.2rem', fontWeight: 700, lineHeight: 1 }}>{score}</span>
            <span className="sub">de 100 en afinidad, según {eventos.length === 1 ? '1 evento' : `${eventos.length} eventos`}</span>
          </div>
          <Meter pct={score} label="Afinidad" />
        </>
      )}

      <h3 style={{ margin: '26px 0 6px' }}>{politico ? 'Eventos a los que asistió' : 'Eventos y apoyos recibidos'}</h3>
      {!detalle ? <p className="muted">Cargando historial…</p> : eventos.length === 0 ? <Vacio titulo={politico ? 'Aún no ha asistido a ningún evento' : 'Aún no tiene registros'} /> : eventos.map(e => (
        <div key={e.id} className="reg" style={{ justifyContent: 'space-between' }}>
          <div><strong style={{ fontWeight: 600 }}>{e.nombre}</strong><br /><small>{fechaCorta(e.fecha)}</small></div>
          {politico && <ValorMark valor={e.valor} corto />}
        </div>
      ))}

      {!politico && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18 }}>
          <button className="btn" onClick={onClose}>Cerrar</button>
        </div>
      )}

      {politico && <>
      <h3 style={{ margin: '26px 0 10px' }}>Etiqueta manual</h3>
      <div className="form-grid">
        <label className="field">Etiqueta
          <select disabled={!puedeEtiquetar} value={et} onChange={e => setEt(e.target.value as Etiqueta)}>{ORDEN.map(k => <option key={k} value={k}>{NOMBRE_ETIQUETA[k]}</option>)}</select>
        </label>
        <label className="field">Partido
          <select disabled={!puedeEtiquetar} value={partido} onChange={e => setPartido(e.target.value as Partido | '')}>
            <option value="">Ninguno</option><option value="A">Partido A</option><option value="B">Partido B</option><option value="C">Partido C</option>
          </select>
        </label>
        <label className="field full">Base legal
          <input disabled={!puedeEtiquetar} value={baseLegal} onChange={e => setBaseLegal(e.target.value)} />
        </label>
      </div>
      <div className="msg warn" style={{ margin: '14px 0' }}>La preferencia política es un dato sensible: regístrala solo con base legal y consentimiento.</div>
      {error && <div className="msg bad" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn" onClick={onClose}>Cerrar</button>
        {puedeEtiquetar && <button className="btn primary" onClick={guardar}>Guardar etiqueta</button>}
      </div>
      </>}
      {!politico && error && <div className="msg bad" role="alert" style={{ marginTop: 12 }}>{error}</div>}

      {puedeCancelar && (
        <div style={{ marginTop: 28, paddingTop: 18, borderTop: '1px solid var(--line)' }}>
          <h3 style={{ marginBottom: 6 }}>Derechos ARCO (cancelación)</h3>
          <p className="sub" style={{ marginBottom: 10 }}>
            Anonimiza permanentemente los datos personales y revoca consentimientos manteniendo los conteos agregados.
          </p>
          {!confirmArco ? (
            <button type="button" className="btn sm" style={{ color: 'var(--down)', borderColor: 'var(--down)' }} onClick={() => setConfirmArco(true)}>
              <Trash2 size={15} />Cancelar datos personales
            </button>
          ) : (
            <div style={{ display: 'grid', gap: 10 }}>
              <label className="field">Motivo de cancelación
                <input
                  value={motivoArco}
                  onChange={e => setMotivoArco(e.target.value)}
                  placeholder="Ej. Solicitud expresa del titular"
                />
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn sm" onClick={() => { setConfirmArco(false); setMotivoArco('') }}>Descartar</button>
                <button type="button" className="btn sm" style={{ background: 'var(--down)', borderColor: 'var(--down)', color: '#fff' }} onClick={() => void ejecutarCancelacion()}>
                  Confirmar anonimización
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </Drawer>
  )
}
