"""Herramientas de administración que corren desde tu equipo contra los contenedores.

  python scripts/admin_tools.py cambiar-claves-demo
      Reemplaza la contraseña de TODOS los usuarios existentes (las de demostración son públicas
      en el repositorio) por contraseñas aleatorias distintas y las imprime una sola vez.

  python scripts/admin_tools.py crear-admin --espacio campana --organizacion "Nombre" \\
        --nombre "Nombre Apellido" --correo persona@dominio.mx
      Crea la organización (si no existe) y su primer administrador, con contraseña aleatoria.

  python scripts/admin_tools.py agregar-seccion --numero 456 --municipio 050
      Da de alta UNA sección en el catálogo (municipio = clave INEGI de 3 dígitos, ej. 050 = Mérida).
      Útil para probar con tu propia credencial mientras no cargas el catálogo oficial.

  python scripts/admin_tools.py importar-secciones --archivo secciones.csv
      Carga el catálogo de secciones desde un CSV con columnas "seccion,municipio"
      (municipio = clave INEGI de 3 dígitos, o de 5 con el 31 de Yucatán). Se puede repetir sin duplicar.

  python scripts/admin_tools.py registrar-aviso --version v1.0 --archivo aviso.md [--url https://...]
      Da de alta en las dos bases la versión del aviso de privacidad que se muestra a las personas
      (guarda la huella SHA-256 del texto). Sin un aviso vigente no se puede registrar a nadie.
      Para pruebas con datos ficticios:  registrar-aviso --version PRUEBA --prueba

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
                         "import sys;from app.auth import hash_password;print(hash_password(sys.stdin.readline().rstrip('\\r\\n')))"]
    r = subprocess.run(cmd, input=(password + "\n").encode("utf-8"), capture_output=True)
    stdout = r.stdout.decode("utf-8", errors="replace").strip()
    stderr = r.stderr.decode("utf-8", errors="replace").strip()
    if r.returncode != 0 or not stdout.startswith("$argon2"):
        raise SystemExit(f"No se pudo generar el hash: {stderr}")
    return stdout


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


def _claves_municipio(valor: str) -> str:
    v = valor.strip()
    if not v.isdigit() or len(v) not in (3, 5) or (len(v) == 5 and not v.startswith("31")):
        raise SystemExit(f"Municipio inválido: {valor!r}. Usa la clave INEGI de 3 dígitos (ej. 050) o de 5 (31050).")
    return v[-3:]


def _cargar_secciones(pares: list[tuple[int, str]]) -> None:
    csv = "seccion,municipio\n" + "".join(f"{n},{m}\n" for n, m in pares)
    sql = (
        "BEGIN;\nCREATE TEMP TABLE _sec (numero int, mun text) ON COMMIT DROP;\n"
        "COPY _sec FROM STDIN WITH (FORMAT csv, HEADER true);\n" + csv + "\\.\n"
        "CREATE TEMP TABLE _res ON COMMIT DROP AS "
        "WITH up AS (INSERT INTO geo.secciones (numero, municipio_id) "
        "SELECT s.numero, m.id FROM _sec s JOIN geo.municipios m ON m.clave_inegi = s.mun "
        "ON CONFLICT (numero) DO UPDATE SET municipio_id = EXCLUDED.municipio_id RETURNING 1) SELECT count(*) AS n FROM up;\n"
        "SELECT (SELECT n FROM _res) || ' cargadas, ' || (SELECT count(*) FROM _sec s WHERE NOT EXISTS "
        "(SELECT 1 FROM geo.municipios m WHERE m.clave_inegi = s.mun)) || ' con municipio desconocido';\nCOMMIT;\n"
    )
    for db in BASES.values():
        print(f"{db}: {_psql(db, sql, tuples=True).splitlines()[-1]}")


def agregar_seccion(numero: int, municipio: str) -> None:
    if not 1 <= numero <= 9999:
        raise SystemExit("La sección debe estar entre 1 y 9999.")
    _cargar_secciones([(numero, _claves_municipio(municipio))])


def importar_secciones(archivo: str) -> None:
    import csv as _csv
    pares: list[tuple[int, str]] = []
    with open(archivo, newline="", encoding="utf-8-sig") as f:
        lector = _csv.DictReader(f)
        campos = {c.strip().lower(): c for c in (lector.fieldnames or [])}
        if "seccion" not in campos or "municipio" not in campos:
            raise SystemExit('El CSV debe tener las columnas "seccion" y "municipio".')
        for i, fila in enumerate(lector, start=2):
            try:
                n = int(fila[campos["seccion"]].strip())
            except ValueError:
                raise SystemExit(f"Línea {i}: sección inválida {fila[campos['seccion']]!r}.")
            if not 1 <= n <= 9999:
                raise SystemExit(f"Línea {i}: la sección {n} está fuera de rango.")
            pares.append((n, _claves_municipio(fila[campos["municipio"]])))
    if not pares:
        raise SystemExit("El CSV no trae filas.")
    _cargar_secciones(pares)


def registrar_aviso(version: str, archivo: str | None, url: str | None, prueba: bool) -> None:
    import hashlib as _hashlib
    if prueba:
        resumen = "AVISO DE PRUEBA, SIN VALIDEZ LEGAL. Solo para probar con datos ficticios."
        huella = ""
    elif archivo:
        with open(archivo, "rb") as f:
            texto = f.read()
        if not texto.strip():
            raise SystemExit("El archivo del aviso está vacío.")
        resumen = texto.decode("utf-8", errors="replace").strip().splitlines()[0][:300]
        huella = _hashlib.sha256(texto).hexdigest()
    else:
        raise SystemExit("Indica --archivo con el texto del aviso (revisado por tu abogado) o --prueba.")
    sql = (
        "INSERT INTO app.avisos_privacidad (version, resumen, url, hash_sha256, vigente_desde) "
        "VALUES (:'ver', :'res', NULLIF(:'url', ''), CASE WHEN :'h' = '' THEN NULL ELSE decode(:'h', 'hex') END, current_date) "
        "ON CONFLICT (version) DO NOTHING RETURNING id;"
    )
    for espacio, db in BASES.items():
        nuevo = _psql(db, sql, {"ver": version, "res": resumen, "url": url or "", "h": huella}, tuples=True)
        print(f"{db}: {'aviso ' + version + ' registrado' if nuevo else 'la versión ' + version + ' ya existía (sin cambios)'}")


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("cambiar-claves-demo")
    c = sub.add_parser("crear-admin")
    c.add_argument("--espacio", choices=list(BASES), required=True)
    c.add_argument("--organizacion", required=True)
    c.add_argument("--nombre", required=True)
    c.add_argument("--correo", required=True)
    sc = sub.add_parser("agregar-seccion")
    sc.add_argument("--numero", type=int, required=True)
    sc.add_argument("--municipio", required=True)
    si = sub.add_parser("importar-secciones")
    si.add_argument("--archivo", required=True)
    ra = sub.add_parser("registrar-aviso")
    ra.add_argument("--version", required=True)
    ra.add_argument("--archivo", help="Texto completo del aviso (UTF-8).")
    ra.add_argument("--url", help="Dirección donde se publica el aviso completo.")
    ra.add_argument("--prueba", action="store_true", help="Aviso marcado como de prueba, sin validez legal.")
    a = p.parse_args()
    if a.cmd == "cambiar-claves-demo":
        cambiar_claves_demo()
    elif a.cmd == "registrar-aviso":
        registrar_aviso(a.version, a.archivo, a.url, a.prueba)
    elif a.cmd == "agregar-seccion":
        agregar_seccion(a.numero, a.municipio)
    elif a.cmd == "importar-secciones":
        importar_secciones(a.archivo)
    else:
        crear_admin(a.espacio, a.organizacion, a.nombre, a.correo)
    return 0


if __name__ == "__main__":
    sys.exit(main())
