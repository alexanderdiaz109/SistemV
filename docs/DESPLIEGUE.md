# Despliegue de SistemV

Dos modos, con los mismos archivos:

| Modo | Para qué | HTTPS | Datos |
|---|---|---|---|
| **A. Túnel** | Probar hoy en tu celular desde tu laptop | Lo pone Cloudflare (dirección temporal) | Solo ficticios |
| **B. Servidor** | Uso continuo en un VPS con dominio propio | Lo consigue Caddy solo | Ficticios primero; reales solo tras la lista del final |

La cámara del celular **solo funciona con HTTPS**. Por eso no basta con abrir `http://IP-de-tu-laptop:5173`.

Qué hay en el despliegue: `docker-compose.prod.yml` levanta Postgres (sin puertos públicos), el backend (sin puertos públicos) y Caddy (`web`), que sirve el frontend y reenvía `/api` al backend. El túnel es un servicio opcional.

## Requisitos
- Docker Desktop (Windows/Mac) o Docker Engine (Linux), encendido.
- Node 22 y `npm ci` en `frontend/` si vas a correr el frontend sin Docker (instala el motor de lectura).
- Python 3 para los scripts de `scripts/`. Si no lo tienes: `docker run --rm -v "${PWD}:/w" -w /w python:3.13-slim python scripts/generar_env.py`

## Modo A: prueba con túnel (datos ficticios)

Desde la carpeta del proyecto:

```bash
# 1) Crear el .env con llaves nuevas (no imprime secretos; no se sube a Git)
python scripts/generar_env.py

# 2) Levantar todo (la primera vez tarda unos minutos en compilar)
docker compose -f docker-compose.prod.yml up -d --build

# 3) Cambiar las contraseñas de demostración (Demo1234! es pública en el repositorio)
python scripts/admin_tools.py cambiar-claves-demo
#    -> imprime una contraseña distinta por usuario, UNA sola vez. Guárdalas.

# 4) Abrir el túnel y ver la dirección pública
docker compose -f docker-compose.prod.yml --profile tunel up -d
docker compose -f docker-compose.prod.yml logs tunel | grep trycloudflare.com
```

Abre esa dirección `https://….trycloudflare.com` en el celular, inicia sesión, instala la app ("Agregar a pantalla de inicio") y prueba la captura con la cámara.

**Al terminar la prueba, apaga el túnel:** `docker compose -f docker-compose.prod.yml --profile tunel stop tunel`. Mientras está encendido, cualquiera con la dirección ve la pantalla de login. La dirección cambia cada vez que se reinicia.

Comprobación rápida en tu laptop: `http://localhost:8080/health` debe responder `{"status":"ok","env":"prod"}`.

## Modo B: servidor propio con dominio

1. Contrata un VPS (Ubuntu 24.04, 2 GB de RAM mínimo) y apunta un registro DNS `A` de tu dominio (ej. `app.midominio.mx`) a su IP.
2. En el servidor: instala Docker, abre solo los puertos 22, 80 y 443 (`ufw allow 22,80,443/tcp && ufw enable`) y clona el repositorio.
3. Crea el `.env` para ese dominio:
   ```bash
   python3 scripts/generar_env.py --dominio app.midominio.mx            # con datos de demostración
   python3 scripts/generar_env.py --dominio app.midominio.mx --sin-datos-demo   # base vacía
   ```
4. `docker compose -f docker-compose.prod.yml up -d --build`. Caddy obtiene el certificado solo (el DNS debe estar ya apuntando).
5. Con datos de demostración: `python3 scripts/admin_tools.py cambiar-claves-demo`. Con base vacía, crea el primer administrador:
   ```bash
   python3 scripts/admin_tools.py crear-admin --espacio campana --organizacion "Nombre de la campaña" --nombre "Nombre Apellido" --correo persona@dominio.mx
   ```
   (repite con `--espacio gobierno` si usarás ese espacio). La contraseña se muestra una sola vez.

## Quitar los datos de demostración y usar datos reales

La base de demostración trae usuarios `@ejemplo.mx`, eventos y asistentes inventados, y secciones con ubicaciones de mentira. Para empezar limpio:

1. En el `.env` pon `SEED_DEV=false`.
2. Recrea las bases vacías (**esto borra todos los datos**): `docker compose -f docker-compose.prod.yml down -v` y luego `docker compose -f docker-compose.prod.yml up -d --build`.
3. Los 106 municipios de Yucatán ya se cargan solos (es un catálogo público).
4. Carga las **secciones**. Sin ellas, registrar a alguien falla con "La sección N no existe en el catálogo":
   - Catálogo completo: un CSV con las columnas `seccion,municipio` (municipio = clave INEGI, ej. `050` o `31050`), tomado del catálogo oficial de secciones del INE:
     `python scripts/admin_tools.py importar-secciones --archivo secciones.csv`
   - Solo para probar con tu propia credencial: `python scripts/admin_tools.py agregar-seccion --numero 456 --municipio 050`
5. Crea el primer administrador: `python scripts/admin_tools.py crear-admin --espacio campana --organizacion "Nombre" --nombre "Nombre Apellido" --correo persona@dominio.mx`
6. Los eventos se crean desde la app (no hay eventos de ejemplo).
7. Los polígonos del mapa salen de la cartografía electoral del INE, con el importador del backend (`python -m app.importar_datos --workspace ambas --secciones archivo.geojson`; ver `backend/README.md`). Sin ellos el mapa se ve vacío, pero la captura y las estadísticas funcionan.

## Cómo funciona la lectura de la credencial

- Se toma una foto del frente (y, opcionalmente, del reverso). El texto se lee **dentro del teléfono**; las fotos no se envían a ningún servidor.
- El motor de lectura pesa unos 15 MB: se descarga la primera vez que se abre la captura con conexión y queda guardado para usarlo sin red.
- Nunca se registra a ciegas: la pantalla de revisión pide confirmar cada dato, y marca en amarillo los que no pasaron las validaciones (formato, fecha, coincidencia entre clave de elector y CURP, dígito verificador de la CURP).
- Para leer mejor: buena luz, sin reflejos del holograma, credencial completa y recta dentro del marco.
- Se probó con credenciales de prueba generadas, no con credenciales reales: la exactitud con fotos reales de teléfono hay que medirla y afinarla en campo.
- Si cambias la versión del motor, sube el nombre de la caché en `frontend/public/sw.js`.

## Operación diaria

| Tarea | Comando |
|---|---|
| Ver estado | `docker compose -f docker-compose.prod.yml ps` |
| Ver errores del backend | `docker compose -f docker-compose.prod.yml logs --tail 100 backend` |
| Actualizar a una versión nueva | `git pull` y `docker compose -f docker-compose.prod.yml up -d --build` |
| Respaldar una base | `docker compose -f docker-compose.prod.yml exec -T postgres pg_dump -U postgres -Fc vot_campana -f /tmp/campana.dump` y luego `docker compose -f docker-compose.prod.yml cp postgres:/tmp/campana.dump ./respaldos/` |
| Apagar todo (conserva datos) | `docker compose -f docker-compose.prod.yml down` |
| Borrar todo, **incluidos los datos** | `docker compose -f docker-compose.prod.yml down -v` |

Respalda también el `.env` (fuera del proyecto): sin `AES_KEY_B64` los datos cifrados de las credenciales no se pueden recuperar.
Los esquemas de `db/schema` se aplican solo cuando la base se crea por primera vez; un cambio de esquema en una base con datos requiere una migración (Alembic), no basta con reconstruir.

## Si algo falla
- **"Falta … en .env"** al levantar: no existe el `.env`; corre `scripts/generar_env.py`.
- **El backend se reinicia en bucle:** `logs backend`. Un error de configuración dice exactamente qué variable falta o es insegura.
- **No abre la cámara en el celular:** estás entrando por `http://`; usa la dirección `https://`.
- **Login bloqueado (429):** demasiados intentos; espera 15 minutos o reinicia el backend (el conteo vive en memoria).
- **Cambié el esquema y no se refleja:** la base ya existía; con datos ficticios, `down -v` y `up -d --build`.

## Antes de usar datos reales (lista obligatoria)
- Revisión legal del aviso de privacidad, la base legal y el uso del padrón con tu abogado electoral.
- Servidor propio con dominio, nunca el túnel. Llaves en un gestor de secretos (hoy viven en el `.env`).
- Base sin datos de demostración y sin los usuarios `@ejemplo.mx`.
- Respaldos automáticos probados y cifrados.
- Bloqueo de pantalla obligatorio en los teléfonos del personal (la cola sin conexión guarda datos cifrados en el aparato).
- Límite de intentos: hoy es por proceso; con más de un servidor hay que moverlo a la base o a Redis.
