from __future__ import annotations

from dataclasses import dataclass

import psycopg

from app.db import map_pg_error


@dataclass
class _FakeDiag:
    message_primary: str


class _FakePgError(psycopg.Error):
    def __init__(self, sqlstate: str, msg: str) -> None:
        self._sqlstate = sqlstate
        self._diag = _FakeDiag(msg)
        super().__init__(msg)

    @property
    def sqlstate(self) -> str:
        return self._sqlstate

    @property
    def diag(self) -> _FakeDiag:
        return self._diag


def test_map_pg_error_codes() -> None:
    assert map_pg_error(_FakePgError("23505", "duplicate key")).status_code == 409
    assert map_pg_error(_FakePgError("23514", "La captura solo es válida el día del evento.")).status_code == 403
    assert map_pg_error(_FakePgError("23514", "No se pueden crear eventos en fechas pasadas.")).status_code == 422
    assert map_pg_error(_FakePgError("42501", "permission denied")).status_code == 403
    assert map_pg_error(_FakePgError("P0002", "El evento no existe.")).status_code == 404
    assert map_pg_error(_FakePgError("23503", "La sección 999 no existe.")).status_code == 422
    assert map_pg_error(_FakePgError("28000", "Sesión no válida.")).status_code == 401
