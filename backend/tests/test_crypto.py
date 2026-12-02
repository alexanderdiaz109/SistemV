from __future__ import annotations

import base64
from datetime import datetime
from zoneinfo import ZoneInfo

import pytest

from app.config import Settings
from app.crypto import (
    CipherService,
    normaliza_id,
    valida_clave_elector,
    valida_curp,
    valida_vigencia,
)


def test_aes_gcm_roundtrip_and_blind_hash() -> None:
    aes_b64 = base64.b64encode(b"A" * 32).decode("ascii")
    pepper_b64 = base64.b64encode(b"B" * 32).decode("ascii")
    cipher = CipherService(aes_b64, pepper_b64, version=1)

    ct1, ver1 = cipher.encrypt_text("ABCDEF80010131H123")
    ct2, ver2 = cipher.encrypt_text("ABCDEF80010131H123")
    assert ver1 == 1 and ver2 == 1
    assert ct1 != ct2  # nonce aleatorio en cada cifrado
    assert cipher.decrypt_text(ct1, ver1) == "ABCDEF80010131H123"
    assert cipher.decrypt_text(ct2, ver2) == "ABCDEF80010131H123"

    h1 = cipher.blind_hash("ABCDEF80010131H123")
    h2 = cipher.blind_hash("ABCDEF80010131H123")
    assert h1 == h2
    assert len(h1) == 32


def test_decrypt_rejects_unknown_version() -> None:
    cipher = CipherService(
        base64.b64encode(b"A" * 32).decode("ascii"),
        base64.b64encode(b"B" * 32).decode("ascii"),
        version=1,
    )
    ct, _ = cipher.encrypt_text("dato")
    with pytest.raises(ValueError):
        cipher.decrypt_text(ct, version=99)


def test_validators_match_ine_rules() -> None:
    assert normaliza_id("  abc def80010131h123 ") == "ABCDEF80010131H123"
    assert valida_clave_elector("abcdef80010131h123") == "ABCDEF80010131H123"
    assert valida_curp("abcd800101hynlrr09") == "ABCD800101HYNLRR09"

    anio_actual = datetime.now(ZoneInfo("America/Merida")).year
    assert valida_vigencia(anio_actual) == anio_actual
    assert valida_vigencia(anio_actual + 10) == anio_actual + 10

    with pytest.raises(ValueError):
        valida_clave_elector("INVALIDA")
    with pytest.raises(ValueError):
        valida_curp("INVALIDA")
    with pytest.raises(ValueError):
        valida_vigencia(anio_actual - 1)


def test_prod_settings_reject_dev_defaults() -> None:
    with pytest.raises(ValueError):
        Settings(app_env="prod")
