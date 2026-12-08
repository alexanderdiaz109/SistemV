# Pendientes y plan de pruebas

Guía para el compañero que va a probar el sistema. Estado al 2026-12-08 (commit `cb4dd5e` o posterior).
La lista detallada de cambios por hacer vive en [`mejoras.md`](../mejoras.md); aquí está lo que hay que **probar** y lo que **falta**.

## Reglas antes de empezar

- **Solo datos ficticios.** No captures credenciales ni datos reales de nadie hasta cumplir la lista "Antes de usar datos reales" de [`DESPLIEGUE.md`](DESPLIEGUE.md).
- **Nunca subas el `.env` a Git** ni lo pegues en chats. Cada quien genera el suyo con `scripts/generar_env.py`.
- **No abras puertos al exterior** ni cambies `WEB_BIND`. Para probar desde el celular usa el túnel.
- Las contraseñas que imprimen `cambiar-claves-demo` y `crear-admin` salen **una sola vez**: guárdalas en tu gestor de contraseñas.
- Al reportar fallos de la lectura de la credencial, **no mandes la foto ni los datos**: di qué campo leyó mal y cómo (ejemplo: "leyó una O en vez de 0 en la CURP").

## Qué hay hecho (resumen)

| Área | Estado |
|---|---|
| Seguridad del backend | Límite de intentos de login (5 fallos → 15 min), rol y usuario activo verificados en cada petición, CORS acotado, el backend no arranca en prod con llaves de desarrollo, contenedor sin root |
| Base de datos | Parche de `ops.cancelar_persona` (ARCO); catálogo de 106 municipios de Yucatán cargado siempre |
| Lectura de credencial | OCR dentro del teléfono (tesseract.js), validación clave de elector / CURP / dígito verificador, datos dudosos en amarillo, revisión obligatoria |
| Interfaz | Menú lateral, ajustes de tamaños para celular, tablas con desplazamiento lateral |
| Despliegue | `docker-compose.prod.yml` + Caddy + túnel de Cloudflare; scripts `generar_env.py` y `admin_tools.py` |

**Ya probado por Alexander (2026-12-08):** construcción de las imágenes en Docker, arranque en modo prod (`/health` → `{"status":"ok","env":"prod"}`), túnel HTTPS, cambio de claves de demostración, base limpia sin datos de demostración, creación de administrador y alta de sección. Las 9 pruebas de `npm run test:ocr` pasan y `npm ci && npm run build` pasa dentro de Docker.

## Preparación

Requisitos: Git, Docker Desktop encendido. Node 22+ y Python 3.12+ solo para las pruebas automáticas (sin Python, los scripts se pueden correr en contenedor; ver abajo).

```bash
git pull
python scripts/generar_env.py                       # crea tu .env (no imprime secretos)
docker compose -f docker-compose.prod.yml up -d --build
```

**Sin Python en Windows**, usa estos equivalentes (desde la carpeta del proyecto, en PowerShell):

```powershell
docker run --rm -v "${PWD}:/w" -w /w python:3.13-slim python scripts/generar_env.py
docker run --rm -v //var/run/docker.sock:/var/run/docker.sock -v "${PWD}:/w" -w /w docker:cli sh -c "apk add -q --no-cache python3 >/dev/null && python3 scripts/admin_tools.py cambiar-claves-demo"
```
(Cambia `cambiar-claves-demo` por el subcomando que necesites: `crear-admin …`, `agregar-seccion …`, `importar-secciones …`.)

## Plan de pruebas

Marca cada casilla y anota el resultado. Si algo falla, anota los pasos exactos para repetirlo y el mensaje que salió.

### 1. Pruebas automáticas

- [ ] Backend, sin base: en `backend/`, `python -m venv .venv`, `.venv\Scripts\pip install -r requirements.txt`, `.venv\Scripts\pytest.exe -v` → todo en verde.
- [ ] Backend contra PostgreSQL real (con el `docker-compose.yml` de desarrollo levantado): `$env:TEST_POSTGRES="1"; .venv\Scripts\pytest.exe -v`.
- [ ] Frontend: en `frontend/`, `npm ci`, `npm run build` y `npm run test:ocr` → 9 pruebas pasan.

### 2. Despliegue con datos de demostración (Modo A de `DESPLIEGUE.md`)

- [ ] `http://localhost:8080/health` responde `{"status":"ok","env":"prod"}`.
- [ ] `admin_tools.py cambiar-claves-demo` imprime una contraseña por usuario; con `Demo1234!` ya **no** se puede entrar.
- [ ] Túnel: `docker compose -f docker-compose.prod.yml --profile tunel up -d` y la dirección `https://….trycloudflare.com` abre el login.
- [ ] Al terminar: `docker compose -f docker-compose.prod.yml --profile tunel stop tunel`.

### 3. Seguridad

- [ ] 5 contraseñas incorrectas seguidas con el mismo correo → el 6.º intento responde "demasiados intentos" (429). Se libera a los 15 min o reiniciando el backend.
- [ ] Desactivar a un usuario desde Usuarios → su sesión abierta deja de funcionar en la siguiente acción.
- [ ] Un capturista no puede abrir la pantalla de Usuarios ni cancelar personas (ARCO), ni llamar esos endpoints.
- [ ] En Personas, cancelación ARCO (con motivo) de una persona ficticia → queda anonimizada y no da error de `gen_random_bytes`.
- [ ] En el navegador (F12 → Consola) no hay errores de CSP en ninguna pantalla.

### 4. Celular real (lo más importante)

Entrar por la dirección `https://` del túnel (con `http://` la cámara no funciona).

- [ ] Iniciar sesión y "Agregar a pantalla de inicio" (instalar la app).
- [ ] Crear un evento de hoy.
- [ ] Captura: tomar foto del frente (y del reverso) de una credencial **de prueba**, leer datos, revisar, marcar consentimiento y registrar.
- [ ] Captura **sin conexión** (modo avión): registrar, volver a conectar y comprobar que se sincroniza.
- [ ] Tamaños: nada se corta, los botones se pueden pulsar con el dedo, las tablas se desplazan de lado.
- [ ] Probar en al menos un Android y un iPhone si es posible.

**Tabla para reportar la lectura** (una fila por foto; sin datos reales):

| Teléfono / luz | Clave de elector | CURP | Nombre | Fecha nac. | Sección | Vigencia | Notas |
|---|---|---|---|---|---|---|---|
| ej. Moto G, interior | bien | amarillo | mal: "JOSF" | bien | bien | bien | reflejo del holograma |

### 5. Base limpia (sin datos de demostración)

Sigue "Quitar los datos de demostración" de `DESPLIEGUE.md` (`SEED_DEV=false`, `down -v`, `up -d --build`).

- [ ] Las dos bases quedan con 0 usuarios y 106 municipios.
- [ ] `crear-admin` crea al administrador y se puede entrar.
- [ ] Registrar a alguien de una sección que **no** está dada de alta → mensaje "La sección N no existe en el catálogo".
- [ ] Tras `agregar-seccion --numero N --municipio XXX`, el registro funciona.

## Lo que falta construir (de `mejoras.md`)

Prioridad sugerida:

1. **Afinar la lectura de la credencial** con los resultados de la prueba en celular (sección 4).
2. **Catálogo oficial de secciones** (CSV del INE) con `importar-secciones`, y **cartografía** (polígonos) con el importador del backend. Sin polígonos el mapa sale vacío.
3. **Decidir:** ¿al capturar se puede dar de alta una sección desconocida, o solo el administrador? (hoy solo el administrador).
4. **Interfaz:** botón para mostrar/ocultar contraseña en el login; aprovechar todo el ancho en monitores grandes; centrar y hacer zoom automático en el mapa.
5. **Respaldos automáticos** cifrados y prueba de restauración.
6. **Seguridad para datos reales:** llaves en un gestor de secretos, límite de intentos en la base o Redis (hoy en memoria), bloqueo de pantalla obligatorio en los teléfonos, `CORS_ORIGINS` con el dominio real.
7. **Datos:** resultados históricos (IEPAC/INE), catálogo oficial de partidos (hoy A, B, C ficticios), proveedor de mosaicos del mapa para producción.
8. **Antes de cualquier dato real:** revisión legal (aviso de privacidad, base legal, uso del padrón) y servidor propio con dominio, nunca el túnel.

## Cómo reportar

Para cada fallo: qué hiciste (pasos), qué esperabas, qué pasó, en qué equipo/navegador, y una captura de pantalla **sin datos reales**. Anota los cambios nuevos en `mejoras.md` con su plantilla.
