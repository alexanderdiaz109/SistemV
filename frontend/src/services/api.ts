// Capa de acceso a datos conectada a la API REST (/api/v1) de FastAPI.
import type { Alerta, Asistente, Etiqueta, EventValue, Partido, Persona, Role, Seccion, Usuario, VotEvent, Workspace } from '../types'
import { apiFetch, loadTokens } from './http'

interface ApiEvento {
  id: string
  nombre: string
  tipo: string | null
  fecha: string
  hora: string
  lugar: string
  municipio: string | null
  valor: EventValue
  aforo: number
  asistentes: number
}

interface ApiAsistenciaLista {
  asistencia_id: string
  nombre: string
  clave_ult4: string
  seccion: number
  capturado_en: string
}

interface ApiPersona {
  id: string
  nombre: string
  clave_ult4: string
  municipio: string
  seccion: number
  etiqueta: Etiqueta
  partido_afin: Partido | null
  eventos_asistidos: number
  afinidad: number
  asistencias?: string[]
  eventos?: { id: string; nombre: string; fecha: string; valor: EventValue }[]
}

interface ApiSeccion {
  numero: number
  municipio: string
  lat: number | null
  lng: number | null
  asistentes: number
  visitada: boolean
  historico: Partido | null
  margen: number | null
}

interface ApiAlerta {
  id: string
  evento_id: string | null
  mensaje: string
  nivel: 'info' | 'atencion'
  creada_en: string
  atendida_en: string | null
}

interface ApiUsuario {
  id: string
  nombre: string
  correo: string
  rol: Role
  activo: boolean
  ultimo_acceso: string | null
}

const mapEvento = (e: ApiEvento, ws: Workspace): VotEvent => ({
  id: e.id,
  nombre: e.nombre,
  tipo: e.tipo ?? 'Evento',
  fecha: e.fecha,
  hora: e.hora.slice(0, 5),
  lugar: e.lugar,
  municipio: e.municipio ?? 'Sin municipio',
  valor: e.valor,
  capacidad: e.aforo,
  asistentes: e.asistentes,
  workspace: ws,
})

const mapPersona = (p: ApiPersona): Persona => ({
  id: p.id,
  nombre: p.nombre,
  claveUlt4: p.clave_ult4,
  municipio: p.municipio,
  seccion: p.seccion,
  etiqueta: p.etiqueta,
  partidoAfin: p.partido_afin ?? undefined,
  asistencias: p.asistencias ?? [],
  eventosAsistidos: p.eventos_asistidos,
  afinidad: p.afinidad,
  eventosDetalle: p.eventos,
})

const payloadRegistro = (a: Omit<Asistente, 'id' | 'registradoEn'>) => ({
  nombre: a.nombre,
  clave_elector: a.claveElector,
  curp: a.curp,
  seccion: a.seccion,
  vigencia: a.vigencia,
  metodo_consentimiento: a.metodoConsentimiento ?? 'aviso_en_app',
  metodo_captura: a.metodoCaptura ?? 'manual',
  capturado_en: a.capturadoEn ?? new Date().toISOString(),
  op_id: a.opId ?? crypto.randomUUID(),
})

export const api = {
  async listarEventos(ws?: Workspace): Promise<VotEvent[]> {
    const espacio = ws ?? loadTokens()?.workspace ?? 'campana'
    const rows = await apiFetch<ApiEvento[]>('/eventos')
    return rows.map(e => mapEvento(e, espacio))
  },

  async obtenerEvento(id: string): Promise<VotEvent | null> {
    const espacio = loadTokens()?.workspace ?? 'campana'
    try {
      const e = await apiFetch<ApiEvento>(`/eventos/${id}`)
      return mapEvento(e, espacio)
    } catch {
      return null
    }
  },

  async crearEvento(data: Omit<VotEvent, 'id'>): Promise<VotEvent> {
    const e = await apiFetch<ApiEvento>('/eventos', {
      method: 'POST',
      body: JSON.stringify({
        nombre: data.nombre,
        tipo: data.tipo || null,
        fecha: data.fecha,
        hora: data.hora.length === 5 ? `${data.hora}:00` : data.hora,
        lugar: data.lugar,
        municipio: data.municipio || null,
        valor: data.valor,
        aforo: data.capacidad,
      }),
    })
    return mapEvento(e, data.workspace)
  },

  async listarAsistentes(eventoId: string): Promise<Asistente[]> {
    const rows = await apiFetch<ApiAsistenciaLista[]>(`/eventos/${eventoId}/asistencias`)
    return rows.map(r => ({
      id: r.asistencia_id,
      eventoId,
      nombre: r.nombre,
      claveElector: `••••••••••••••${r.clave_ult4}`,
      curp: '',
      seccion: r.seccion,
      vigencia: 0,
      consentimiento: true,
      registradoPor: '',
      registradoEn: r.capturado_en,
    }))
  },

  async contarAsistentes(ws: Workspace): Promise<Record<string, number>> {
    const eventos = await api.listarEventos(ws)
    const porEvento: Record<string, number> = {}
    for (const e of eventos) porEvento[e.id] = e.asistentes ?? 0
    return porEvento
  },

  async registrarAsistente(a: Omit<Asistente, 'id' | 'registradoEn'>): Promise<{ asistenciaId: string }> {
    if (!a.consentimiento) throw new Error('Falta el consentimiento de la persona.')
    const res = await apiFetch<{ asistencia_id: string }>(`/eventos/${a.eventoId}/asistencias`, {
      method: 'POST',
      body: JSON.stringify(payloadRegistro(a)),
    })
    return { asistenciaId: res.asistencia_id }
  },

  async sincronizarAsistentes(items: Omit<Asistente, 'id' | 'registradoEn'>[]) {
    return apiFetch<{ op_id: string; ok: boolean; asistencia_id?: string; codigo_error?: string; mensaje?: string }[]>('/sync', {
      method: 'POST',
      body: JSON.stringify({
        operaciones: items.map(a => ({
          evento_id: a.eventoId,
          registro: payloadRegistro(a),
        })),
      }),
    })
  },

  async listarPersonas(): Promise<Persona[]> {
    const rows = await apiFetch<ApiPersona[]>('/personas')
    return rows.map(mapPersona)
  },

  async obtenerPersona(id: string): Promise<Persona> {
    const row = await apiFetch<ApiPersona>(`/personas/${id}`)
    return mapPersona(row)
  },

  async etiquetarPersona(
    id: string,
    cambios: Pick<Persona, 'etiqueta' | 'partidoAfin'> & { baseLegal?: string; nota?: string },
  ): Promise<void> {
    if (cambios.etiqueta === 'sin_etiqueta') {
      throw new Error('Selecciona una etiqueta válida (propio, afín, indeciso o contrario).')
    }
    await apiFetch<void>(`/personas/${id}/etiqueta`, {
      method: 'PUT',
      body: JSON.stringify({
        etiqueta: cambios.etiqueta,
        partido_clave: cambios.partidoAfin ?? null,
        base_legal: cambios.baseLegal ?? 'Consentimiento expreso recabado en evento',
        nota: cambios.nota ?? null,
      }),
    })
  },

  async listarSecciones(): Promise<Seccion[]> {
    const rows = await apiFetch<ApiSeccion[]>('/secciones')
    return rows.map(s => ({
      id: s.numero,
      municipio: s.municipio,
      lat: s.lat ?? 20.97,
      lng: s.lng ?? -89.62,
      asistentes: s.asistentes,
      historico: s.historico ?? 'A',
      margen: s.margen ?? 0,
      visitada: s.visitada,
    }))
  },

  async listarAlertas(ws: Workspace): Promise<Alerta[]> {
    const rows = await apiFetch<ApiAlerta[]>('/alertas')
    return rows.map(a => ({
      id: a.id,
      eventoId: a.evento_id ?? '',
      mensaje: a.mensaje,
      nivel: a.nivel,
      workspace: ws,
      creadaEn: a.creada_en,
      atendidaEn: a.atendida_en,
    }))
  },

  async atenderAlerta(id: string): Promise<void> {
    await apiFetch(`/alertas/${id}/atender`, { method: 'POST' })
  },

  async serieDiaria(_ws: Workspace): Promise<{ fecha: string; total: number }[]> {
    return apiFetch<{ fecha: string; total: number }[]>('/panel/serie?dias=14')
  },

  async listarUsuarios(): Promise<Usuario[]> {
    const rows = await apiFetch<ApiUsuario[]>('/usuarios')
    return rows.map(u => ({
      id: u.id,
      nombre: u.nombre,
      correo: u.correo,
      rol: u.rol,
      activo: u.activo,
      ultimoAcceso: u.ultimo_acceso,
    }))
  },

  async crearUsuario(data: { nombre: string; correo: string; rol: Role; password: string }): Promise<Usuario> {
    const u = await apiFetch<ApiUsuario>('/usuarios', {
      method: 'POST',
      body: JSON.stringify(data),
    })
    return { id: u.id, nombre: u.nombre, correo: u.correo, rol: u.rol, activo: u.activo, ultimoAcceso: u.ultimo_acceso }
  },

  async actualizarUsuario(id: string, data: { nombre?: string; rol?: Role; activo?: boolean; password?: string }): Promise<Usuario> {
    const u = await apiFetch<ApiUsuario>(`/usuarios/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    })
    return { id: u.id, nombre: u.nombre, correo: u.correo, rol: u.rol, activo: u.activo, ultimoAcceso: u.ultimo_acceso }
  },
}
