from __future__ import annotations

import psycopg
from fastapi import APIRouter, Depends, HTTPException

from ..auth import SessionUser, get_cipher, get_db_manager, require_permiso
from ..config import Settings, get_settings
from ..crypto import CipherService
from ..db import DatabaseManager, map_pg_error
from ..schemas import SyncBatchRequest, SyncItemResult
from .eventos import registrar_asistencia_en_cursor

router = APIRouter(tags=["sync"])


@router.post("/sync", response_model=list[SyncItemResult])
async def sincronizar_lote(
    body: SyncBatchRequest,
    user: SessionUser = Depends(require_permiso("eventos:capturar")),
    db: DatabaseManager = Depends(get_db_manager),
    cipher: CipherService = Depends(get_cipher),
    settings: Settings = Depends(get_settings),
) -> list[SyncItemResult]:
    """Procesa operaciones offline en lote con aislamiento por item (SAVEPOINT)."""
    resultados: list[SyncItemResult] = []
    async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
        for idx, item in enumerate(body.operaciones):
            sp = f"sp_sync_{idx}"
            await cur.execute(f"SAVEPOINT {sp}")
            try:
                asist_id = await registrar_asistencia_en_cursor(
                    cur,
                    evento_id=item.evento_id,
                    body=item.registro,
                    cipher=cipher,
                    settings=settings,
                    usuario_id=user.usuario_id,
                )
                await cur.execute(f"RELEASE SAVEPOINT {sp}")
                resultados.append(SyncItemResult(op_id=item.registro.op_id, ok=True, asistencia_id=asist_id))
            except (psycopg.Error, HTTPException) as exc:
                await cur.execute(f"ROLLBACK TO SAVEPOINT {sp}")
                # Errores de la base o de validación (por ejemplo, sin aviso de privacidad): solo falla este registro.
                http_err = exc if isinstance(exc, HTTPException) else map_pg_error(exc)
                detail = http_err.detail if isinstance(http_err.detail, dict) else {"codigo": "error", "mensaje": str(http_err.detail)}
                resultados.append(
                    SyncItemResult(
                        op_id=item.registro.op_id,
                        ok=False,
                        codigo_error=str(detail.get("codigo", "error")),
                        mensaje=str(detail.get("mensaje", "Error al sincronizar operación.")),
                    )
                )
    return resultados
