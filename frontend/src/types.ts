export type Role = 'admin' | 'coordinador' | 'capturista'
export type Workspace = 'campana' | 'gobierno'
export type EventValue = 'alto' | 'medio' | 'bajo'
export type EventStatus = 'programado' | 'hoy' | 'finalizado'
export type Etiqueta = 'propio' | 'afin' | 'indeciso' | 'contrario' | 'sin_etiqueta'
export type Partido = 'A' | 'B' | 'C'
export type MetodoCaptura = 'escaneo' | 'manual'
export type MetodoConsentimiento = 'aviso_en_app' | 'firma' | 'verbal_registrado'

export interface VotEvent {
  id: string
  nombre: string
  fecha: string // YYYY-MM-DD (hora local)
  hora: string
  lugar: string
  municipio: string
  seccion?: number | null
  valor: EventValue
  tipo: string
  capacidad: number
  asistentes?: number
  canceladoEn?: string | null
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
  opId?: string
  metodoCaptura?: MetodoCaptura
  metodoConsentimiento?: MetodoConsentimiento
  capturadoEn?: string
}

export interface PersonaEvento {
  id: string
  nombre: string
  fecha: string
  valor: EventValue
}

export interface Persona {
  id: string
  nombre: string
  claveUlt4?: string
  municipio: string
  seccion: number
  etiqueta: Etiqueta
  partidoAfin?: Partido
  asistencias: string[] // ids de evento
  eventosAsistidos?: number
  afinidad?: number
  eventosDetalle?: PersonaEvento[]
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

export interface MapaFeature {
  type: 'Feature'
  geometry: {
    type: string
    coordinates: unknown
  }
  properties: {
    numero: number
    municipio: string
    asistentes: number
    visitada: boolean
    historico: Partido | null
    margen: number | null
    capa: string
  }
}

export interface MapaGeoJSON {
  type: 'FeatureCollection'
  features: MapaFeature[]
}

export interface Alerta {
  id: string
  eventoId: string
  mensaje: string
  nivel: 'info' | 'atencion'
  workspace: Workspace
  creadaEn: string
  atendidaEn?: string | null
}

export interface Usuario {
  id: string
  nombre: string
  correo: string
  rol: Role
  activo: boolean
  ultimoAcceso: string | null
}

export interface Dispositivo {
  id: string
  usuarioId: string
  usuarioNombre: string | null
  nombre: string | null
  registradoEn: string
  ultimoUso: string | null
  revocadoEn: string | null
}

export interface Configuracion {
  afinidadEscala: number
  zonaMargenPts: number
  zonaAsistentes: number
  alertaAforoPct: number
  pesoAlto: number
  pesoMedio: number
  pesoBajo: number
}

export interface BitacoraItem {
  id: number
  ocurridoEn: string
  usuarioId: string | null
  rol: string | null
  accion: string
  tabla: string
  registroId: string | null
}
