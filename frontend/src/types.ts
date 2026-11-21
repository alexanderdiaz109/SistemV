export type Role = 'admin' | 'coordinador' | 'capturista'
export type Workspace = 'campana' | 'gobierno'
export type EventValue = 'alto' | 'medio' | 'bajo'
export type EventStatus = 'programado' | 'hoy' | 'finalizado'
export type Etiqueta = 'propio' | 'afin' | 'indeciso' | 'contrario' | 'sin_etiqueta'
export type Partido = 'A' | 'B' | 'C'

export interface VotEvent {
  id: string
  nombre: string
  fecha: string // YYYY-MM-DD (hora local)
  hora: string
  lugar: string
  municipio: string
  valor: EventValue
  tipo: string
  capacidad: number
  workspace: Workspace
}

export interface Asistente {
  id: string
  eventoId: string
  nombre: string
  claveElector: string
  curp: string
  seccion: number
  vigencia: number
  consentimiento: boolean
  registradoPor: string
  registradoEn: string // ISO
}

export interface Persona {
  id: string
  nombre: string
  municipio: string
  seccion: number
  etiqueta: Etiqueta
  partidoAfin?: Partido
  asistencias: string[] // ids de evento
}

export interface Seccion {
  id: number
  municipio: string
  lat: number
  lng: number
  asistentes: number
  historico: Partido
  margen: number // puntos porcentuales del ganador histórico
  visitada: boolean
}

export interface Alerta {
  id: string
  eventoId: string
  mensaje: string
  nivel: 'info' | 'atencion'
  workspace: Workspace
  creadaEn: string
}

export interface Usuario {
  id: string
  nombre: string
  correo: string
  rol: Role
  activo: boolean
  ultimoAcceso: string
}
