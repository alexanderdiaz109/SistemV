from __future__ import annotations

import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Callable, Literal

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from .config import Settings, Workspace, get_settings

Role = Literal["admin", "coordinador", "capturista"]
Permiso = Literal[
    "dashboard",
    "eventos:crear",
    "eventos:capturar",
    "mapa",
    "personas",
    "usuarios",
    "etiquetar",
]

PERMISOS_POR_ROL: dict[Role, tuple[Permiso, ...]] = {
    "admin": (
        "dashboard",
        "eventos:crear",
        "eventos:capturar",
        "mapa",
        "personas",
        "usuarios",
        "etiquetar",
    ),
    "coordinador": (
        "dashboard",
        "eventos:crear",
        "eventos:capturar",
        "mapa",
        "personas",
        "etiquetar",
    ),
    "capturista": ("eventos:capturar",),
}

_hasher = PasswordHasher()  # Argon2id por defecto en argon2-cffi >= 21.2
_bearer = HTTPBearer(auto_error=False)


def hash_password(plain: str) -> str:
    return _hasher.hash(plain)


def verify_password(plain: str, password_hash: str) -> bool:
    try:
        return _hasher.verify(password_hash, plain)
    except VerifyMismatchError:
        return False


def create_access_token(
    *,
    usuario_id: str,
    organizacion_id: str,
    rol: Role,
    workspace: Workspace,
    nombre: str,
    correo: str,
    settings: Settings,
) -> str:
    now = datetime.now(timezone.utc)
    exp = now + timedelta(minutes=settings.jwt_access_minutes)
    payload = {
        "sub": usuario_id,
        "org": organizacion_id,
        "rol": rol,
        "ws": workspace,
        "name": nombre,
        "email": correo,
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
        "typ": "access",
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256")


def create_refresh_token() -> str:
    return secrets.token_urlsafe(48)


# Permisos que solo existen en Campaña. Gobierno atiende a toda la ciudadanía: clasificar a las personas
# por preferencia política ahí no procede (y usar padrones de programas con fines electorales es delito).
PERMISOS_SOLO_CAMPANA: frozenset[str] = frozenset({"etiquetar"})


@dataclass(frozen=True)
class SessionUser:
    usuario_id: str
    organizacion_id: str
    rol: Role
    workspace: Workspace
    nombre: str
    correo: str

    @property
    def es_gobierno(self) -> bool:
        return self.workspace == "gobierno"

    @property
    def permisos(self) -> tuple[Permiso, ...]:
        if self.es_gobierno:
            return tuple(p for p in PERMISOS_POR_ROL[self.rol] if p not in PERMISOS_SOLO_CAMPANA)
        return PERMISOS_POR_ROL[self.rol]

    def has_permiso(self, permiso: Permiso) -> bool:
        return permiso in self.permisos


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    settings: Settings = Depends(get_settings),
) -> SessionUser:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"codigo": "no_autenticado", "mensaje": "Falta token de acceso."},
        )
    try:
        payload = jwt.decode(credentials.credentials, settings.jwt_secret, algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"codigo": "token_expirado", "mensaje": "La sesión expiró."},
        )
    except jwt.PyJWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"codigo": "token_invalido", "mensaje": "Token inválido."},
        )

    if payload.get("typ") != "access" or payload.get("ws") not in ("campana", "gobierno"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"codigo": "token_invalido", "mensaje": "Token con formato incorrecto."},
        )
    rol = payload.get("rol")
    if rol not in PERMISOS_POR_ROL:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"codigo": "token_invalido", "mensaje": "Rol desconocido en token."},
        )

    return SessionUser(
        usuario_id=str(payload["sub"]),
        organizacion_id=str(payload["org"]),
        rol=rol,
        workspace=payload["ws"],
        nombre=str(payload.get("name", "")),
        correo=str(payload.get("email", "")),
    )


def require_permiso(permiso: Permiso) -> Callable[[SessionUser], SessionUser]:
    def _dep(user: SessionUser = Depends(get_current_user)) -> SessionUser:
        if not user.has_permiso(permiso):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={"codigo": "sin_permiso", "mensaje": f"Se requiere el permiso '{permiso}'."},
            )
        return user

    return _dep


def get_db_manager(request: Request):
    return request.app.state.db


def get_cipher(request: Request):
    return request.app.state.cipher
