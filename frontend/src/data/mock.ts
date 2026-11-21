// Datos 100% ficticios para desarrollo del frontend.
import type { Alerta, Asistente, Etiqueta, EventValue, Partido, Persona, Seccion, Usuario, VotEvent, Workspace } from '../types'
import { hoyISO } from '../services/scoring'

function rng(seed: number) {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}
const rand = rng(2026)
const pick = <T,>(arr: T[]): T => arr[Math.floor(rand() * arr.length)]

function sumaDias(dias: number): string {
  const d = new Date()
  d.setDate(d.getDate() + dias)
  return hoyISO(d)
}

const mk = (
  id: string, nombre: string, dias: number, hora: string, lugar: string, municipio: string,
  valor: EventValue, tipo: string, capacidad: number, workspace: Workspace = 'campana',
): VotEvent => ({ id, nombre, fecha: sumaDias(dias), hora, lugar, municipio, valor, tipo, capacidad, workspace })

export const eventosIniciales: VotEvent[] = [
  mk('e1', 'Encuentro vecinal Col. Centro', 0, '18:00', 'Parque principal', 'Mérida', 'alto', 'Discurso del candidato', 400),
  mk('e2', 'Jornada de apoyos Sur', 0, '10:00', 'Salón comunal', 'Mérida', 'bajo', 'Entrega de apoyos', 600),
  mk('e3', 'Foro con productores', 3, '17:00', 'Casa ejidal', 'Tizimín', 'alto', 'Foro temático', 250),
  mk('e4', 'Recorrido por el mercado', 6, '09:30', 'Mercado municipal', 'Valladolid', 'medio', 'Recorrido', 300),
  mk('e5', 'Mitin de cierre regional', 12, '19:00', 'Plaza grande', 'Izamal', 'alto', 'Mitin', 900),
  mk('e6', 'Reunión con comités de barrio', -3, '18:30', 'Biblioteca', 'Progreso', 'medio', 'Reunión', 150),
  mk('e7', 'Entrega de despensas', -6, '11:00', 'Cancha deportiva', 'Ticul', 'bajo', 'Entrega de apoyos', 500),
  mk('e8', 'Diálogo con jóvenes', -10, '17:00', 'Universidad', 'Mérida', 'alto', 'Diálogo', 350),
  mk('g1', 'Entrega de apoyos al campo', 0, '09:00', 'Palacio municipal', 'Motul', 'bajo', 'Entrega de apoyos', 700, 'gobierno'),
  mk('g2', 'Inauguración de centro de salud', 5, '12:00', 'Col. Norte', 'Mérida', 'medio', 'Inauguración', 300, 'gobierno'),
]

const lugares: [string, number, number, number][] = [
  ['Mérida', 20.97, -89.62, 34], ['Progreso', 21.28, -89.66, 6], ['Valladolid', 20.69, -88.2, 8],
  ['Tizimín', 21.14, -88.15, 6], ['Ticul', 20.4, -89.54, 5], ['Izamal', 20.93, -89.02, 4], ['Motul', 21.1, -89.28, 4],
]
export const seccionesIniciales: Seccion[] = (() => {
  const out: Seccion[] = []
  let id = 100
  for (const [municipio, lat, lng, n] of lugares) {
    for (let i = 0; i < n; i++) {
      const radio = municipio === 'Mérida' ? 0.1 : 0.04
      id += 1 + Math.floor(rand() * 9)
      out.push({
        id, municipio,
        lat: lat + (rand() - 0.5) * radio * 2,
        lng: lng + (rand() - 0.5) * radio * 2,
        asistentes: Math.floor(rand() * rand() * 140),
        historico: pick<Partido>(['A', 'A', 'B', 'B', 'C']),
        margen: Math.round(2 + rand() * 28),
        visitada: rand() > 0.38,
      })
    }
  }
  return out
})()

const nombres = ['Ana', 'Luis', 'María', 'José', 'Carmen', 'Pedro', 'Rosa', 'Jorge', 'Lucía', 'Miguel', 'Elena', 'Carlos', 'Sofía', 'Daniel']
const apellidos = ['Canul', 'Pech', 'May', 'Uc', 'Chan', 'Dzul', 'Poot', 'Cauich', 'Be', 'Tun', 'Koyoc', 'Ek', 'Balam', 'Cocom']
const etiquetas: Etiqueta[] = ['sin_etiqueta', 'sin_etiqueta', 'sin_etiqueta', 'propio', 'afin', 'indeciso', 'contrario']

export const personasIniciales: Persona[] = Array.from({ length: 60 }, (_, i) => {
  const sec = pick(seccionesIniciales)
  const etiqueta = pick(etiquetas)
  const eventosPasados = eventosIniciales.filter(e => e.workspace === 'campana')
  const asistencias = eventosPasados.filter(() => rand() > 0.72).map(e => e.id)
  return {
    id: `p${i + 1}`,
    nombre: `${pick(nombres)} ${pick(apellidos)} ${pick(apellidos)}`,
    municipio: sec.municipio,
    seccion: sec.id,
    etiqueta,
    partidoAfin: etiqueta === 'contrario' || etiqueta === 'afin' ? pick<Partido>(['A', 'B', 'C']) : undefined,
    asistencias,
  }
})

export const asistentesIniciales: Asistente[] = []

export const alertasIniciales: Alerta[] = [
  { id: 'a1', eventoId: 'e1', mensaje: 'Una persona etiquetada como contraria (Partido B) se registró en el encuentro vecinal de la Col. Centro.', nivel: 'atencion', workspace: 'campana', creadaEn: new Date().toISOString() },
  { id: 'a2', eventoId: 'e2', mensaje: 'La jornada de apoyos Sur ya usa el 48% de su capacidad.', nivel: 'info', workspace: 'campana', creadaEn: new Date().toISOString() },
  { id: 'a3', eventoId: 'g1', mensaje: 'La entrega de apoyos al campo en Motul va al 34% de su capacidad.', nivel: 'info', workspace: 'gobierno', creadaEn: new Date().toISOString() },
]

/** Asistentes ya registrados antes de esta sesión (datos de ejemplo). */
export const asistentesBase: Record<string, number> = {
  e1: 132, e2: 287, e6: 118, e7: 431, e8: 296, g1: 238,
}

/** Registros por día de los últimos 13 días (el día 14 es hoy y se suma en vivo). */
export function serieBase(ws: Workspace): number[] {
  const r = rng(ws === 'campana' ? 77 : 303)
  const escala = ws === 'campana' ? 380 : 430
  return Array.from({ length: 13 }, (_, i) => {
    const finDeSemana = i % 7 === 5 || i % 7 === 6
    return Math.round(escala * (0.25 + r() * 0.55 + (finDeSemana ? 0.35 : 0)))
  })
}

export const usuariosIniciales: Usuario[] = [
  { id: 'u1', nombre: 'Administrador General', correo: 'admin@ejemplo.mx', rol: 'admin', activo: true, ultimoAcceso: 'Hoy 08:12' },
  { id: 'u2', nombre: 'Coordinadora Zona Centro', correo: 'coord.centro@ejemplo.mx', rol: 'coordinador', activo: true, ultimoAcceso: 'Hoy 07:40' },
  { id: 'u3', nombre: 'Capturista 01', correo: 'cap01@ejemplo.mx', rol: 'capturista', activo: true, ultimoAcceso: 'Ayer' },
  { id: 'u4', nombre: 'Capturista 02', correo: 'cap02@ejemplo.mx', rol: 'capturista', activo: false, ultimoAcceso: 'Hace 9 días' },
]
