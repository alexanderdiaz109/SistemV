# SistemV (Vot) — Guía completa de implementación, arquitectura y operación

> **Nota para el equipo:** Este documento detalla de forma puntual **todo lo que se construyó** sobre el prototipo inicial del repositorio, **qué herramientas y decisiones técnicas se usaron, por qué se hicieron así, cómo correr y probar cada parte, y qué queda pendiente**.
> Los archivos originales del proyecto ([`README.md`](README.md), [`frontend/README.md`](frontend/README.md) y [`docs/DOCUMENTACION.md`](docs/DOCUMENTACION.md)) se conservaron intactos.

---

## Índice

1. [Estado actual y resumen en Git](#1-estado-actual-y-resumen-en-git)
2. [Arquitectura general implementada](#2-arquitectura-general-implementada)
3. [Detalle de lo implementado en Base de Datos (`db/`)](#3-detalle-de-lo-implementado-en-base-de-datos-db)
4. [Detalle de lo implementado en Backend (`backend/`)](#4-detalle-de-lo-implementado-en-backend-backend)
5. [Detalle de lo implementado en Frontend (`frontend/`)](#5-detalle-de-lo-implementado-en-frontend-frontend)
6. [Migraciones (Alembic) e Importador de Yucatán (`GeoJSON` / `CSV`)](#6-migraciones-alembic-e-importador-de-yucatán-geojson--csv)
7. [Por qué se diseñó así (decisiones técnicas clave)](#7-por-qué-se-diseñó-así-decisiones-técnicas-clave)
8. [Guía paso a paso para levantar, probar y operar](#8-guía-paso-a-paso-para-levantar-probar-y-operar)
9. [Estado real de pruebas y verificaciones](#9-estado-real-de-pruebas-y-verificaciones)
10. [Qué falta y qué sigue](#10-qué-falta-y-qué-sigue)

---

## 1. Estado actual y resumen en Git

- **Rama:** todo se trabajó y subió directamente sobre `main` (`origin/main`) sin abrir rama separada para Pull Request. Si a partir de ahora prefieren trabajar con PRs, basta crear ramas `feature/...` desde `main`.
- **Qué había originalmente en `main`:**
  - `docs/DOCUMENTACION.md`: especificación técnica, marco legal, reglas de negocio y esquema SQL diseñado.
  - `frontend/`: prototipo visual en React + TypeScript + Vite usando datos ficticios en memoria (`src/data/mock.ts`).
  - No existía todavía carpeta `db/`, `backend/`, `docker-compose.yml` ni conexión real entre frontend y API.
- **Qué se construyó y conectó:**
  1. Extracción y puesta en marcha del esquema **PostgreSQL 16 + PostGIS 3.4** con dos bases aisladas (`vot_campana` y `vot_gobierno`), autenticación aislada (`05_auth.sql`) y datos semilla de desarrollo.
  2. **Backend completo en FastAPI** (`/api/v1`) con autenticación Argon2id + JWT/refresh rotatorio, cifrado AES-256-GCM + blind index HMAC-SHA256, aislamiento RLS por transacción, mapeo SQLSTATE → HTTP y sincronización por lotes (`/sync`).
  3. **Conexión completa del Frontend** a la API real (login por espacio, renovación automática de token, CRUD/edición/cancelación de eventos, captura con cola offline en **IndexedDB cifrado + PWA**, atención de alertas, etiquetado con base legal, cancelación ARCO, gestión de dispositivos, mapa GeoJSON con polígonos y umbral de privacidad `< 5`, y registro de visitas a secciones).
  4. **Corrección de bugs detectados en vivo:** desborde del cuadro `"Reforzar"` en `Scatter.tsx` cuando había `0` asistentes, y conexión de `ops.visitas_seccion` para que la cobertura realmente avance.
  5. **Herramientas operativas:** `docker-compose.yml`, migraciones con **Alembic**, importador CLI para GeoJSON oficial del INE y CSV de resultados IEPAC/INE, y suite de pruebas unitarias + pruebas de integración reales para PostgreSQL.

---

## 2. Arquitectura general implementada

```text
  Navegador / Celular (React 19 + Vite + PWA + IndexedDB cifrado AES-GCM)
     │
     │  En dev: Proxy Vite (/api -> http://127.0.0.1:8000)
     │  Authorization: Bearer <access_token JWT>  (incluye workspace: campana | gobierno)
     ▼
  API REST FastAPI (/api/v1)
     ├─ Valida JWT, rol y permiso del endpoint (require_permiso)
     ├─ Cifra clave_elector y CURP (AES-256-GCM) + calcula blind hash (HMAC-SHA256)
     ├─ Elige pool de BD según workspace (campana y gobierno nunca comparten pool)
     └─ Abre transacción con rol sin privilegios (vot_app IN ROLE vot_api, NOBYPASSRLS)
        y fija contexto local a la transacción (is_local=true):
          SELECT set_config('app.organizacion_id', '<uuid>', true),
                 set_config('app.usuario_id',      '<uuid>', true),
                 set_config('app.rol',             '<rol>',  true);
            │
            ├──► PostgreSQL 16 + PostGIS: vot_campana   (espacio = 'campana')
            └──► PostgreSQL 16 + PostGIS: vot_gobierno  (espacio = 'gobierno')
```

---

## 3. Detalle de lo implementado en Base de Datos (`db/`)

### 3.1 Esquemas SQL (`db/schema/`)

Se materializaron los 5 scripts especificados en `docs/DOCUMENTACION.md` y se añadió `05_auth.sql` para soportar autenticación propia en FastAPI sin contaminar `app.usuarios`:

| Archivo | Contenido y función |
|---|---|
| [`db/schema/00_base.sql`](db/schema/00_base.sql) | Extensiones `postgis`, `pgcrypto`, `citext`, `pg_trgm`; esquemas `catalogo`, `geo`, `electoral`, `app`, `ops`, `audit`; y todos los tipos `ENUM` (`rol_usuario`, `espacio`, `valor_evento`, `etiqueta_afinidad`, `metodo_captura`, `metodo_consentimiento`, `tipo_alerta`, `nivel_alerta`, `tipo_distrito`, `tipo_eleccion`). |
| [`db/schema/01_referencia.sql`](db/schema/01_referencia.sql) | Tablas públicas: `catalogo.partidos`, `geo.municipios`, `geo.distritos`, `geo.secciones` (con `centroide` generado automáticamente vía `ST_PointOnSurface(geom)`), `geo.manzanas`, `electoral.elecciones`, `electoral.resultados_seccion`, `electoral.participacion_seccion`, vista materializada `electoral.mv_ganador_seccion` y vista `electoral.v_resultado_anterior`. |
| [`db/schema/02_app.sql`](db/schema/02_app.sql) | `app.instancia` (fila única que identifica `'campana'` vs `'gobierno'` y `zona_horaria = 'America/Merida'`), `app.organizaciones`, `app.usuarios`, `app.permisos`, `app.rol_permisos`, `app.dispositivos`, `app.avisos_privacidad`, `app.parametros`, y las funciones de lectura de contexto (`org_actual()`, `usuario_actual()`, `rol_actual()`, `tiene_permiso()`, `hoy_local()`). |
| [`db/schema/03_ops.sql`](db/schema/03_ops.sql) | Tablas operativas multi-inquilino con claves foráneas compuestas `(id, organizacion_id)`: `eventos`, `personas`, `consentimientos`, `asistencias`, `etiquetas_persona`, `alertas`, `visitas_seccion`, `pesos_valor_evento`. Triggers de fechas válidas (`fn_evento_fecha_valida`), captura en el día del evento según `capturado_en` (`fn_asistencia_valida`), alerta automática si se registra alguien etiquetado como `contrario` (`fn_alerta_persona_etiquetada`) y semilla de parámetros por organización (`fn_semilla_organizacion`). Funciones `SECURITY DEFINER`: `registrar_asistencia()`, `listar_registrados_evento()`, `cancelar_persona()`. Vistas `security_invoker = true`: `v_aforo_evento`, `v_registros_por_dia`, `v_registros_por_valor`, `v_cobertura_municipio`, `v_seccion_resumen`, `v_afinidad_persona`. |
| [`db/schema/04_seguridad.sql`](db/schema/04_seguridad.sql) | Inserta la matriz de permisos idéntica al frontend; crea `audit.bitacora` de solo anexar (el trigger `audit.fn_registrar()` excluye explícitamente `clave_elector_cifrada`, `clave_elector_hash`, `curp_cifrada`, `curp_hash`, y `audit.fn_inmutable()` bloquea `UPDATE`/`DELETE`); crea los roles `vot_api` y `vot_lectura` (`NOBYPASSRLS`); habilita RLS y políticas de aislamiento por `organizacion_id` + políticas restrictivas por rol (`capturista` solo ve eventos de hoy y 0 filas en `personas`/`etiquetas`/`alertas`). |
| [`db/schema/05_auth.sql`](db/schema/05_auth.sql) | **Nuevo respecto al doc base:** crea `app.credenciales` (hashes Argon2id) y `app.refresh_tokens` (hashes SHA-256 con revocación y expiración). Se revoca todo acceso directo (`REVOKE ALL ... FROM PUBLIC, vot_api, vot_lectura`). La API interactúa únicamente vía funciones `SECURITY DEFINER`: `autenticar_por_correo`, `obtener_usuario_sesion`, `registrar_ultimo_acceso`, `establecer_password`, `guardar_refresh_token`, `consumir_refresh_token` y `revocar_refresh_token`. |

### 3.2 Inicialización en Docker y Seed de Desarrollo

- [`db/init/01_init.sh`](db/init/01_init.sh) *(forzado a fin de línea `LF` vía [`.gitattributes`](.gitattributes) para que funcione al clonar en Windows)*:
  - Crea el usuario de aplicación `vot_app` (sin superusuario ni `BYPASSRLS`).
  - Crea las dos bases de datos aisladas: `vot_campana` y `vot_gobierno`.
  - Ejecuta `00_base.sql` … `05_auth.sql` en cada base, inserta `app.instancia`, otorga `GRANT vot_api TO vot_app`, y si `SEED_DEV=true`, corre `seed_dev.sql`.
- [`db/seed_dev.sql`](db/seed_dev.sql):
  - 3 partidos ficticios (`A`, `B`, `C`).
  - 7 municipios de Yucatán (`050` Mérida, `059` Progreso, `102` Valladolid, `096` Tizimín, `089` Ticul, `040` Izamal, `052` Motul).
  - 13 secciones electorales de muestra (`101–105`, `201–202`, `301–302`, `401`, `501`, `601`, `701`) con polígonos PostGIS alrededor de sus municipios reales.
  - Elección ficticia `2024 ayuntamiento` + resultados + `REFRESH MATERIALIZED VIEW electoral.mv_ganador_seccion`.
  - Aviso de privacidad `v1.0`.
  - 1 organización demo por espacio (`Campaña Yucatán Demo` / `Gobierno Yucatán Demo`), 3 usuarios (`admin@ejemplo.mx`, `coord.centro@ejemplo.mx`, `cap01@ejemplo.mx`, clave `Demo1234!`) y 2 eventos (uno de hoy y uno en 3 días).

---

## 4. Detalle de lo implementado en Backend (`backend/`)

### 4.1 Stack y archivos principales

| Archivo | Responsabilidad |
|---|---|
| [`backend/requirements.txt`](backend/requirements.txt) | `fastapi`, `uvicorn[standard]`, `pydantic-settings`, `psycopg[binary]`, `psycopg-pool`, `cryptography`, `argon2-cffi`, `PyJWT`, `alembic`, `pytest`, `httpx`. |
| [`backend/Dockerfile`](backend/Dockerfile) | Imagen `python:3.13-slim` ejecutando `uvicorn app.main:app --host 0.0.0.0 --port 8000`. |
| [`backend/.env.example`](backend/.env.example) | Plantilla de variables de entorno para desarrollo local (nunca subir `.env`). |
| [`backend/app/config.py`](backend/app/config.py) | `Settings` con `pydantic-settings`. Valida longitudes de `AES_KEY_B64` (32 bytes) y `HMAC_PEPPER_B64` (>=16 bytes), y **lanza error al arrancar si `APP_ENV` es `staging` o `prod` con secretos por defecto de `dev`**. |
| [`backend/app/crypto.py`](backend/app/crypto.py) | `CipherService`: cifrado autenticado **AES-256-GCM** con nonce aleatorio de 12 bytes por operación y soporte de rotación (`version_cifrado`); `blind_hash()` con **HMAC-SHA256** para detectar duplicados sin descifrar; `hash_refresh_token()` con SHA-256; y validadores Python equivalentes al frontend (`valida_clave_elector`, `valida_curp`, `valida_vigencia` en zona `America/Merida`). |
| [`backend/app/db.py`](backend/app/db.py) | `DatabaseManager`: abre un `AsyncConnectionPool` independiente para `campana` y otro para `gobierno`. Provee `anon_tx(workspace)` (login/refresh) y `tx_context(workspace, org_id, user_id, rol)` que fija `set_config(..., true)` en cada transacción. Incluye `map_pg_error()` con el mapeo exacto de `docs/DOCUMENTACION.md` §9 (`23505`→`409`, `23514`→`403`/`422`, `42501`→`403`, `P0002`→`404`, `23503`→`422`, `28000`→`401`). |
| [`backend/app/auth.py`](backend/app/auth.py) | Hashing/verificación **Argon2id**, generación y decodificación de `access_token` JWT (15 min por defecto, incluye `sub`, `org`, `rol`, `ws`, `name`, `email`), generación de `refresh_token` opaco, matriz `PERMISOS_POR_ROL` y dependencias `get_current_user` / `require_permiso`. |
| [`backend/app/schemas.py`](backend/app/schemas.py) | Modelos Pydantic v2 de entrada/salida y validadores de credencial INE/CURP/vigencia. |
| [`backend/app/main.py`](backend/app/main.py) | `create_app()` inyectable para pruebas, CORS configurable, `/health` y manejador uniforme de errores `{ "codigo", "mensaje" }`. |

### 4.2 Catálogo completo de endpoints (`/api/v1`)

| Router | Método y ruta | Permiso | Qué hace en BD / detalles |
|---|---|---|---|
| [`routers/auth.py`](backend/app/routers/auth.py) | `POST /auth/login` | Público | Verifica Argon2id vía `app.autenticar_por_correo()`, guarda refresh token hasheado (`app.guardar_refresh_token()`), registra `ultimo_acceso` y emite JWT para `campana` o `gobierno`. |
| [`routers/auth.py`](backend/app/routers/auth.py) | `POST /auth/refresh` | Público | Consume el refresh token de un solo uso (`app.consumir_refresh_token()`), valida que el usuario siga activo y rota a un nuevo par access + refresh. |
| [`routers/auth.py`](backend/app/routers/auth.py) | `POST /auth/logout` | Público | Revoca el refresh token (`app.revocar_refresh_token()`). |
| [`routers/auth.py`](backend/app/routers/auth.py) | `GET /yo` | Autenticado | Devuelve identidad, `organizacion_id`, `rol`, `workspace` y lista de `permisos`. |
| [`routers/eventos.py`](backend/app/routers/eventos.py) | `GET /eventos` | `eventos:capturar` | Lista eventos filtrables por `desde`, `hasta`, `valor` con conteo `ops.v_aforo_evento` (RLS limita al `capturista` a ver solo eventos de hoy). |
| [`routers/eventos.py`](backend/app/routers/eventos.py) | `GET /eventos/{id}` | `eventos:capturar` | Detalle de evento individual (`404` si no existe o está fuera de alcance por RLS). |
| [`routers/eventos.py`](backend/app/routers/eventos.py) | `POST /eventos` | `eventos:crear` | Resuelve `seccion` (número → `seccion_id` y `municipio_id`) o `municipio` por nombre, inserta en `ops.eventos` (trigger rechaza fechas pasadas) y si es de hoy con sección registra visita en `ops.visitas_seccion`. |
| [`routers/eventos.py`](backend/app/routers/eventos.py) | `PATCH /eventos/{id}` | `eventos:crear` | Edita campos, reprograma, cambia ubicación o cancela/reactiva (`cancelar: true/false`) y actualiza visita si aplica. |
| [`routers/eventos.py`](backend/app/routers/eventos.py) | `GET /eventos/{id}/asistencias` | `eventos:capturar` | Llama `ops.listar_registrados_evento()` (devuelve solo nombre, últimos 4 de clave, sección y hora). |
| [`routers/eventos.py`](backend/app/routers/eventos.py) | `POST /eventos/{id}/asistencias` | `eventos:capturar` | Cifra `clave_elector` y `curp`, calcula HMAC-SHA256, llama `ops.registrar_asistencia()` (idempotente por `op_id`) y registra visita automática en `ops.visitas_seccion`. |
| [`routers/sync.py`](backend/app/routers/sync.py) | `POST /sync` | `eventos:capturar` | Procesa lotes de capturas offline (`1..200`) usando un `SAVEPOINT` por elemento: si una captura falla (ej. duplicado `409`), hace `ROLLBACK TO SAVEPOINT` y continúa con el resto devolviendo el resultado individual por `op_id`. |
| [`routers/personas.py`](backend/app/routers/personas.py) | `GET /personas` | `personas` | Busca por nombre (`ILIKE`), sección y etiqueta, uniendo `ops.v_afinidad_persona` y `ops.etiquetas_persona` vigente (omite canceladas `eliminada_en IS NOT NULL`). |
| [`routers/personas.py`](backend/app/routers/personas.py) | `GET /personas/{id}` | `personas` | Detalle con historial de eventos a los que asistió, afinidad y etiqueta vigente. |
| [`routers/personas.py`](backend/app/routers/personas.py) | `PUT /personas/{id}/etiqueta` | `etiquetar` | Cierra la etiqueta vigente anterior (`retirada_en = now()`) e inserta nueva etiqueta con `base_legal` obligatoria conservando historial. |
| [`routers/personas.py`](backend/app/routers/personas.py) | `DELETE /personas/{id}` | `usuarios` | Ejecuta `ops.cancelar_persona(id, motivo)` (derecho de cancelación ARCO: anonimiza nombre/cifrados/hashes y revoca consentimientos conservando conteos). |
| [`routers/mapa.py`](backend/app/routers/mapa.py) | `GET /secciones` | `mapa` | Consulta `ops.v_seccion_resumen` + centroide (`ST_Y`/`ST_X`) + ganador histórico. |
| [`routers/mapa.py`](backend/app/routers/mapa.py) | `GET /secciones/{numero}` | `mapa` | Resumen de una sección específica. |
| [`routers/mapa.py`](backend/app/routers/mapa.py) | `POST /secciones/{numero}/visita` | `eventos:crear` | Registra visita de recorrido/manual en `ops.visitas_seccion` (`ON CONFLICT DO UPDATE`). |
| [`routers/mapa.py`](backend/app/routers/mapa.py) | `GET /mapa/geojson` | `mapa` | Genera `FeatureCollection` usando `ST_AsGeoJSON(coalesce(s.geom, s.centroide))` para pintar polígonos reales en Leaflet. |
| [`routers/panel.py`](backend/app/routers/panel.py) | `GET /panel/resumen` | `dashboard` | Totales rápidos (eventos activos, hoy, asistencias, personas, alertas pendientes). |
| [`routers/panel.py`](backend/app/routers/panel.py) | `GET /panel/serie` | `dashboard` | Serie diaria continua (por defecto 14 días) usando `generate_series` para rellenar días sin registros con `0`. |
| [`routers/panel.py`](backend/app/routers/panel.py) | `GET /alertas` | `dashboard` | Lista alertas de la organización (`solo_pendientes` opcional). |
| [`routers/panel.py`](backend/app/routers/panel.py) | `POST /alertas/{id}/atender` | `dashboard` | Marca `atendida_por` y `atendida_en` de forma idempotente. |
| [`routers/usuarios.py`](backend/app/routers/usuarios.py) | `GET /usuarios` | `usuarios` | Lista usuarios de la organización. |
| [`routers/usuarios.py`](backend/app/routers/usuarios.py) | `POST /usuarios` | `usuarios` | Inserta usuario y guarda contraseña Argon2id con `app.establecer_password()`. |
| [`routers/usuarios.py`](backend/app/routers/usuarios.py) | `PATCH /usuarios/{id}` | `usuarios` | Actualiza nombre, rol, estado `activo` y/o contraseña. |
| [`routers/usuarios.py`](backend/app/routers/usuarios.py) | `GET /dispositivos` | `usuarios` | Lista teléfonos registrados y su estado (activo/revocado). |
| [`routers/usuarios.py`](backend/app/routers/usuarios.py) | `POST /dispositivos` | `usuarios` | Registra teléfono autorizado guardando SHA-256 de su identificador de instalación (no IMEI). |
| [`routers/usuarios.py`](backend/app/routers/usuarios.py) | `DELETE /dispositivos/{id}` | `usuarios` | Revoca un teléfono (`revocado_en = now()`). |

---

## 5. Detalle de lo implementado en Frontend (`frontend/`)

Se mantuvo el diseño visual, paletas (`theme.ts` y `styles.css`) y gráficas SVG propias del prototipo, sustituyendo los mocks en memoria por integración real:

### 5.1 Capa de sesión, red y offline cifrado

- [`frontend/vite.config.ts`](frontend/vite.config.ts): proxy `/api` y `/health` hacia `http://127.0.0.1:8000` (configurable en build/prod con `VITE_API_URL` en [`frontend/.env.example`](frontend/.env.example)).
- [`frontend/src/services/http.ts`](frontend/src/services/http.ts):
  - Guarda tokens en `sessionStorage` bajo `vot_tokens` (nunca `localStorage`, y cero datos personales).
  - Ante `401`, ejecuta una sola petición compartida (`refreshInFlight`) a `/api/v1/auth/refresh` para rotar el token sin colisiones entre peticiones paralelas; si falla, limpia sesión y regresa al login.
  - Traduce errores `{ codigo, mensaje }` del backend a `Error(mensaje)`.
- [`frontend/src/services/session.tsx`](frontend/src/services/session.tsx):
  - Elimina el selector falso de roles/espacios. Al iniciar restaura la sesión contra `/api/v1/yo`.
  - Expone `login(correo, password, workspace)` y `logout()` (que además revoca en servidor y borra la cola offline cifrada).
- [`frontend/src/services/offlineQueue.ts`](frontend/src/services/offlineQueue.ts):
  - Base IndexedDB (`vot_offline_db`) con dos stores: `keystore` (guarda una llave `CryptoKey` AES-256-GCM con `extractable: false`, de modo que JS no puede leer los bytes crudos de la llave) y `cola` (guarda cada registro pendiente cifrado con IV aleatorio de 12 bytes, indexado por `workspace`).
  - Sobrevive recargas (`F5`) y cierres del navegador sin internet; al cerrar sesión (`limpiarColaOffline`) se vacían tanto la cola como las llaves.
- **PWA** ([`frontend/public/manifest.webmanifest`](frontend/public/manifest.webmanifest), [`frontend/public/icon.svg`](frontend/public/icon.svg), [`frontend/public/sw.js`](frontend/public/sw.js), [`frontend/index.html`](frontend/index.html), [`frontend/src/main.tsx`](frontend/src/main.tsx)):
  - Service Worker registrado en producción (`import.meta.env.PROD`): cachea el shell estático de la app para abrir sin señal y **nunca cachea** rutas `/api/` ni `/health` ni teselas externas.
- [`frontend/src/services/api.ts`](frontend/src/services/api.ts) y [`frontend/src/types.ts`](frontend/src/types.ts): adaptador completo de tipos camelCase del frontend ↔ snake_case de FastAPI.
- [`frontend/src/services/format.ts`](frontend/src/services/format.ts): añade `conteoPrivado(n)` que convierte valores `1..4` en `"< 5"` para proteger privacidad en secciones pequeñas.

### 5.2 Pantallas actualizadas

| Pantalla | Qué cambió respecto al prototipo |
|---|---|
| [`Login.tsx`](frontend/src/pages/Login.tsx) | Nueva pantalla de acceso con selector de espacio (**Campaña** azul / **Gobierno** violeta), cambio de tema claro/oscuro y recordatorio de cuentas demo solo en `import.meta.env.DEV`. |
| [`App.tsx`](frontend/src/App.tsx) | Gate de carga/autenticación antes de montar rutas protegidas por permiso. |
| [`Layout.tsx`](frontend/src/components/Layout.tsx) | Muestra nombre y rol real del usuario, insignia del espacio aislado activo y botón de cerrar sesión. |
| [`Dashboard.tsx`](frontend/src/pages/Dashboard.tsx) | Filtra eventos cancelados en conteos/agenda, muestra alertas pendientes con botón **Atender** (`POST /alertas/{id}/atender`) y usa `conteoPrivado` en *Dónde reforzar*. |
| [`Scatter.tsx`](frontend/src/components/charts/Scatter.tsx) | **Bugfix visual:** cuando había `0` asistentes el eje Y terminaba en `10` y la zona sombreada `"Reforzar"` (`y < 30`) calculaba coordenadas negativas desbordando sobre los paneles superiores. Ahora el eje considera `zona.y` y el rectángulo está acotado al área del SVG. |
| [`Events.tsx`](frontend/src/pages/Events.tsx) | Modal unificado `EventoModal` para **crear y editar** eventos (`PATCH /eventos/{id}`), selector de **sección electoral** (autocompleta municipio), botón de cancelar/reactivar evento y chip `Cancelado`. |
| [`Capture.tsx`](frontend/src/pages/Capture.tsx) | Guarda `opId`, `capturadoEn` y `metodoCaptura` en el momento del registro; usa `offlineQueue.ts` (IndexedDB cifrado) cuando no hay señal o falla la red; sincroniza automáticamente vía `POST /api/v1/sync` al volver en línea; y su botón *"Leer datos (demo)"* usa secciones válidas del seed (`101`, `102`, etc.). |
| [`MapPage.tsx`](frontend/src/pages/MapPage.tsx) | Carga `GET /api/v1/mapa/geojson` y renderiza polígonos reales con `<GeoJSON>` (y `<CircleMarker>` de respaldo si solo hubiera punto), aplica `conteoPrivado` (`< 5`) y permite marcar recorridos manuales (`Marcar como visitada (recorrido)`). |
| [`People.tsx`](frontend/src/pages/People.tsx) | Usa afinidad calculada en BD (`ops.v_afinidad_persona`), consulta historial real en `GET /personas/{id}`, añade campo obligatorio **Base legal** al etiquetar y añade bloque de **Cancelación ARCO** (`DELETE /personas/{id}`) exclusivo para `admin`. |
| [`Users.tsx`](frontend/src/pages/Users.tsx) | Agrega modal **Nuevo usuario** (`POST /usuarios`), toggle activo/inactivo (`PATCH /usuarios/{id}`) y panel completo de **Dispositivos autorizados** (listar, autorizar con huella SHA-256 y revocar). |

---

## 6. Migraciones (Alembic) e Importador de Yucatán (`GeoJSON` / `CSV`)

### 6.1 Alembic (`backend/alembic/`)

- Archivos: [`backend/alembic.ini`](backend/alembic.ini), [`backend/alembic/env.py`](backend/alembic/env.py), [`backend/alembic/script.py.mako`](backend/alembic/script.py.mako) y [`backend/alembic/versions/0001_esquema_inicial.py`](backend/alembic/versions/0001_esquema_inicial.py).
- Soporta las dos bases independientes mediante `-x workspace=campana` o `-x workspace=gobierno` (o `-x url=...` / variable `ALEMBIC_DB_URL`).
- La revisión `0001_esquema_inicial` detecta si la base ya fue inicializada por Docker (`to_regclass('app.instancia')`); si ya existe, queda registrada limpiamente sin fallar, y si la base está vacía, ejecuta `db/schema/00_base.sql` … `05_auth.sql`. También soporta generación SQL offline (`--sql`).

### 6.2 Importador de cartografía y resultados (`backend/app/importar_datos.py`)

Permite cargar masivamente en `vot_campana`, `vot_gobierno` o `ambas` (por defecto `ambas`):
- **Secciones INE desde GeoJSON (`--secciones`):** detecta propiedades comunes (`SECCION`/`seccion`/`numero`, `MUNICIPIO`/`clave_inegi`/`CVE_MUN`, `NOMBRE_MUN`/`municipio`/`NOM_MUN`, personalizables con `--prop-*`), convierte `Polygon` → `MultiPolygon` en SRID `4326` y hace upsert en `geo.municipios` y `geo.secciones`.
- **Resultados históricos desde CSV (`--resultados`):** columnas `anio, tipo, fecha, fuente, seccion, partido_clave, partido_nombre, color_hex, votos, lista_nominal, votos_totales`. Inserta/actualiza `catalogo.partidos`, `electoral.elecciones`, `electoral.resultados_seccion`, `electoral.participacion_seccion` y ejecuta `REFRESH MATERIALIZED VIEW electoral.mv_ganador_seccion`.

---

## 7. Por qué se diseñó así (decisiones técnicas clave)

1. **FastAPI + PostgreSQL 16 propio vs. Supabase:**
   - Exige separación física real entre **Campaña** y **Gobierno** (en Supabase habría que pagar y mantener dos proyectos separados).
   - El cifrado AES-256-GCM y HMAC con pimienta ocurre en el backend Python **antes** de tocar PostgreSQL (las llaves jamás viven en la BD ni en el cliente).
   - El esquema SQL y las políticas RLS de `docs/DOCUMENTACION.md` corrieron sin reescribirse para `auth.jwt()`, y en producción un VPS/cloud privado ofrece costo fijo predecible sin cobros por MAU.
2. **Doble barrera de permisos (API + RLS `NOBYPASSRLS`):**
   - FastAPI valida el rol con `require_permiso()`, pero además la conexión usa `vot_app` (`NOBYPASSRLS`) y fija `set_config(..., true)` local a la transacción. Incluso si un endpoint tuviera un bug, PostgreSQL impide leer otra organización o que un `capturista` consulte `ops.personas`.
3. **Cola offline con `CryptoKey` no extraíble en IndexedDB:**
   - Evita guardar datos de credenciales INE en `localStorage` o texto plano. Al cerrar sesión se destruye la llave y la cola.
4. **Aislamiento de fallos en `/sync` con `SAVEPOINT`:**
   - Evita que una credencial duplicada (`409`) o sección inválida (`422`) dentro de un lote de 50 capturas hechas sin señal aborte las otras 49 capturas válidas.

---

## 8. Guía paso a paso para levantar, probar y operar

### 8.1 Levantar Base de Datos + Backend (Docker)

> **Importante:** Asegúrate de no tener otro PostgreSQL ocupando el puerto `5432` (en Docker Desktop deja apagado cualquier otro contenedor en `5432` antes de iniciar este).

```bash
cd SystemV
docker compose up --build -d
```

Verificar:
- `http://localhost:8000/health` → `{"status":"ok","env":"dev"}`
- `http://localhost:8000/docs` → Swagger UI interactivo

Para reiniciar la BD desde cero si se cambian scripts de `db/`:
```bash
docker compose down -v
docker compose up --build -d
```

### 8.2 Levantar Frontend

```bash
cd frontend
npm install
npm run dev
```

Abrir `http://localhost:5173`.

### 8.3 Cuentas de prueba (`seed_dev.sql`, contraseña `Demo1234!`)

Disponibles tanto en **Campaña** como en **Gobierno**:
- `admin@ejemplo.mx` (`admin`)
- `coord.centro@ejemplo.mx` (`coordinador`)
- `cap01@ejemplo.mx` (`capturista`) — solo ve eventos **de hoy**. Secciones sembradas válidas para captura: `101–105`, `201–202`, `301–302`, `401`, `501`, `601`, `701`.

### 8.4 Comandos de pruebas, migraciones e importación

```bash
# 1. Pruebas unitarias y de rutas del backend (en backend/)
cd backend
.venv\Scripts\pytest.exe -v

# 2. Pruebas de integración reales contra PostgreSQL (con Docker levantado)
$env:TEST_POSTGRES="1"; .venv\Scripts\pytest.exe -v

# 3. Verificación / aplicación de migraciones Alembic en ambas bases
.venv\Scripts\alembic.exe -x workspace=campana upgrade head
.venv\Scripts\alembic.exe -x workspace=gobierno upgrade head

# 4. Importar cartografía y resultados reales (usa URL con permisos de escritura en geo/electoral)
$env:MIGRATION_CAMPANA_URL="postgresql://postgres:postgres_dev_only@localhost:5432/vot_campana"
$env:MIGRATION_GOBIERNO_URL="postgresql://postgres:postgres_dev_only@localhost:5432/vot_gobierno"
.venv\Scripts\python.exe -m app.importar_datos --workspace ambas --secciones secciones_yucatan.geojson --resultados resultados_iepac.csv

# 5. Typecheck y build del frontend (en frontend/)
cd ..\frontend
npm run build
```

---

## 9. Estado real de pruebas y verificaciones

| Qué se verificó | Resultado observado | Alcance / Nota |
|---|---|---|
| `backend` (`pytest -v`) | **12 passed, 1 skipped** | Cubre cifrado AES-GCM/HMAC, validadores INE/CURP, mapeo SQLSTATE, parseo de `importar_datos`, login, RBAC, `/sync` con `SAVEPOINT`, edición/cancelación de eventos, dispositivos, ARCO, alertas, GeoJSON y `visitas_seccion`. Los tests de rutas usan un cursor mock en memoria. |
| `backend/tests/test_postgres_integration.py` | **SKIPPED** (cuando `TEST_POSTGRES != 1`) | Lista para correr contra Docker Postgres vivo; valida RLS multi-org, restricciones de `capturista`, triggers, duplicados, `visitas_seccion`, `cancelar_persona` y bitácora inmutable. |
| `alembic -x workspace=campana upgrade head --sql` | **OK (`exit 0`)** | Generación SQL validada sin errores. |
| `frontend` (`tsc --noEmit && vite build`) | **OK (`exit 0`, 3.48s)** | Compilación completa con TypeScript estricto y Vite. |
| Prueba visual en navegador contra Docker local | **Validada por usuario** | Confirmó conexión real con `vot_campana` (conteos iniciales en `0`, 2 eventos y 13 secciones) y permitió detectar y corregir el bug de `Scatter.tsx`. |

---

## 10. Qué falta y qué sigue

### Inmediato (para validar e ingresar datos reales)
1. **Correr `TEST_POSTGRES=1` con Docker encendido** para validar la suite de integración real contra Postgres 16 + PostGIS.
2. **Probar flujo completo en navegador** registrando asistentes en el evento de hoy, verificando que suba la cobertura (`visitas_seccion`), etiquetando un `contrario` para disparar alerta automática y validando desconexión/reconexión con la cola de IndexedDB.
3. **Importar cartografía oficial de los 106 municipios y secciones de Yucatán + resultados IEPAC/INE** mediante `app.importar_datos`.

### Funcionalidad de campo pendiente
4. **Lectura real de credencial INE (OCR / QR):** reemplazar el botón *"Leer datos (demo)"* en [`Capture.tsx`](frontend/src/pages/Capture.tsx) por extracción real en el teléfono sin persistir la imagen.
5. **Vincular `dispositivo_id` desde la PWA** al registrar asistencias para habilitar revocación efectiva por dispositivo en campo.

### Endurecimiento para producción, legal y fases futuras
6. **Seguridad y cuentas:** implementar **MFA (TOTP)** para `admin`/`coordinador`, endpoint de cambio de contraseña propio, visor de `audit.bitacora` para `admin` y edición de `app.parametros` / `ops.pesos_valor_evento`.
7. **Infraestructura:** KMS real (para `AES_KEY_B64` y `HMAC_PEPPER_B64`), HTTPS/TLS, respaldos PITR cifrados y proveedor de teselas de mapa con licencia (`VITE_TILES_URL`).
8. **Legal y catálogos:** texto definitivo del aviso de privacidad (`app.avisos_privacidad`), bases legales validadas con abogado electoral y catálogo oficial de partidos/coaliciones.
9. **Fases 6–7 (`docs/DOCUMENTACION.md` §§12–13):** servicio aislado solo-lectura de consulta al padrón electoral y módulo de IA sobre el rol `vot_lectura`.
