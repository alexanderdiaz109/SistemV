import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Check, Info, ScanLine } from 'lucide-react'
import { api } from '../services/api'
import { useAsync } from '../services/useAsync'
import { useSesion } from '../services/session'
import { estadoEvento, hoyISO, NOMBRE_VALOR } from '../services/scoring'
import { conteoPrivado, fechaCorta, fechaLarga, num, pct, pl } from '../services/format'
import { Meter, ValorMark, Vacio } from '../components/ui'
import ChartPanel from '../components/charts/ChartPanel'
import AreaLine from '../components/charts/AreaLine'
import MeterList from '../components/charts/MeterList'
import SegBar from '../components/charts/SegBar'
import Scatter from '../components/charts/Scatter'
import Spark from '../components/charts/Spark'
import { vocabulario } from '../services/vocabulario'
import type { EventValue } from '../types'

const suma = (a: number[]) => a.reduce((x, y) => x + y, 0)

function Delta({ actual, previo, ctx }: { actual: number; previo: number; ctx: string }) {
  if (!previo) return null
  const d = ((actual - previo) / previo) * 100
  const sube = d >= 0
  const Icon = sube ? ArrowUpRight : ArrowDownRight
  return <span className={`delta ${sube ? 'up' : 'down'}`}><Icon size={15} />{sube ? '+' : ''}{Math.round(d)}% {ctx}</span>
}

export default function Dashboard() {
  const { workspace, viz } = useSesion()
  const { data: eventos } = useAsync(() => api.listarEventos(workspace), [workspace])
  const { data: conteo } = useAsync(() => api.contarAsistentes(workspace), [workspace])
  const { data: secciones } = useAsync(() => api.listarSecciones(), [])
  const { data: alertas, recargar: recargarAlertas } = useAsync(() => api.listarAlertas(workspace), [workspace])
  const { data: serie } = useAsync(() => api.serieDiaria(workspace), [workspace])
  const { data: config } = useAsync(() => api.obtenerConfiguracion(), [workspace])

  if (!eventos || !secciones || !conteo || !serie || !alertas) return <p className="muted">Cargando…</p>

  const activos = eventos.filter(e => !e.canceladoEn)
  const hoyEv = activos.filter(e => estadoEvento(e) === 'hoy').sort((a, b) => a.hora.localeCompare(b.hora))
  const asistentesHoy = suma(hoyEv.map(e => conteo[e.id] ?? 0))
  const dias = serie.map(s => s.total)
  const sem = suma(dias.slice(-7)), semPrev = suma(dias.slice(-14, -7))

  const visitadas = secciones.filter(s => s.visitada).length
  const cobertura = secciones.length ? (visitadas / secciones.length) * 100 : 0
  const hoy = hoyISO()
  const en7 = new Date(); en7.setDate(en7.getDate() + 7)
  const proximos = activos.filter(e => e.fecha > hoy && e.fecha <= hoyISO(en7)).sort((a, b) => a.fecha.localeCompare(b.fecha))

  const porValor = (['alto', 'medio', 'bajo'] as EventValue[]).map(v => ({
    id: v, nombre: `Valor ${NOMBRE_VALOR[v].toLowerCase()}`, color: viz.valor[v],
    valor: suma(activos.filter(e => e.valor === v).map(e => conteo[e.id] ?? 0)),
  }))
  const totalReg = suma(porValor.map(p => p.valor))
  const shareAlto = totalReg ? Math.round((porValor[0].valor / totalReg) * 100) : 0

  const munis = [...new Set(secciones.map(s => s.municipio))].map(m => {
    const l = secciones.filter(s => s.municipio === m)
    const v = l.filter(s => s.visitada).length
    return { id: m, nombre: m, valor: v, total: l.length, detalle: `${v} de ${l.length} secciones visitadas · ${l.length - v} pendientes` }
  }).sort((a, b) => a.valor / a.total - b.valor / b.total)
  const peor = munis[0]

  const ZONA = { x: config?.zonaMargenPts ?? 10, y: config?.zonaAsistentes ?? 30 }
  const enZona = secciones.filter(s => s.margen < ZONA.x && s.asistentes < ZONA.y)
  const alertasPendientes = alertas.filter(a => !a.atendidaEn)

  // Gobierno: en lugar de valor del evento y resultados electorales, cobertura de la atención.
  const voc = vocabulario(workspace)
  const politico = voc.politico
  const porEvento = activos
    .map(e => ({ id: e.id, nombre: e.nombre, valor: conteo[e.id] ?? 0, total: Math.max(1, e.capacidad), detalle: `${num(conteo[e.id] ?? 0)} de ${num(e.capacidad)} lugares · ${fechaCorta(e.fecha)}` }))
    .sort((a, b) => b.valor - a.valor).slice(0, 6)
  const menosAtendidas = [...secciones].sort((a, b) => a.asistentes - b.asistentes || a.id - b.id).slice(0, 8)

  const atender = async (id: string) => {
    await api.atenderAlerta(id)
    recargarAlertas()
  }

  const puntosSerie = serie.map(s => ({ etiqueta: fechaCorta(s.fecha), largo: fechaLarga(s.fecha), y: s.total }))

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Resumen</h1>
          <p>{workspace === 'campana' ? 'Cómo va la campaña hoy y dónde conviene poner el esfuerzo.' : 'Cómo van los apoyos y programas hoy.'}</p>
        </div>
      </div>

      <section className="hero" aria-label="Hoy en campo">
        <div className="stitch" aria-hidden="true" />
        <div className="hero-body">
          <div className="hero-main">
            <div className="hero-fig">
              <span className="display">{num(asistentesHoy)}</span>
              <span className="lab">{voc.asistentes} registrados hoy, {`en ${pl(hoyEv.length, 'evento')}`}</span>
            </div>
            <div className="agenda-mini">
              {hoyEv.length === 0 && <Vacio titulo="Hoy no hay eventos">Programa uno desde la sección Eventos; la captura se abre el día que ocurre.</Vacio>}
              {hoyEv.map(e => {
                const n = conteo[e.id] ?? 0
                return (
                  <div className="row" key={e.id}>
                    <span className="hora">{e.hora}</span>
                    <div className="quien">
                      <strong>{e.nombre}</strong>
                      <div className="cap"><Meter pct={(n / e.capacidad) * 100} label={`Aforo de ${e.nombre}`} /><small className="num">{num(n)} de {num(e.capacidad)}</small></div>
                    </div>
                    <Link className="btn primary sm" to={`/eventos/${e.id}/captura`}><ScanLine size={15} />Abrir captura</Link>
                  </div>
                )
              })}
            </div>
          </div>
          <aside className="hero-side">
            <h3 style={{ marginBottom: 10 }}>Para atender</h3>
            {alertasPendientes.length === 0 ? <p className="sub">Sin alertas pendientes por ahora.</p> : alertasPendientes.map(a => (
              <div className={`alert-item ${a.nivel}`} key={a.id} style={{ gridTemplateColumns: '22px 1fr auto', alignItems: 'start' }}>
                {a.nivel === 'atencion' ? <AlertTriangle size={18} /> : <Info size={18} />}
                <span>{a.mensaje}</span>
                <button type="button" className="btn sm ghost" onClick={() => void atender(a.id)} title="Marcar alerta como atendida" aria-label="Atender alerta">
                  <Check size={15} />
                </button>
              </div>
            ))}
          </aside>
        </div>
      </section>

      <section className="ribbon" aria-label="Indicadores">
        <div className="stat">
          <span className="lab">Registros en 7 días</span>
          <span className="val num">{num(sem)}</span>
          <div className="foot"><Delta actual={sem} previo={semPrev} ctx="vs. semana anterior" /><Spark valores={dias} theme={viz} /></div>
        </div>
        <div className="stat">
          <span className="lab">Secciones visitadas</span>
          <span className="val num">{pct(cobertura)}</span>
          <div className="foot col"><Meter pct={cobertura} label="Cobertura de secciones" /><small>{visitadas} de {secciones.length} secciones</small></div>
        </div>
        <div className="stat">
          <span className="lab">Eventos en los próximos 7 días</span>
          <span className="val num">{proximos.length}</span>
          <div className="foot"><small>{proximos[0] ? `Sigue: ${proximos[0].nombre}, ${fechaCorta(proximos[0].fecha)}` : 'Nada programado esta semana'}</small></div>
        </div>
      </section>

      <div className="grid cols-8-4" style={{ marginTop: 16 }}>
        <ChartPanel
          title="Registros por día"
          sub="Últimos 14 días. El punto final es hoy y sigue sumando mientras se captura."
          tabla={{ cols: ['Día', 'Registros'], filas: serie.map(s => [fechaCorta(s.fecha), num(s.total)]) }}
        >
          <AreaLine data={puntosSerie} theme={viz} unidad="registros" ariaLabel="Registros por día de los últimos 14 días" />
        </ChartPanel>
        {politico ? <ChartPanel
          title="Registros según el valor del evento"
          sub={workspace === 'campana' ? `Solo el ${shareAlto}% viene de eventos de valor alto, los que mejor anticipan el voto.` : 'Cómo se reparten los registros entre los tipos de evento.'}
          tabla={{ cols: ['Valor del evento', 'Registros'], filas: porValor.map(p => [p.nombre, num(p.valor)]) }}
        >
          <SegBar partes={porValor} unidad="registros" />
          <div className="vlist">
            {(['alto', 'medio', 'bajo'] as EventValue[]).map((v, i) => (
              <div className="vl-row" key={v}>
                <ValorMark valor={v} />
                <span className="sub num">{pl(activos.filter(e => e.valor === v).length, 'evento')}</span>
                <b className="num">{num(porValor[i].valor)}</b>
              </div>
            ))}
          </div>
        </ChartPanel> : (
          <ChartPanel
            title="Eventos con más beneficiarios"
            sub={porEvento.length ? `${porEvento[0].nombre} lleva más personas atendidas.` : 'Aún no hay eventos.'}
            tabla={{ cols: ['Evento', 'Beneficiarios', 'Lugares'], filas: porEvento.map(p => [p.nombre, num(p.valor), num(p.total)]) }}
          >
            {porEvento.length ? <MeterList filas={porEvento} unidad="beneficiarios" /> : <Vacio titulo="Sin eventos todavía" />}
          </ChartPanel>
        )}
      </div>

      <div className="grid cols-2" style={{ marginTop: 16 }}>
        <ChartPanel
          title="Cobertura por municipio"
          sub={peor ? `Donde más falta: ${peor.nombre}, con ${pct((peor.valor / peor.total) * 100)} de sus secciones visitadas.` : undefined}
          tabla={{ cols: ['Municipio', 'Visitadas', 'Total'], filas: munis.map(m => [m.nombre, m.valor, m.total]) }}
        >
          <MeterList filas={munis} unidad="secciones visitadas" />
        </ChartPanel>
        {politico ? <ChartPanel
          title="Dónde reforzar"
          sub={`${enZona.length} secciones tuvieron resultados cerrados y menos de ${ZONA.y} asistentes registrados.`}
          tabla={{ cols: ['Sección', 'Municipio', 'Margen (pts)', 'Asistentes'], filas: enZona.sort((a, b) => a.margen - b.margen).map(s => [s.id, s.municipio, s.margen, conteoPrivado(s.asistentes)]) }}
        >
          <Scatter
            theme={viz} xTitulo="Margen del resultado anterior (puntos)" yTitulo="Asistentes registrados"
            zona={{ ...ZONA, etiqueta: 'Reforzar' }}
            puntos={secciones.map(s => ({ id: String(s.id), x: s.margen, y: s.asistentes, partido: s.historico, titulo: `Sección ${s.id} · ${s.municipio}`, detalle: `Margen ${s.margen} pts · ${conteoPrivado(s.asistentes)} asistentes` }))}
          />
        </ChartPanel> : (
          <ChartPanel
            title="Secciones con menos atención"
            sub="Donde menos personas se han atendido: buenas candidatas para el próximo programa."
            tabla={{ cols: ['Sección', 'Municipio', 'Beneficiarios', 'Visitada'], filas: menosAtendidas.map(s => [s.id, s.municipio, conteoPrivado(s.asistentes), s.visitada ? 'Sí' : 'No']) }}
          >
            <div className="vlist">
              {menosAtendidas.map(s => (
                <div className="vl-row" key={s.id}>
                  <b className="num">Sección {s.id}</b>
                  <span className="sub">{s.municipio}{s.visitada ? '' : ' · sin visitar'}</span>
                  <b className="num">{conteoPrivado(s.asistentes)}</b>
                </div>
              ))}
            </div>
          </ChartPanel>
        )}
      </div>
    </>
  )
}
