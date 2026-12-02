from __future__ import annotations

import base64
import hashlib
import hmac
import os
import re
from datetime import datetime
from zoneinfo import ZoneInfo

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

CLAVE_ELECTOR_RE = re.compile(r"^[A-Z]{6}\d{8}[HM]\d{3}$")
CURP_RE = re.compile(r"^[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d$")


def normaliza_id(valor: str) -> str:
    return re.sub(r"\s+", "", valor.strip().upper())


def valida_clave_elector(valor: str) -> str:
    norm = normaliza_id(valor)
    if not CLAVE_ELECTOR_RE.match(norm):
        raise ValueError("Clave de elector con formato inválido (se esperan 18 caracteres INE).")
    return norm


def valida_curp(valor: str) -> str:
    norm = normaliza_id(valor)
    if not CURP_RE.match(norm):
        raise ValueError("CURP con formato inválido (se esperan 18 caracteres).")
    return norm


def valida_vigencia(anio: int, tz_name: str = "America/Merida") -> int:
    anio_actual = datetime.now(ZoneInfo(tz_name)).year
    if anio < anio_actual or anio > anio_actual + 15:
        raise ValueError(f"Vigencia de credencial inválida (debe estar entre {anio_actual} y {anio_actual + 15}).")
    return anio


class CipherService:
    """Cifrado AES-256-GCM y hash ciego HMAC-SHA256 para datos sensibles de credencial."""

    _NONCE_LEN = 12

    def __init__(self, aes_key_b64: str, hmac_pepper_b64: str, version: int = 1) -> None:
        key = base64.b64decode(aes_key_b64)
        if len(key) != 32:
            raise ValueError("La llave AES debe ser de exactamente 32 bytes.")
        self._keys: dict[int, bytes] = {version: key}
        self._version = version
        self._pepper = base64.b64decode(hmac_pepper_b64)

    def encrypt_text(self, plaintext: str) -> tuple[bytes, int]:
        nonce = os.urandom(self._NONCE_LEN)
        aesgcm = AESGCM(self._keys[self._version])
        ct = aesgcm.encrypt(nonce, plaintext.encode("utf-8"), None)
        return nonce + ct, self._version

    def decrypt_text(self, blob: bytes, version: int = 1) -> str:
        key = self._keys.get(version)
        if key is None:
            raise ValueError(f"Versión de cifrado desconocida: {version}")
        if len(blob) <= self._NONCE_LEN:
            raise ValueError("Dato cifrado corrupto o vacío.")
        nonce, ct = blob[: self._NONCE_LEN], blob[self._NONCE_LEN :]
        return AESGCM(key).decrypt(nonce, ct, None).decode("utf-8")

    def blind_hash(self, normalized_value: str) -> bytes:
        return hmac.new(self._pepper, normalized_value.encode("utf-8"), hashlib.sha256).digest()


def hash_refresh_token(raw_token: str) -> bytes:
    return hashlib.sha256(raw_token.encode("utf-8")).digest()
