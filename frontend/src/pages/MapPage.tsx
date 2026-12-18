import { useEffect, useMemo, useState, type ComponentProps } from 'react'
import L from 'leaflet'
import { CircleMarker, GeoJSON, MapContainer, TileLayer, Tooltip, useMap } from 'react-leaflet'
import { CheckCircle2, LocateFixed } from 'lucide-react'
import { api } from '../services/api'
import { useAsync } from '../services/useAsync'
import { useSesion } from '../services/session'
import { conteoPrivado } from '../services/format'
import { Panel, Seg } from '../components/ui'
import { vocabulario } from '../services/vocabulario'
import type { MapaFeature, Partido, Seccion } from '../types'

const TILES_URL = import.meta.env.VITE_TILES_URL ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const TILES_ATTR = import.meta.env.VITE_TILES_ATTRIBUTION ?? '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'

type Modo = 'asistencia' | 'historico' | 'cobertura'
type GeoJsonData = ComponentProps<typeof GeoJSON>['data']

function VuelaA({ s }: { s: Seccion | null }) {
  const map = useMap()
  useEffect(() => { if (s) map.flyTo([s.lat, s.lng], Math.max(map.getZoom(), 12), { duration: 0.8 }) }, [s, map])
  return null
}

function AjustaVista({
  poligonos,
  puntos,
  claveVista,
  activo,
}: {
  poligonos: MapaFeature[]
  puntos: Seccion[]
  claveVista: string
  activo: boolean
}) {
  const map = useMap()
  useEffect(() => {
    if (!activo) return
    const bounds = L.latLngBounds([])
    if (poligonos.length > 0) {
      try {
        const layer = L.geoJSON({ type: 'FeatureCollection', features: poligonos } as unknown as GeoJsonData)
        bounds.extend(layer.getBounds())
      } catch {
        /* fallback a puntos */
      }
    }
    for (const p of puntos) bounds.extend([p.lat, p.lng])
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14, animate: true })
    }
  }, [map, claveVista, activo, poligonos.length, puntos.length])
  return null
}

export default function MapPage() {
  const { viz, can, workspace } = useSesion()
  const voc = vocabulario(workspace)
  const politico = voc.politico
  const { data: secciones, recargar: recargarSecciones } = useAsync(() => api.listarSecciones(), [])
  const [modo, setModo] = useState<Modo>('asistencia')
  const capaApi = modo === 'asistencia' ? 'asistentes' : modo === 'historico' ? 'margen' : 'cobertura'
  const { data: geojson, recargar: recargarGeojson } = useAsync(() => api.obtenerMapaGeojson(capaApi), [capaApi])
  const [municipio, setMunicipio] = useState('todos')
  const [selId, setSelId] = useState<number | null>(null)
  const [encuadreSeq, setEncuadreSeq] = useState(0)
  const [marcandoVisita, setMarcandoVisita] = useState(false)

  const marcarVisita = async (numero: number) => {
    setMarcandoVisita(true)
    try {
      await api.marcarVisitaSeccion(numero, 'recorrido')
      recargarSecciones()
      recargarGeojson()
    } finally {
      setMarcandoVisita(false)
    }
  }

  const municipios = useMemo(() => [...new Set((secciones ?? []).map(s => s.municipio))].sort(), [secciones])
  const visibles = useMemo(() => (secciones ?? []).filter(s => municipio === 'todos' || s.municipio === municipio), [secciones, municipio])
  const maxAsist = Math.max(1, ...visibles.map(s => s.asistentes))
  // Campaña: sin visita y con resultado cerrado. Gobierno: sin visita y con menos personas atendidas.
  const prioritarias = useMemo(() => visibles.filter(s => !s.visitada)
    .sort((a, b) => politico ? a.margen - b.margen : a.asistentes - b.asistentes || a.id - b.id).slice(0, 6), [visibles, politico])
  const sel = visibles.find(s => s.id === selId) ?? null

  const featuresPoligono = useMemo(
    () => (geojson?.features ?? []).filter(
      f => (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon')
        && (municipio === 'todos' || f.properties.municipio === municipio),
    ),
    [geojson, municipio],
  )
  const numerosConPoligono = useMemo(() => new Set(featuresPoligono.map(f => f.properties.numero)), [featuresPoligono])
  const puntosFallback = useMemo(() => visibles.filter(s => !numerosConPoligono.has(s.id)), [visibles, numerosConPoligono])

  if (!secciones) return <p className="muted">Cargando…</p>

  const estilo = (s: { asistentes: number; historico: Partido | null; margen: number | null; visitada: boolean }) => {
    const partido = s.historico ?? 'A'
    const margen = s.margen ?? 0
    if (modo === 'asistencia') {
      const efectivo = s.asistentes > 0 && s.asistentes < 5 ? 5 : s.asistentes
      const t = efectivo / Math.max(5, maxAsist)
      return { color: viz.accent, fillColor: viz.accent, fillOpacity: s.asistentes === 0 ? 0.06 : 0.16 + t * 0.68, radius: 5 + Math.sqrt(t) * 15, weight: 1.5 }
    }
    if (modo === 'historico') {
      const c = viz.partido[partido]
      return { color: c, fillColor: c, fillOpacity: 0.3 + Math.min(1, margen / 30) * 0.55, radius: 9, weight: 1.5 }
    }
    return s.visitada
      ? { color: viz.accent, fillColor: viz.accent, fillOpacity: 0.72, radius: 7, weight: 1.5 }
      : { color: viz.ink2, fillColor: viz.ink2, fillOpacity: 0.08, radius: 7, weight: 2 }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Mapa de secciones</h1>
          <p>{politico ? 'Cada polígono es una sección electoral.' : 'Cada polígono es una sección.'} Los datos van agregados por sección y se ocultan conteos exactos menores a 5.</p>
        </div>
      </div>

      <div className="map-layout">
        <div className="map-wrap">
          <MapContainer center={[20.97, -89.62]} zoom={9} scrollWheelZoom>
            <TileLayer key={viz.modo} attribution={TILES_ATTR} url={TILES_URL} maxZoom={19} className={viz.modo === 'oscuro' ? 'tiles-oscuro' : 'tiles-claro'} />
            <AjustaVista
              poligonos={featuresPoligono}
              puntos={visibles}
              claveVista={`${municipio}-${encuadreSeq}-${featuresPoligono.length}-${visibles.length}`}
              activo={selId === null}
            />
            <VuelaA s={sel} />

            {featuresPoligono.length > 0 && (
              <GeoJSON
                key={`${modo}-${viz.modo}-${municipio}-${selId}-${featuresPoligono.length}`}
                data={{ type: 'FeatureCollection', features: featuresPoligono } as unknown as GeoJsonData}
                style={feature => {
                  const f = feature as unknown as MapaFeature | undefined
                  if (!f) return {}
                  const st = estilo(f.properties)
                  const esSel = f.properties.numero === selId
                  return {
                    color: esSel ? viz.ink : st.color,
                    fillColor: st.fillColor,
                    fillOpacity: st.fillOpacity,
                    weight: esSel ? 3 : st.weight,
                  }
                }}
                onEachFeature={(feature, layer) => {
                  const f = feature as unknown as MapaFeature
                  const p = f.properties
                  layer.bindTooltip(`Sección ${p.numero} · ${p.municipio} (${conteoPrivado(p.asistentes)} ${voc.abrevAsist})`, { sticky: true })
                  layer.on('click', () => setSelId(p.numero))
                }}
              />
            )}

            {puntosFallback.map(s => {
              const st = estilo(s)
              return (
                <CircleMarker key={`${s.id}-${modo}-${viz.modo}-${s.id === selId}`} center={[s.lat, s.lng]} radius={st.radius}
                  pathOptions={{ color: s.id === selId ? viz.ink : st.color, fillColor: st.fillColor, fillOpacity: st.fillOpacity, weight: s.id === selId ? 3 : st.weight }}
                  eventHandlers={{ click: () => setSelId(s.id) }}>
                  <Tooltip direction="top" offset={[0, -6]}>Sección {s.id} · {s.municipio} ({conteoPrivado(s.asistentes)} {voc.abrevAsist})</Tooltip>
                </CircleMarker>
              )
            })}
          </MapContainer>
        </div>

        <div className="stack">
          <Panel
            title="Capa"
            action={(
              <button
                type="button"
                className="btn sm ghost"
                onClick={() => { setSelId(null); setEncuadreSeq(n => n + 1) }}
                title="Centrar y ajustar zoom a las secciones visibles"
              >
                <LocateFixed size={15} />Centrar
              </button>
            )}
          >
            <div style={{ display: 'grid', gap: 14 }}>
              <Seg<Modo> label="Capa del mapa" value={modo} onChange={setModo} options={politico
                ? [{ value: 'asistencia', label: 'Asistencia' }, { value: 'historico', label: 'Histórico' }, { value: 'cobertura', label: 'Cobertura' }]
                : [{ value: 'asistencia', label: 'Beneficiarios' }, { value: 'cobertura', label: 'Cobertura' }]} />
              <label className="field">Municipio
                <select value={municipio} onChange={e => { setMunicipio(e.target.value); setSelId(null) }}>
                  <option value="todos">Todos</option>{municipios.map(m => <option key={m}>{m}</option>)}
                </select>
              </label>
              {modo === 'asistencia' && (
                <div>
                  <div className="scale"><span>Pocos</span><span className="ramp" style={{ background: `linear-gradient(90deg, ${viz.accent}24, ${viz.accent}e0)` }} /><span>Muchos</span></div>
                  <small>{voc.Asistentes} registrados por sección (máximo {conteoPrivado(maxAsist)}).</small>
                </div>
              )}
              {politico && modo === 'historico' && (
                <div>
                  <div className="legend">{(['A', 'B', 'C'] as Partido[]).map(p => <span key={p}><i style={{ background: viz.partido[p] }} />Partido {p}</span>)}</div>
                  <small>Ganador de la elección anterior. Más intenso, mayor margen.</small>
                </div>
              )}
              {modo === 'cobertura' && (
                <div>
                  <div className="legend"><span><i style={{ background: viz.accent }} />Visitada</span><span><i style={{ boxShadow: `inset 0 0 0 2px ${viz.ink2}`, background: 'transparent' }} />Pendiente</span></div>
                  <small>{politico ? 'Secciones donde el candidato ya estuvo.' : 'Secciones que ya recibieron una visita o programa.'}</small>
                </div>
              )}
            </div>
          </Panel>

          {sel && (
            <Panel title={`Sección ${sel.id}`} sub={sel.municipio}>
              <div className="form-grid" style={{ gap: 10 }}>
                <div><small>{voc.Asistentes}</small><div className="display num" style={{ fontSize: '1.6rem', fontWeight: 650 }}>{conteoPrivado(sel.asistentes)}</div></div>
                {politico && <div><small>Resultado anterior</small><div style={{ fontWeight: 600 }}><span style={{ color: 'var(--muted)' }}>●</span> Partido {sel.historico}, +{sel.margen} pts</div></div>}
              </div>
              <p className="sub" style={{ marginTop: 10 }}>{politico
                ? (sel.visitada ? 'El candidato ya visitó esta sección.' : 'Todavía sin visita del candidato.')
                : (sel.visitada ? 'Esta sección ya recibió una visita o programa.' : 'Todavía sin visita ni programa.')}</p>
              {!sel.visitada && can('eventos:crear') && (
                <button
                  type="button"
                  className="btn sm primary"
                  style={{ marginTop: 10 }}
                  disabled={marcandoVisita}
                  onClick={() => void marcarVisita(sel.id)}
                >
                  <CheckCircle2 size={15} />{marcandoVisita ? 'Guardando…' : 'Marcar como visitada (recorrido)'}
                </button>
              )}
            </Panel>
          )}

          <Panel title="Secciones a visitar primero" sub={politico ? 'Sin visita y con resultado anterior cerrado.' : 'Sin visita y con menos personas atendidas.'}>
            {prioritarias.length === 0 ? <p className="sub">Ya se visitaron todas las secciones de esta selección.</p> : prioritarias.map(s => (
              <button key={s.id} className={`sec-item ${s.id === selId ? 'on' : ''}`} onClick={() => setSelId(s.id)}>
                <strong>Sección {s.id}</strong><span className="num sub">{politico ? `+${s.margen} pts` : `${conteoPrivado(s.asistentes)} ${voc.abrevAsist}`}</span>
                <small>{s.municipio}</small>{politico && <small>Partido {s.historico}</small>}
              </button>
            ))}
          </Panel>
        </div>
      </div>
    </>
  )
}
