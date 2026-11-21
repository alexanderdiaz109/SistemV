import { useEffect, useMemo, useState } from 'react'
import { CircleMarker, MapContainer, TileLayer, Tooltip, useMap } from 'react-leaflet'
import { api } from '../services/api'
import { useAsync } from '../services/useAsync'
import { useSesion } from '../services/session'
import { num } from '../services/format'
import { Panel, Seg } from '../components/ui'
import type { Partido, Seccion } from '../types'

// Teselas del mapa. Por defecto OpenStreetMap (sin llave, para desarrollo y uso ligero).
// Para producción define VITE_TILES_URL (y VITE_TILES_ATTRIBUTION) con un proveedor propio.
const TILES_URL = import.meta.env.VITE_TILES_URL ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const TILES_ATTR = import.meta.env.VITE_TILES_ATTRIBUTION ?? '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'

type Modo = 'asistencia' | 'historico' | 'cobertura'

function VuelaA({ s }: { s: Seccion | null }) {
  const map = useMap()
  useEffect(() => { if (s) map.flyTo([s.lat, s.lng], Math.max(map.getZoom(), 12), { duration: 0.8 }) }, [s, map])
  return null
}

export default function MapPage() {
  const { viz } = useSesion()
  const { data: secciones } = useAsync(() => api.listarSecciones(), [])
  const [modo, setModo] = useState<Modo>('asistencia')
  const [municipio, setMunicipio] = useState('todos')
  const [selId, setSelId] = useState<number | null>(null)

  const municipios = useMemo(() => [...new Set((secciones ?? []).map(s => s.municipio))].sort(), [secciones])
  const visibles = useMemo(() => (secciones ?? []).filter(s => municipio === 'todos' || s.municipio === municipio), [secciones, municipio])
  const maxAsist = Math.max(1, ...visibles.map(s => s.asistentes))
  const prioritarias = useMemo(() => visibles.filter(s => !s.visitada).sort((a, b) => a.margen - b.margen).slice(0, 6), [visibles])
  const sel = visibles.find(s => s.id === selId) ?? null

  if (!secciones) return <p className="muted">Cargando…</p>

  const estilo = (s: Seccion) => {
    if (modo === 'asistencia') {
      const t = s.asistentes / maxAsist
      return { color: viz.accent, fillColor: viz.accent, fillOpacity: 0.14 + t * 0.72, radius: 5 + Math.sqrt(t) * 15, weight: 1.5 }
    }
    if (modo === 'historico') {
      const c = viz.partido[s.historico]
      return { color: c, fillColor: c, fillOpacity: 0.3 + (s.margen / 30) * 0.55, radius: 9, weight: 1.5 }
    }
    return s.visitada
      ? { color: viz.accent, fillColor: viz.accent, fillOpacity: 0.8, radius: 7, weight: 1.5 }
      : { color: viz.ink2, fillColor: viz.ink2, fillOpacity: 0.06, radius: 7, weight: 2 }
  }


  return (
    <>
      <div className="page-head">
        <div>
          <h1>Mapa de secciones</h1>
          <p>Cada círculo es una sección electoral. Los datos van agregados por sección, no por domicilio de personas.</p>
        </div>
      </div>

      <div className="map-layout">
        <div className="map-wrap">
          <MapContainer center={[20.97, -89.62]} zoom={9} scrollWheelZoom>
            <TileLayer key={viz.modo} attribution={TILES_ATTR} url={TILES_URL} maxZoom={19} className={viz.modo === 'oscuro' ? 'tiles-oscuro' : 'tiles-claro'} />
            <VuelaA s={sel} />
            {visibles.map(s => {
              const st = estilo(s)
              return (
                <CircleMarker key={`${s.id}-${modo}-${viz.modo}-${s.id === selId}`} center={[s.lat, s.lng]} radius={st.radius}
                  pathOptions={{ color: s.id === selId ? viz.ink : st.color, fillColor: st.fillColor, fillOpacity: st.fillOpacity, weight: s.id === selId ? 3 : st.weight }}
                  eventHandlers={{ click: () => setSelId(s.id) }}>
                  <Tooltip direction="top" offset={[0, -6]}>Sección {s.id} · {s.municipio}</Tooltip>
                </CircleMarker>
              )
            })}
          </MapContainer>
        </div>

        <div className="stack">
          <Panel title="Capa">
            <div style={{ display: 'grid', gap: 14 }}>
              <Seg<Modo> label="Capa del mapa" value={modo} onChange={setModo} options={[{ value: 'asistencia', label: 'Asistencia' }, { value: 'historico', label: 'Histórico' }, { value: 'cobertura', label: 'Cobertura' }]} />
              <label className="field">Municipio
                <select value={municipio} onChange={e => { setMunicipio(e.target.value); setSelId(null) }}>
                  <option value="todos">Todos</option>{municipios.map(m => <option key={m}>{m}</option>)}
                </select>
              </label>
              {modo === 'asistencia' && (
                <div>
                  <div className="scale"><span>Pocos</span><span className="ramp" style={{ background: `linear-gradient(90deg, ${viz.accent}24, ${viz.accent}e0)` }} /><span>Muchos</span></div>
                  <small>Asistentes registrados por sección (máximo {num(maxAsist)}).</small>
                </div>
              )}
              {modo === 'historico' && (
                <div>
                  <div className="legend">{(['A', 'B', 'C'] as Partido[]).map(p => <span key={p}><i style={{ background: viz.partido[p] }} />Partido {p}</span>)}</div>
                  <small>Ganador de la elección anterior. Más intenso, mayor margen.</small>
                </div>
              )}
              {modo === 'cobertura' && (
                <div>
                  <div className="legend"><span><i style={{ background: viz.accent }} />Visitada</span><span><i style={{ boxShadow: `inset 0 0 0 2px ${viz.ink2}`, background: 'transparent' }} />Pendiente</span></div>
                  <small>Secciones donde el candidato ya estuvo.</small>
                </div>
              )}
            </div>
          </Panel>

          {sel && (
            <Panel title={`Sección ${sel.id}`} sub={sel.municipio}>
              <div className="form-grid" style={{ gap: 10 }}>
                <div><small>Asistentes</small><div className="display num" style={{ fontSize: '1.6rem', fontWeight: 650 }}>{num(sel.asistentes)}</div></div>
                <div><small>Resultado anterior</small><div style={{ fontWeight: 600 }}><span style={{ color: 'var(--muted)' }}>●</span> Partido {sel.historico}, +{sel.margen} pts</div></div>
              </div>
              <p className="sub" style={{ marginTop: 10 }}>{sel.visitada ? 'El candidato ya visitó esta sección.' : 'Todavía sin visita del candidato.'}</p>
            </Panel>
          )}

          <Panel title="Secciones a visitar primero" sub="Sin visita y con resultado anterior cerrado.">
            {prioritarias.length === 0 ? <p className="sub">Ya se visitaron todas las secciones de esta selección.</p> : prioritarias.map(s => (
              <button key={s.id} className={`sec-item ${s.id === selId ? 'on' : ''}`} onClick={() => setSelId(s.id)}>
                <strong>Sección {s.id}</strong><span className="num sub">+{s.margen} pts</span>
                <small>{s.municipio}</small><small>Partido {s.historico}</small>
              </button>
            ))}
          </Panel>
        </div>
      </div>
    </>
  )
}
