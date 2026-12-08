from __future__ import annotations

import base64
import secrets
from functools import lru_cache
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

Workspace = Literal["campana", "gobierno"]

_DEV_JWT_DEFAULT = "dev-only-insecure-jwt-secret-change-in-prod-32bytes"
_DEV_AES_DEFAULT = base64.b64encode(b"0" * 32).decode("ascii")
_DEV_PEPPER_DEFAULT = base64.b64encode(b"1" * 32).decode("ascii")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: Literal["dev", "staging", "prod"] = "dev"
    app_name: str = "SistemV API"
    api_prefix: str = "/api/v1"

    db_campana_url: str = "postgresql://vot_app:vot_dev_pass@localhost:5432/vot_campana"
    db_gobierno_url: str = "postgresql://vot_app:vot_dev_pass@localhost:5432/vot_gobierno"
    db_pool_min: int = 1
    db_pool_max: int = 10

    jwt_secret: str = _DEV_JWT_DEFAULT
    jwt_access_minutes: int = 15
    jwt_refresh_days: int = 14

    aes_key_b64: str = _DEV_AES_DEFAULT
    aes_key_version: int = 1
    hmac_pepper_b64: str = _DEV_PEPPER_DEFAULT

    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:5173", "http://127.0.0.1:5173"])
    aviso_privacidad_id_default: int = 1
    zona_horaria: str = "America/Merida"

    # Límite de intentos de login (por correo + IP)
    login_max_fallos: int = 5
    login_ventana_min: int = 15
    login_bloqueo_min: int = 15
    # Solo detrás de un proxy propio de confianza (Caddy, Nginx): lee la IP real de X-Forwarded-For
    trust_proxy_headers: bool = False

    @model_validator(mode="after")
    def _validate_prod_secrets(self) -> "Settings":
        if self.app_env != "dev":
            if self.jwt_secret == _DEV_JWT_DEFAULT or len(self.jwt_secret) < 32:
                raise ValueError("En staging/prod debes definir JWT_SECRET de al menos 32 caracteres.")
            if self.aes_key_b64 == _DEV_AES_DEFAULT:
                raise ValueError("En staging/prod debes definir AES_KEY_B64 distinta al valor dev.")
            if self.hmac_pepper_b64 == _DEV_PEPPER_DEFAULT:
                raise ValueError("En staging/prod debes definir HMAC_PEPPER_B64 distinta al valor dev.")
        if self.app_env != "dev":
            for nombre, url in (("DB_CAMPANA_URL", self.db_campana_url), ("DB_GOBIERNO_URL", self.db_gobierno_url)):
                if "vot_dev_pass" in url or "localhost" in url.split("@")[-1].split("/")[0]:
                    raise ValueError(f"En staging/prod {nombre} no puede usar la contraseña ni el host de desarrollo.")
            if any("localhost" in o or "127.0.0.1" in o for o in self.cors_origins):
                raise ValueError("En staging/prod CORS_ORIGINS no puede incluir localhost; define solo el dominio real.")
        if len(base64.b64decode(self.aes_key_b64)) != 32:
            raise ValueError("AES_KEY_B64 debe decodificar exactamente 32 bytes (AES-256).")
        if len(base64.b64decode(self.hmac_pepper_b64)) < 16:
            raise ValueError("HMAC_PEPPER_B64 debe tener al menos 16 bytes.")
        return self

    def db_url_for(self, workspace: Workspace) -> str:
        return self.db_campana_url if workspace == "campana" else self.db_gobierno_url

    @staticmethod
    def generate_dev_keys() -> dict[str, str]:
        return {
            "JWT_SECRET": secrets.token_urlsafe(48),
            "AES_KEY_B64": base64.b64encode(secrets.token_bytes(32)).decode("ascii"),
            "HMAC_PEPPER_B64": base64.b64encode(secrets.token_bytes(32)).decode("ascii"),
        }


@lru_cache
def get_settings() -> Settings:
    return Settings()
