"""Crea el archivo .env con llaves y contraseñas aleatorias nuevas.

Uso:
  python scripts/generar_env.py                      # prueba con túnel (datos ficticios)
  python scripts/generar_env.py --dominio app.midominio.mx --sin-datos-demo   # servidor real

No imprime ningún secreto. El .env queda solo con permisos del dueño y nunca se sube a Git.
Si no tienes Python:  docker run --rm -v "${PWD}:/w" -w /w python:3.13-slim python scripts/generar_env.py
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import secrets
import sys
from pathlib import Path


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--dominio", help="Dominio real (ej. app.midominio.mx). Sin esto se asume túnel/HTTP local.")
    p.add_argument("--sin-datos-demo", action="store_true", help="No cargar los datos ficticios de demostración.")
    p.add_argument("--forzar", action="store_true", help="Sobrescribir un .env existente (¡las llaves viejas se pierden!).")
    p.add_argument("--destino", default=".env")
    a = p.parse_args()

    destino = Path(a.destino)
    if destino.exists() and not a.forzar:
        print(f"Ya existe {destino}. No lo toco: si lo sobrescribes pierdes la llave que descifra los datos guardados.", file=sys.stderr)
        print("Si de verdad quieres uno nuevo (solo es seguro con datos ficticios), usa --forzar.", file=sys.stderr)
        return 1

    servidor = bool(a.dominio)
    valores = {
        "POSTGRES_PASSWORD": secrets.token_hex(24),
        "VOT_APP_PASSWORD": secrets.token_hex(24),
        "JWT_SECRET": secrets.token_urlsafe(48),
        "AES_KEY_B64": base64.b64encode(secrets.token_bytes(32)).decode("ascii"),
        "HMAC_PEPPER_B64": base64.b64encode(secrets.token_bytes(32)).decode("ascii"),
        "SEED_DEV": "false" if a.sin_datos_demo else "true",
        "SITE_ADDRESS": a.dominio if servidor else ":80",
        "CORS_ORIGINS": json.dumps([f"https://{a.dominio}"] if servidor else ["https://app.ejemplo.mx"]),
        "WEB_BIND": "0.0.0.0" if servidor else "127.0.0.1",
        "WEB_HTTP_PORT": "80" if servidor else "8080",
        "WEB_HTTPS_PORT": "443" if servidor else "8443",
    }
    cuerpo = "# Generado por scripts/generar_env.py. NO subir a Git. Respáldalo en un lugar seguro:\n"
    cuerpo += "# sin AES_KEY_B64 los datos cifrados de las credenciales no se pueden recuperar.\n"
    cuerpo += "".join(f"{k}={v}\n" for k, v in valores.items())

    fd = os.open(destino, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
        f.write(cuerpo)
    print(f"Listo: {destino} creado con llaves nuevas ({'servidor: ' + a.dominio if servidor else 'prueba con túnel'}).")
    print("Respalda ese archivo fuera del proyecto. No lo pegues en chats ni lo subas a Git.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
