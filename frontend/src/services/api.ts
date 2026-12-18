// Capa de acceso a datos conectada a la API REST (/api/v1) de FastAPI.
import type {
  Alerta,
  Asistente,
  BitacoraItem,
  Configuracion,
  Dispositivo,
  Etiqueta,
  EventValue,
  MapaGeoJSON,
  Partido,
  Persona,
  Role,
  Seccion,
  Usuario,
  VotEvent,
  Workspace,
} from '../types'
import { apiFetch, loadTokens } from './http'

interface ApiEvento {
  id: string
  nombre: string
  tipo: string | null
  fecha: string
  hora: string
  lugar: string
  municipio: string | null
  seccion: number | null
  valor: EventValue
  aforo: number
  asistentes: number
  cancelado_en: string | null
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

interface ApiDispositivo {
  id: string
  usuario_id: string
  usuario_nombre: string | null
  nombre: string | null
  registrado_en: string
  ultimo_uso: string | null
  revocado_en: string | null
}

const mapEvento = (e: ApiEvento, ws: Workspace): VotEvent => ({
  id: e.id,
  nombre: e.nombre,
  tipo: e.tipo ?? 'Evento',
  fecha: e.fecha,
  hora: e.hora.slice(0, 5),
  lugar: e.lugar,
  municipio: e.municipio ?? 'Sin municipio',
  seccion: e.seccion,
  valor: e.valor,
  capacidad: e.aforo,
  asistentes: e.asistentes,
  canceladoEn: e.cancelado_en,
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

const mapDispositivo = (d: ApiDispositivo): Dispositivo => ({
  id: d.id,
  usuarioId: d.usuario_id,
  usuarioNombre: d.usuario_nombre,
  nombre: d.nombre,
  registradoEn: d.registrado_en,
  ultimoUso: d.ultimo_uso,
  revocadoEn: d.revocado_en,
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
        seccion: data.seccion ?? null,
        valor: data.valor,
        aforo: data.capacidad,
      }),
    })
    return mapEvento(e, data.workspace)
  },

  async actualizarEvento(
    id: string,
    data: Partial<Pick<VotEvent, 'nombre' | 'tipo' | 'fecha' | 'hora' | 'lugar' | 'municipio' | 'seccion' | 'valor' | 'capacidad'>> & {
      cancelar?: boolean
    },
    ws?: Workspace,
  ): Promise<VotEvent> {
    const espacio = ws ?? loadTokens()?.workspace ?? 'campana'
    const body: Record<string, unknown> = {}
    if (data.nombre !== undefined) body.nombre = data.nombre
    if (data.tipo !== undefined) body.tipo = data.tipo || null
    if (data.fecha !== undefined) body.fecha = data.fecha
    if (data.hora !== undefined) body.hora = data.hora.length === 5 ? `${data.hora}:00` : data.hora
    if (data.lugar !== undefined) body.lugar = data.lugar
    if (data.municipio !== undefined) body.municipio = data.municipio || null
    if (data.seccion !== undefined) body.seccion = data.seccion
    if (data.valor !== undefined) body.valor = data.valor
    if (data.capacidad !== undefined) body.aforo = data.capacidad
    if (data.cancelar !== undefined) body.cancelar = data.cancelar

    const e = await apiFetch<ApiEvento>(`/eventos/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    })
    return mapEvento(e, espacio)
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

  async cancelarPersona(id: string, motivo: string): Promise<void> {
    await apiFetch<void>(`/personas/${id}`, {
      method: 'DELETE',
      body: JSON.stringify({ motivo }),
    })
  },

  /** Solo los números de sección del catálogo (lo puede pedir cualquier usuario con sesión). */
  async numerosDeSeccion(): Promise<number[]> {
    return apiFetch<number[]>('/catalogo/secciones')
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

  async obtenerMapaGeojson(capa: 'asistentes' | 'margen' | 'cobertura'): Promise<MapaGeoJSON> {
    return apiFetch<MapaGeoJSON>(`/mapa/geojson?capa=${capa}`)
  },

  async marcarVisitaSeccion(numero: number, fuente: 'recorrido' | 'manual' = 'recorrido'): Promise<void> {
    await apiFetch(`/secciones/${numero}/visita`, {
      method: 'POST',
      body: JSON.stringify({ fuente }),
    })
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

  async listarDispositivos(): Promise<Dispositivo[]> {
    const rows = await apiFetch<ApiDispositivo[]>('/dispositivos')
    return rows.map(mapDispositivo)
  },

  async registrarDispositivo(data: { usuarioId: string; nombre: string; identificadorInstalacion: string }): Promise<Dispositivo> {
    const row = await apiFetch<ApiDispositivo>('/dispositivos', {
      method: 'POST',
      body: JSON.stringify({
        usuario_id: data.usuarioId,
        nombre: data.nombre,
        identificador_instalacion: data.identificadorInstalacion,
      }),
    })
    return mapDispositivo(row)
  },

  async revocarDispositivo(id: string): Promise<void> {
    await apiFetch<void>(`/dispositivos/${id}`, { method: 'DELETE' })
  },

  async cambiarMiPassword(passwordActual: string, passwordNueva: string): Promise<void> {
    await apiFetch<void>('/auth/cambiar-password', {
      method: 'POST',
      body: JSON.stringify({ password_actual: passwordActual, password_nueva: passwordNueva }),
    })
  },

  async obtenerConfiguracion(): Promise<Configuracion> {
    const c = await apiFetch<{
      afinidad_escala: number
      zona_margen_pts: number
      zona_asistentes: number
      alerta_aforo_pct: number
      peso_alto: number
      peso_medio: number
      peso_bajo: number
    }>('/configuracion')
    return {
      afinidadEscala: c.afinidad_escala,
      zonaMargenPts: c.zona_margen_pts,
      zonaAsistentes: c.zona_asistentes,
      alertaAforoPct: c.alerta_aforo_pct,
      pesoAlto: c.peso_alto,
      pesoMedio: c.peso_medio,
      pesoBajo: c.peso_bajo,
    }
  },

  async actualizarConfiguracion(c: Configuracion): Promise<Configuracion> {
    await apiFetch('/configuracion', {
      method: 'PUT',
      body: JSON.stringify({
        afinidad_escala: c.afinidadEscala,
        zona_margen_pts: c.zonaMargenPts,
        zona_asistentes: c.zonaAsistentes,
        alerta_aforo_pct: c.alertaAforoPct,
        peso_alto: c.pesoAlto,
        peso_medio: c.pesoMedio,
        peso_bajo: c.pesoBajo,
      }),
    })
    return c
  },

  async listarAuditoria(filtros: { tabla?: string; accion?: string; limite?: number } = {}): Promise<BitacoraItem[]> {
    const qs = new URLSearchParams()
    if (filtros.tabla) qs.set('tabla', filtros.tabla)
    if (filtros.accion) qs.set('accion', filtros.accion)
    if (filtros.limite) qs.set('limite', String(filtros.limite))
    const q = qs.toString()
    const rows = await apiFetch<{
      id: number
      ocurrido_en: string
      usuario_id: string | null
      rol: string | null
      accion: string
      tabla: string
      registro_id: string | null
    }[]>(`/auditoria${q ? `?${q}` : ''}`)
    return rows.map(r => ({
      id: r.id,
      ocurridoEn: r.ocurrido_en,
      usuarioId: r.usuario_id,
      rol: r.rol,
      accion: r.accion,
      tabla: r.tabla,
      registroId: r.registro_id,
    }))
  },
}
