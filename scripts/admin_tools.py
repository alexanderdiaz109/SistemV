"""Herramientas de administración que corren desde tu equipo contra los contenedores.

  python scripts/admin_tools.py cambiar-claves-demo
      Reemplaza la contraseña de TODOS los usuarios existentes (las de demostración son públicas
      en el repositorio) por contraseñas aleatorias distintas y las imprime una sola vez.

  python scripts/admin_tools.py crear-admin --espacio campana --organizacion "Nombre" \\
        --nombre "Nombre Apellido" --correo persona@dominio.mx
      Crea la organización (si no existe) y su primer administrador, con contraseña aleatoria.

Variables opcionales (para pruebas fuera de Docker): VOT_PSQL, VOT_HASH_CMD.
"""
from __future__ import annotations

import argparse
import os
import secrets
import shlex
import subprocess
import sys

COMPOSE = ["docker", "compose", "-f", "docker-compose.prod.yml"]
BASES = {"campana": "vot_campana", "gobierno": "vot_gobierno"}


def _psql_cmd(db: str) -> list[str]:
    base = shlex.split(os.environ["VOT_PSQL"]) if os.getenv("VOT_PSQL") else COMPOSE + ["exec", "-T", "postgres", "psql", "-U", "postgres"]
    return base + ["-v", "ON_ERROR_STOP=1", "-X", "-q", "-d", db]


def _psql(db: str, sql: str, variables: dict[str, str] | None = None, tuples: bool = False) -> str:
    cmd = _psql_cmd(db)
    for k, v in (variables or {}).items():
        cmd += ["-v", f"{k}={v}"]
    if tuples:
        cmd += ["-A", "-t"]
    r = subprocess.run(cmd, input=sql, capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit(f"Error en {db}: {r.stderr.strip() or r.stdout.strip()}")
    return r.stdout.strip()


def _hash(password: str) -> str:
    if os.getenv("VOT_HASH_CMD"):
        cmd = shlex.split(os.environ["VOT_HASH_CMD"])
    else:
        cmd = COMPOSE + ["exec", "-T", "backend", "python", "-c",
                         "import sys;from app.auth import hash_password;print(hash_password(sys.stdin.readline().rstrip('\\n')))"]
    r = subprocess.run(cmd, input=password + "\n", capture_output=True, text=True)
    if r.returncode != 0 or not r.stdout.strip().startswith("$argon2"):
        raise SystemExit(f"No se pudo generar el hash: {r.stderr.strip()}")
    return r.stdout.strip()


def _password() -> str:
    # Largo y sin caracteres ambiguos; cumple cualquier política razonable.
    return secrets.token_urlsafe(12) + "!9"


def cambiar_claves_demo() -> None:
    correos: set[str] = set()
    for db in BASES.values():
        correos |= {c for c in _psql(db, "SELECT correo FROM app.usuarios ORDER BY 1;", tuples=True).splitlines() if c}
    if not correos:
        raise SystemExit("No hay usuarios que actualizar.")
    nuevas = {c: _password() for c in sorted(correos)}
    for correo, pw in nuevas.items():
        h = _hash(pw)
        for db in BASES.values():
            _psql(db, "UPDATE app.credenciales SET password_hash = :'h', actualizada_en = now() "
                      "WHERE usuario_id IN (SELECT id FROM app.usuarios WHERE correo = :'c');",
                  {"h": h, "c": correo})
            # Cierra las sesiones abiertas con la contraseña anterior.
            _psql(db, "UPDATE app.refresh_tokens SET revocado_en = now() WHERE revocado_en IS NULL "
                      "AND usuario_id IN (SELECT id FROM app.usuarios WHERE correo = :'c');", {"c": correo})
    print("Contraseñas nuevas (se muestran UNA vez; guárdalas en tu gestor de contraseñas):")
    for correo, pw in nuevas.items():
        print(f"  {correo:32s} {pw}")


def crear_admin(espacio: str, organizacion: str, nombre: str, correo: str) -> None:
    db = BASES[espacio]
    pw = _password()
    h = _hash(pw)
    sql = """
    WITH org AS (
      INSERT INTO app.organizaciones (nombre) VALUES (:'org')
      ON CONFLICT (nombre) DO UPDATE SET nombre = EXCLUDED.nombre RETURNING id
    ), u AS (
      INSERT INTO app.usuarios (organizacion_id, nombre, correo, rol)
      SELECT id, :'nom', :'cor', 'admin' FROM org RETURNING id
    )
    INSERT INTO app.credenciales (usuario_id, password_hash) SELECT id, :'h' FROM u;
    """
    _psql(db, sql, {"org": organizacion, "nom": nombre, "cor": correo, "h": h})
    print(f"Administrador creado en {espacio}: {correo}")
    print(f"Contraseña (se muestra UNA vez): {pw}")


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("cambiar-claves-demo")
    c = sub.add_parser("crear-admin")
    c.add_argument("--espacio", choices=list(BASES), required=True)
    c.add_argument("--organizacion", required=True)
    c.add_argument("--nombre", required=True)
    c.add_argument("--correo", required=True)
    a = p.parse_args()
    if a.cmd == "cambiar-claves-demo":
        cambiar_claves_demo()
    else:
        crear_admin(a.espacio, a.organizacion, a.nombre, a.correo)
    return 0


if __name__ == "__main__":
    sys.exit(main())
