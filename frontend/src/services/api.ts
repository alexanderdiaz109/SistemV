// Capa de acceso a datos. Hoy es una simulación en memoria.
// Para conectar la base de datos real, reemplaza el cuerpo de estas funciones
// por llamadas a la API (fetch/axios) sin tocar las pantallas.
import type { Alerta, Asistente, Persona, Seccion, Usuario, VotEvent, Workspace } from '../types'
import { alertasIniciales, asistentesBase, asistentesIniciales, serieBase, eventosIniciales, personasIniciales, seccionesIniciales, usuariosIniciales } from '../data/mock'
import { hoyISO, puedeCapturar } from './scoring'

const db = {
  eventos: [...eventosIniciales],
  asistentes: [...asistentesIniciales],
  personas: [...personasIniciales],
  secciones: [...seccionesIniciales],
  alertas: [...alertasIniciales],
  usuarios: [...usuariosIniciales],
}
const espera = <T,>(v: T, ms = 120) => new Promise<T>(res => setTimeout(() => res(structuredClone(v)), ms))

export const api = {
  listarEventos: (ws: Workspace) => espera(db.eventos.filter(e => e.workspace === ws)),
  obtenerEvento: (id: string) => espera(db.eventos.find(e => e.id === id) ?? null),

  async crearEvento(data: Omit<VotEvent, 'id'>): Promise<VotEvent> {
    if (data.fecha < hoyISO()) throw new Error('No se pueden crear eventos en fechas pasadas.')
    const nuevo: VotEvent = { ...data, id: `e${Date.now()}` }
    db.eventos.push(nuevo)
    return espera(nuevo)
  },

  listarAsistentes: (eventoId: string) => espera(db.asistentes.filter(a => a.eventoId === eventoId)),
  contarAsistentes: (ws: Workspace) => {
    const ids = new Set(db.eventos.filter(e => e.workspace === ws).map(e => e.id))
    const porEvento: Record<string, number> = {}
    for (const id of ids) porEvento[id] = asistentesBase[id] ?? 0
    for (const a of db.asistentes) if (ids.has(a.eventoId)) porEvento[a.eventoId] = (porEvento[a.eventoId] ?? 0) + 1
    return espera(porEvento)
  },

  async registrarAsistente(a: Omit<Asistente, 'id' | 'registradoEn'>): Promise<Asistente> {
    const evento = db.eventos.find(e => e.id === a.eventoId)
    if (!evento) throw new Error('El evento no existe.')
    if (!puedeCapturar(evento)) throw new Error('Solo se puede capturar el día del evento.')
    if (!a.consentimiento) throw new Error('Falta el consentimiento de la persona.')
    if (db.asistentes.some(x => x.eventoId === a.eventoId && x.claveElector === a.claveElector))
      throw new Error('Esta credencial ya está registrada en el evento.')
    const nuevo: Asistente = { ...a, id: `s${Date.now()}${Math.floor(Math.random() * 1000)}`, registradoEn: new Date().toISOString() }
    db.asistentes.push(nuevo)
    return espera(nuevo, 200)
  },

  listarPersonas: () => espera<Persona[]>(db.personas),
  etiquetarPersona(id: string, cambios: Pick<Persona, 'etiqueta' | 'partidoAfin'>) {
    const p = db.personas.find(x => x.id === id)
    if (p) Object.assign(p, cambios)
    return espera(p ?? null)
  },
  listarSecciones: () => espera<Seccion[]>(db.secciones),
  listarAlertas: (ws: Workspace) => espera<Alerta[]>(db.alertas.filter(a => a.workspace === ws)),
  async serieDiaria(ws: Workspace) {
    const ids = new Set(db.eventos.filter(e => e.workspace === ws).map(e => e.id))
    const hoy = [...ids].reduce((n, id) => {
      const evento = db.eventos.find(e => e.id === id)
      return n + (evento && evento.fecha === hoyISO() ? asistentesBase[id] ?? 0 : 0)
    }, 0) + db.asistentes.filter(a => ids.has(a.eventoId)).length
    const base = serieBase(ws)
    const dias = [...base, hoy]
    return espera(dias.map((total, i) => {
      const d = new Date(); d.setDate(d.getDate() - (dias.length - 1 - i))
      return { fecha: hoyISO(d), total }
    }))
  },
  listarUsuarios: () => espera<Usuario[]>(db.usuarios),
  eventosDePersona: (p: Persona) => db.eventos.filter(e => p.asistencias.includes(e.id)),
}
