from __future__ import annotations

from datetime import date, datetime, time
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from .auth import Permiso, Role
from .config import Workspace
from .crypto import valida_clave_elector, valida_curp, valida_vigencia

ValorEvento = Literal["alto", "medio", "bajo"]
EtiquetaAfinidad = Literal["propio", "afin", "indeciso", "contrario"]
MetodoCaptura = Literal["escaneo", "manual"]
MetodoConsentimiento = Literal["aviso_en_app", "firma", "verbal_registrado"]


# ───────── Auth ─────────
class LoginRequest(BaseModel):
    correo: str = Field(..., min_length=3, max_length=254)
    password: str = Field(..., min_length=1, max_length=256)
    workspace: Workspace = "campana"


class RefreshRequest(BaseModel):
    refresh_token: str = Field(..., min_length=16)
    workspace: Workspace = "campana"


class LogoutRequest(BaseModel):
    refresh_token: str = Field(..., min_length=16)
    workspace: Workspace = "campana"


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int


class YoResponse(BaseModel):
    id: UUID
    organizacion_id: UUID
    nombre: str
    correo: str
    rol: Role
    workspace: Workspace
    permisos: list[Permiso]


# ───────── Eventos ─────────
class EventoOut(BaseModel):
    id: UUID
    nombre: str
    tipo: str | None = None
    fecha: date
    hora: time
    lugar: str
    municipio_id: int | None = None
    municipio: str | None = None
    seccion_id: int | None = None
    seccion: int | None = None
    valor: ValorEvento
    aforo: int
    asistentes: int = 0
    cancelado_en: datetime | None = None


class EventoCreate(BaseModel):
    nombre: str = Field(..., min_length=2, max_length=200)
    tipo: str | None = Field(default=None, max_length=80)
    fecha: date
    hora: time
    lugar: str = Field(..., min_length=2, max_length=200)
    municipio_id: int | None = None
    municipio: str | None = Field(default=None, max_length=120)
    seccion_id: int | None = None
    seccion: int | None = Field(default=None, ge=1, le=9999)
    valor: ValorEvento
    aforo: int = Field(..., gt=0, le=500000)


class EventoUpdate(BaseModel):
    nombre: str | None = Field(default=None, min_length=2, max_length=200)
    tipo: str | None = Field(default=None, max_length=80)
    fecha: date | None = None
    hora: time | None = None
    lugar: str | None = Field(default=None, min_length=2, max_length=200)
    municipio_id: int | None = None
    municipio: str | None = Field(default=None, max_length=120)
    seccion_id: int | None = None
    seccion: int | None = Field(default=None, ge=1, le=9999)
    valor: ValorEvento | None = None
    aforo: int | None = Field(default=None, gt=0, le=500000)
    cancelar: bool | None = None


# ───────── Asistencias / Captura ─────────
class AsistenciaCreate(BaseModel):
    nombre: str = Field(..., min_length=2, max_length=200)
    clave_elector: str
    curp: str
    seccion: int = Field(..., ge=1, le=9999)
    vigencia: int = Field(..., ge=2000, le=2100)
    aviso_id: int | None = Field(default=None, ge=1)
    metodo_consentimiento: MetodoConsentimiento = "aviso_en_app"
    metodo_captura: MetodoCaptura = "manual"
    capturado_en: datetime | None = None
    op_id: UUID
    dispositivo_id: UUID | None = None

    @field_validator("clave_elector")
    @classmethod
    def _chk_clave(cls, v: str) -> str:
        return valida_clave_elector(v)

    @field_validator("curp")
    @classmethod
    def _chk_curp(cls, v: str) -> str:
        return valida_curp(v)

    @field_validator("vigencia")
    @classmethod
    def _chk_vigencia(cls, v: int) -> int:
        return valida_vigencia(v)


class AsistenciaRegistradaOut(BaseModel):
    asistencia_id: UUID
    nombre: str
    clave_ult4: str
    seccion: int
    capturado_en: datetime


class AsistenciaCreateResponse(BaseModel):
    asistencia_id: UUID


class SyncItem(BaseModel):
    evento_id: UUID
    registro: AsistenciaCreate


class SyncBatchRequest(BaseModel):
    operaciones: list[SyncItem] = Field(..., min_length=1, max_length=200)


class SyncItemResult(BaseModel):
    op_id: UUID
    ok: bool
    asistencia_id: UUID | None = None
    codigo_error: str | None = None
    mensaje: str | None = None


# ───────── Personas y etiquetas ─────────
class PersonaResumenOut(BaseModel):
    id: UUID
    nombre: str
    clave_ult4: str
    municipio: str
    seccion: int
    etiqueta: EtiquetaAfinidad | Literal["sin_etiqueta"]
    partido_afin: str | None = None
    eventos_asistidos: int
    afinidad: int


class EventoResumenPersonaOut(BaseModel):
    id: UUID
    nombre: str
    fecha: date
    valor: ValorEvento


class PersonaDetalleOut(PersonaResumenOut):
    vigencia_anio: int
    asistencias: list[UUID]
    eventos: list[EventoResumenPersonaOut] = Field(default_factory=list)


class EtiquetaUpdate(BaseModel):
    etiqueta: EtiquetaAfinidad
    partido_clave: str | None = Field(default=None, max_length=20)
    base_legal: str = Field(..., min_length=3, max_length=240)
    nota: str | None = Field(default=None, max_length=500)


class CancelacionArcoRequest(BaseModel):
    motivo: str = Field(..., min_length=3, max_length=300)


# ───────── Secciones / Mapa ─────────
class SeccionResumenOut(BaseModel):
    numero: int
    municipio: str
    lat: float | None = None
    lng: float | None = None
    asistentes: int
    visitada: bool
    historico: str | None = None
    margen: float | None = None


class VisitaSeccionCreate(BaseModel):
    fecha: date | None = None
    fuente: Literal["recorrido", "manual"] = "recorrido"


class VisitaSeccionOut(BaseModel):
    id: UUID
    seccion: int
    fecha: date
    fuente: str


# ───────── Panel y Alertas ─────────
class AlertaOut(BaseModel):
    id: UUID
    evento_id: UUID | None = None
    persona_id: UUID | None = None
    tipo: str
    nivel: str
    mensaje: str
    creada_en: datetime
    atendida_en: datetime | None = None


class SerieDiaOut(BaseModel):
    fecha: date
    total: int


class PanelResumenOut(BaseModel):
    total_eventos: int
    eventos_hoy: int
    total_asistencias: int
    total_personas: int
    alertas_pendientes: int


# ───────── Usuarios y Dispositivos ─────────
class UsuarioOut(BaseModel):
    id: UUID
    nombre: str
    correo: str
    rol: Role
    activo: bool
    mfa_habilitado: bool
    ultimo_acceso: datetime | None = None


class UsuarioCreate(BaseModel):
    nombre: str = Field(..., min_length=2, max_length=150)
    correo: str = Field(..., min_length=3, max_length=254)
    rol: Role
    password: str = Field(..., min_length=8, max_length=256)


class UsuarioUpdate(BaseModel):
    nombre: str | None = Field(default=None, min_length=2, max_length=150)
    rol: Role | None = None
    activo: bool | None = None
    password: str | None = Field(default=None, min_length=8, max_length=256)


class DispositivoCreate(BaseModel):
    usuario_id: UUID
    nombre: str = Field(..., min_length=2, max_length=120)
    identificador_instalacion: str = Field(..., min_length=8, max_length=256)


class DispositivoOut(BaseModel):
    id: UUID
    usuario_id: UUID
    usuario_nombre: str | None = None
    nombre: str | None = None
    registrado_en: datetime
    ultimo_uso: datetime | None = None
    revocado_en: datetime | None = None


class CambiarPasswordRequest(BaseModel):
    password_actual: str = Field(..., min_length=1, max_length=256)
    password_nueva: str = Field(..., min_length=8, max_length=256)


class ConfiguracionOut(BaseModel):
    afinidad_escala: float
    zona_margen_pts: float
    zona_asistentes: float
    alerta_aforo_pct: float
    peso_alto: float
    peso_medio: float
    peso_bajo: float


class ConfiguracionUpdate(BaseModel):
    afinidad_escala: float = Field(..., gt=0, le=100)
    zona_margen_pts: float = Field(..., ge=0, le=100)
    zona_asistentes: float = Field(..., ge=0, le=10000)
    alerta_aforo_pct: float = Field(..., gt=0, le=100)
    peso_alto: float = Field(..., gt=0, le=100)
    peso_medio: float = Field(..., gt=0, le=100)
    peso_bajo: float = Field(..., gt=0, le=100)


class BitacoraItemOut(BaseModel):
    id: int
    ocurrido_en: datetime
    usuario_id: UUID | None = None
    rol: str | None = None
    accion: str
    tabla: str
    registro_id: str | None = None
