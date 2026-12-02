# SistemV (Vot)

Plataforma web (y futura PWA móvil) para la gestión operativa de campañas electorales y eventos en **Yucatán, México**: planeación de eventos, registro en campo de asistentes con credencial INE y consentimiento, mapas agregados por sección electoral, puntuación de afinidad, etiquetado con base legal y alertas automáticas.

> **Estado actual:**
> - **Base de datos (`db/`):** esquema completo en PostgreSQL 16 + PostGIS 3, scripts de inicialización para dos bases aisladas (`vot_campana` y `vot_gobierno`) y `seed` de desarrollo.
> - **Backend (`backend/`):** API REST `/api/v1` en FastAPI con autenticación JWT + Argon2id, cifrado AES-256-GCM, blind-index HMAC-SHA256, contexto RLS por transacción y sincronización offline `/sync`. Probado con `pytest` (`9 passed` usando mocks de BD en memoria).
> - **Frontend (`frontend/`):** React 19 + TypeScript + Vite conectado a `/api/v1` (login real, renovación automática de token, captura, personas, mapa, panel y usuarios). Compilado sin errores (`tsc --noEmit && vite build`).
> - **Pendiente de verificación en vivo:** levantar Docker (`postgres` + `backend`) para ejecutar pruebas punta a punta contra PostgreSQL real y cargar la cartografía/resultados históricos reales de Yucatán.

---

## Índice

1. [Qué se hizo y con qué tecnologías](#1-qué-se-hizo-y-con-qué-tecnologías)
2. [Por qué se diseñó así (decisiones técnicas)](#2-por-qué-se-diseñó-así-decisiones-técnicas)
3. [Estructura del repositorio](#3-estructura-del-repositorio)
4. [Cómo levantar el proyecto (paso a paso)](#4-cómo-levantar-el-proyecto-paso-a-paso)
5. [Flujo de arquitectura, seguridad y endpoints](#5-flujo-de-arquitectura-seguridad-y-endpoints)
6. [Qué falta](#6-qué-falta)
7. [Qué sigue (orden recomendado de trabajo)](#7-qué-sigue-orden-recomendado-de-trabajo)
8. [Documentación de referencia](#8-documentación-de-referencia)

---

## 1. Qué se hizo y con qué tecnologías

### 1.1 Base de datos (`db/`) — PostgreSQL 16 + PostGIS 3.4

Se extrajo y completó el modelo diseñado en [`docs/DOCUMENTACION.md`](docs/DOCUMENTACION.md) en 6 scripts ordenados dentro de [`db/schema/`](db/schema/):

| Script | Contenido principal |
|---|---|
| [`00_base.sql`](db/schema/00_base.sql) | Extensiones (`postgis`, `pgcrypto`, `citext`, `pg_trgm`), 6 esquemas (`catalogo`, `geo`, `electoral`, `app`, `ops`, `audit`) y tipos `ENUM`. |
| [`01_referencia.sql`](db/schema/01_referencia.sql) | Catálogo de partidos (`A`, `B`, `C`), geografía (`municipios`, `distritos`, `secciones` con `centroide` calculado por `ST_PointOnSurface`, `manzanas`) y resultados electorales históricos + vista materializada `mv_ganador_seccion`. |
| [`02_app.sql`](db/schema/02_app.sql) | `app.instancia` (define si la BD es `campana` o `gobierno` y zona horaria `America/Merida`), `organizaciones`, `usuarios`, `permisos`, `rol_permisos`, `dispositivos`, `avisos_privacidad`, `parametros` y funciones de contexto (`org_actual()`, `usuario_actual()`, `rol_actual()`, `tiene_permiso()`, `hoy_local()`). |
| [`03_ops.sql`](db/schema/03_ops.sql) | `eventos`, `personas`, `consentimientos`, `asistencias`, `etiquetas_persona`, `alertas`, `visitas_seccion`, `pesos_valor_evento`; triggers de negocio (sin eventos en el pasado, captura solo el día del evento, alerta automática al registrar persona `contraria`); funciones `SECURITY DEFINER` (`registrar_asistencia`, `listar_registrados_evento`, `cancelar_persona`); y vistas agregadas (`v_aforo_evento`, `v_registros_por_dia`, `v_registros_por_valor`, `v_cobertura_municipio`, `v_seccion_resumen`, `v_afinidad_persona`). |
| [`04_seguridad.sql`](db/schema/04_seguridad.sql) | Bitácora inmutable de solo anexar (`audit.bitacora` con trigger que omite columnas cifradas/hashes), roles sin privilegios (`vot_api` y `vot_lectura`, ambos `NOBYPASSRLS`) y políticas **RLS** por organización y rol. |
| [`05_auth.sql`](db/schema/05_auth.sql) | Tablas aisladas `app.credenciales` (hashes Argon2id) y `app.refresh_tokens` (hashes SHA-256), accesibles **únicamente** mediante funciones `SECURITY DEFINER` (`autenticar_por_correo`, `obtener_usuario_sesion`, `establecer_password`, `guardar_refresh_token`, `consumir_refresh_token`, `revocar_refresh_token`). |

Además se agregaron:
- [`db/init/01_init.sh`](db/init/01_init.sh): script entrypoint de Postgres en Docker que crea **dos bases completamente separadas** (`vot_campana` y `vot_gobierno`), crea el rol de conexión `vot_app` (hereda de `vot_api`), corre los 6 scripts en cada base y carga los datos semilla si `SEED_DEV=true`.
- [`db/seed_dev.sql`](db/seed_dev.sql): datos ficticios de desarrollo (3 partidos, 7 municipios y 13 secciones de muestra en Yucatán con polígonos PostGIS, elección histórica 2024, aviso de privacidad `v1.0`, organización demo, 3 usuarios de prueba y 2 eventos).

---

### 1.2 Backend (`backend/`) — FastAPI + Python 3.13

| Capa / Archivo | Tecnología | Qué resuelve |
|---|---|---|
| [`backend/app/main.py`](backend/app/main.py) | FastAPI | Lifespan de pools, CORS, `/health`, manejador uniforme `{ "codigo", "mensaje" }` y registro de routers bajo `/api/v1`. |
| [`backend/app/config.py`](backend/app/config.py) | `pydantic-settings` | Lee variables de entorno; **rechaza arrancar en `staging`/`prod`** si siguen las llaves por defecto de `dev`. |
| [`backend/app/db.py`](backend/app/db.py) | `psycopg` 3 async + `psycopg-pool` | Mantiene **dos pools separados** (`campana` y `gobierno`), fija `set_config` local a la transacción (`tx_context`) y mapea códigos SQLSTATE a HTTP (`map_pg_error`). |
| [`backend/app/crypto.py`](backend/app/crypto.py) | `cryptography` | Cifrado **AES-256-GCM** con nonce aleatorio por campo y soporte de rotación (`version_cifrado`), índice ciego **HMAC-SHA256** con pimienta y validadores de clave de elector, CURP y vigencia. |
| [`backend/app/auth.py`](backend/app/auth.py) | `argon2-cffi` + `PyJWT` | Hashing/verificación **Argon2id**, generación/validación de JWT (`access_token` + `refresh_token`) y dependencias `get_current_user` / `require_permiso`. |
| [`backend/app/schemas.py`](backend/app/schemas.py) | Pydantic v2 | Contratos de entrada/salida y validaciones de formato en API. |
| [`backend/app/routers/`](backend/app/routers/) | FastAPI `APIRouter` | Endpoints completos de `auth`, `eventos`, `personas`, `mapa`, `panel`, `usuarios` y `sync`. |
| [`backend/tests/`](backend/tests/) | `pytest` + `TestClient` | 9 pruebas unitarias y de rutas (cifrado, validadores, mapeo SQLSTATE, login, RBAC de capturista, cifrado antes de tocar SQL y aislamiento con `SAVEPOINT` en `/sync`). |

**Endpoints implementados (`/api/v1`):**
- **Auth:** `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /yo`.
- **Eventos y captura:** `GET /eventos`, `GET /eventos/{id}`, `POST /eventos`, `PATCH /eventos/{id}`, `GET /eventos/{id}/asistencias`, `POST /eventos/{id}/asistencias`.
- **Sincronización offline:** `POST /sync` (lotes con `SAVEPOINT` por operación para no perder todo el lote si un registro falla).
- **Personas y etiquetas:** `GET /personas`, `GET /personas/{id}`, `PUT /personas/{id}/etiqueta`, `DELETE /personas/{id}` (cancelación/anonimización ARCO).
- **Mapa y secciones:** `GET /secciones`, `GET /secciones/{numero}`, `GET /mapa/geojson`.
- **Panel y alertas:** `GET /panel/resumen`, `GET /panel/serie?dias=14`, `GET /alertas`, `POST /alertas/{id}/atender`.
- **Usuarios y dispositivos:** `GET /usuarios`, `POST /usuarios`, `PATCH /usuarios/{id}`, `POST /dispositivos`, `DELETE /dispositivos/{id}`.

---

### 1.3 Frontend conectado (`frontend/`) — React 19 + TypeScript + Vite

Se reemplazó la simulación en memoria por conexión real a FastAPI manteniendo intacta la interfaz y las gráficas:

- [`frontend/vite.config.ts`](frontend/vite.config.ts): proxy de `/api` y `/health` hacia `http://127.0.0.1:8000` para desarrollo local sin problemas de CORS.
- [`frontend/src/services/http.ts`](frontend/src/services/http.ts): cliente `fetch` que guarda tokens en `sessionStorage` (nunca en `localStorage`), inyecta `Authorization: Bearer` y renueva el `access_token` automáticamente (con candado para evitar carreras si vencen varias peticiones simultáneas).
- [`frontend/src/services/session.tsx`](frontend/src/services/session.tsx) y [`frontend/src/pages/Login.tsx`](frontend/src/pages/Login.tsx): autenticación real por espacio (`Campaña` o `Gobierno`), restauración de sesión con `/api/v1/yo` y cierre de sesión con revocación en servidor.
- [`frontend/src/services/api.ts`](frontend/src/services/api.ts): adaptador completo contra `/api/v1/*` (eventos, asistencias, `/sync`, personas, etiquetas, secciones, alertas, serie diaria y usuarios).
- [`frontend/src/components/Layout.tsx`](frontend/src/components/Layout.tsx): muestra usuario y rol autenticados, indicador del espacio aislado activo y botón de cerrar sesión.
- [`frontend/src/pages/Capture.tsx`](frontend/src/pages/Capture.tsx): genera `opId` (UUID) y `capturadoEn` al momento de la captura (no al sincronizar) y envía cola pendiente a `POST /api/v1/sync`.
- [`frontend/src/pages/People.tsx`](frontend/src/pages/People.tsx): usa la puntuación calculada en PostgreSQL (`ops.v_afinidad_persona`), consulta el detalle real de eventos por persona (`GET /personas/{id}`) y añade el campo obligatorio **Base legal** al etiquetar.
- [`frontend/src/pages/Users.tsx`](frontend/src/pages/Users.tsx): agrega modal de alta (`+ Nuevo usuario`) y botón para activar/desactivar cuentas.

---

### 1.4 Orquestación (`docker-compose.yml`)

[`docker-compose.yml`](docker-compose.yml) levanta en un solo comando:
- `postgres` (`postgis/postgis:16-3.4`) con inicialización automática de `vot_campana` y `vot_gobierno`.
- `backend` (construido desde [`backend/Dockerfile`](backend/Dockerfile)) esperando el healthcheck de ambas bases.

---

## 2. Por qué se diseñó así (decisiones técnicas)

1. **FastAPI + PostgreSQL 16 propio en lugar de Supabase directo o BaaS multi-tenant:**
   - **Aislamiento legal real:** mezclar beneficiarios de programas sociales (`Gobierno`) con operación electoral (`Campaña`) es un riesgo legal grave. Con esta arquitectura viven en **dos bases de datos separadas** (`vot_campana` y `vot_gobierno`), a diferencia de Supabase donde habría que pagar y mantener dos proyectos separados.
   - **Cifrado fuera de la base de datos:** `clave_elector` y `curp` se cifran con AES-256-GCM y se hashean con HMAC-SHA256 + pimienta en FastAPI **antes** de enviarse a PostgreSQL. Ninguna credencial/llave vive en la BD ni en el navegador.
   - **Cero retrabajo y costo predecible:** el esquema SQL de [`docs/DOCUMENTACION.md`](docs/DOCUMENTACION.md) funciona tal cual sin reescribir políticas RLS para claims externos, y en producción corre en cualquier VPS o nube privada con costo fijo mensual sin cobros por MAU.

2. **Reglas críticas y RLS dentro de PostgreSQL:**
   - Aunque el frontend oculte pantallas o la API valide permisos con `require_permiso()`, PostgreSQL impone una segunda barrera infranqueable: la conexión usa `vot_app` (`NOBYPASSRLS`) y en cada transacción se ejecuta `set_config('app.organizacion_id' / 'app.usuario_id' / 'app.rol', ..., true)` (local a la transacción para que nunca se fugue entre peticiones del pool).
   - Un `capturista` no tiene permiso ni siquiera a nivel de fila para leer `ops.personas`, `ops.etiquetas_persona` ni `ops.alertas`; solo interactúa vía `ops.registrar_asistencia()` y `ops.listar_registrados_evento()`.

3. **Tablas de autenticación separadas (`05_auth.sql`):**
   - Por diseño de [`docs/DOCUMENTACION.md`](docs/DOCUMENTACION.md), `app.usuarios` no almacena contraseñas. Se creó `app.credenciales` y `app.refresh_tokens` sin permisos `SELECT` para `vot_api`; el login consulta únicamente funciones `SECURITY DEFINER` puntuales antes de fijar el contexto de sesión.

4. **Idempotencia por `op_id_cliente` + `SAVEPOINT` en `/sync`:**
   - En campo suele fallar la señal celular. Cada captura genera un UUID (`op_id`) y guarda `capturado_en` en el teléfono: si el reintento se envía dos veces, la BD devuelve la misma asistencia sin duplicar; y en sincronización por lotes (`/sync`), cada registro corre dentro de un `SAVEPOINT` para que un error en una persona (ej. duplicado `409` o sección inválida) no aborte el resto del lote.

5. **Proxy de Vite en desarrollo y `sessionStorage` para tokens:**
   - El frontend consume `/api/v1` mediante proxy de Vite para evitar fricción de CORS en local y permitir despliegue directo detrás de Nginx/Caddy en producción.
   - Los tokens se guardan en `sessionStorage` (se limpian al cerrar pestaña) y nunca se persisten datos personales en `localStorage`.

---

## 3. Estructura del repositorio

```text
SystemV/
├── README.md                        ← Esta guía
├── docker-compose.yml               ← Levanta PostGIS 16 + FastAPI
├── .gitignore
├── docs/
│   └── DOCUMENTACION.md             ← Especificación original completa (arquitectura, marco legal, SQL, API, fases)
├── db/
│   ├── schema/
│   │   ├── 00_base.sql              ← Extensiones, esquemas y ENUMs
│   │   ├── 01_referencia.sql        ← Partidos, geo (Yucatán) y resultados históricos
│   │   ├── 02_app.sql               ← Organizaciones, usuarios, roles, avisos, contexto RLS
│   │   ├── 03_ops.sql               ← Tablas operativas, triggers, funciones SECURITY DEFINER y vistas
│   │   ├── 04_seguridad.sql         ← Bitácora inmutable, roles vot_api/vot_lectura y políticas RLS
│   │   └── 05_auth.sql              ← Credenciales Argon2id y refresh tokens aislados
│   ├── init/
│   │   └── 01_init.sh               ← Crea vot_campana y vot_gobierno, aplica 00..05 y seed_dev.sql
│   └── seed_dev.sql                 ← Datos ficticios iniciales para desarrollo
├── backend/
│   ├── Dockerfile
│   ├── README.md
│   ├── pyproject.toml
│   ├── requirements.txt
│   ├── .env.example
│   ├── app/
│   │   ├── main.py                  ← Instancia FastAPI, CORS, /health, lifespan
│   │   ├── config.py                ← Settings y validación de secretos en prod
│   │   ├── db.py                    ← Pools por espacio, tx_context (RLS) y map_pg_error
│   │   ├── crypto.py                ← AES-256-GCM, HMAC-SHA256 y validadores INE/CURP
│   │   ├── auth.py                  ← Argon2id, JWT y require_permiso
│   │   ├── schemas.py               ← Modelos Pydantic
│   │   └── routers/
│   │       ├── auth.py              ← /auth/login, /auth/refresh, /auth/logout, /yo
│   │       ├── eventos.py           ← /eventos y /eventos/{id}/asistencias
│   │       ├── personas.py          ← /personas, etiquetas y cancelación ARCO
│   │       ├── mapa.py              ← /secciones y /mapa/geojson
│   │       ├── panel.py             ← /panel/resumen, /panel/serie y /alertas
│   │       ├── usuarios.py          ← /usuarios y /dispositivos
│   │       └── sync.py              ← /sync (lote offline)
│   └── tests/
│       ├── test_crypto.py
│       ├── test_db_errors.py
│       └── test_auth_and_routes.py
└── frontend/
    ├── README.md
    ├── vite.config.ts               ← Proxy /api -> localhost:8000
    ├── .env.example
    └── src/
        ├── App.tsx                  ← Gate de Login + rutas protegidas por permiso
        ├── types.ts
        ├── components/Layout.tsx    ← Barra lateral, topbar, espacio activo y logout
        ├── services/
        │   ├── http.ts              ← Fetch con Bearer + auto-refresh 401
        │   ├── api.ts               ← Llamadas reales a /api/v1
        │   └── session.tsx          ← Estado de sesión, rol y tema
        └── pages/
            ├── Login.tsx            ← Inicio de sesión por espacio (Campaña / Gobierno)
            ├── Dashboard.tsx
            ├── Events.tsx
            ├── Capture.tsx          ← Captura en 3 pasos + cola offline (/sync)
            ├── MapPage.tsx
            ├── People.tsx           ← Directorio, afinidad y etiquetado con base legal
            └── Users.tsx            ← Lista, alta y activación/desactivación de usuarios
```

---

## 4. Cómo levantar el proyecto (paso a paso)

### Requisitos previos
- **Docker Desktop** (para PostgreSQL 16 + PostGIS 3 y el backend).
- **Node.js 20+** y `npm` (para el frontend en desarrollo).
- *(Opcional, solo si corres pruebas o FastAPI fuera de Docker)* **Python 3.13**.

### Paso 1 — Levantar Base de Datos + Backend

Abre Docker Desktop y desde la raíz del repo (`SystemV/`) ejecuta:

```bash
docker compose up --build -d
```

Esto crea automáticamente las bases `vot_campana` y `vot_gobierno`, aplica los 6 scripts SQL, carga `db/seed_dev.sql` y expone la API en `http://localhost:8000`.

Verifica que respondió:
- Healthcheck: `http://localhost:8000/health`
- Documentación interactiva (Swagger): `http://localhost:8000/docs`

> **Nota si modificas archivos de `db/` después de la primera vez:** Postgres solo corre `/docker-entrypoint-initdb.d/` cuando el volumen está vacío. Para reinicializar la BD en desarrollo:
> ```bash
> docker compose down -v
> docker compose up --build -d
> ```

### Paso 2 — Levantar Frontend

En otra terminal:

```bash
cd frontend
npm install
npm run dev
```

Abre `http://localhost:5173`.

### Credenciales de prueba (`seed_dev.sql` — solo desarrollo)

La contraseña para todas las cuentas demo (en ambos espacios, **Campaña** y **Gobierno**) es **`Demo1234!`**:

| Correo | Rol | Qué puede probar |
|---|---|---|
| `admin@ejemplo.mx` | `admin` | Todo: resumen, eventos, captura, mapa, personas, etiquetas y usuarios. |
| `coord.centro@ejemplo.mx` | `coordinador` | Todo excepto administrar usuarios. |
| `cap01@ejemplo.mx` | `capturista` | Solo ve eventos **de hoy** y captura asistentes (secciones válidas en el seed: `101–105`, `201–202`, `301–302`, `401`, `501`, `601`, `701`). |

### Comandos útiles de verificación

```bash
# Pruebas unitarias y de rutas del backend (con entorno virtual en backend/.venv)
cd backend
.venv\Scripts\pytest.exe -v        # Windows
# o: .venv/bin/pytest -v           # Linux/Mac

# Verificación de tipos y build de producción del frontend
cd frontend
npm run build
```

---

## 5. Flujo de arquitectura, seguridad y endpoints

```text
  Navegador / Móvil (React + Vite)
     │  Authorization: Bearer <JWT> (incluye workspace: campana | gobierno)
     ▼
  FastAPI (/api/v1)
     ├─ Valida JWT y permiso del endpoint (require_permiso)
     ├─ Cifra clave_elector y CURP (AES-256-GCM) + calcula blind hash (HMAC-SHA256)
     ├─ Selecciona pool de BD según workspace (campana ≠ gobierno)
     └─ Abre transacción y fija contexto RLS:
          set_config('app.organizacion_id', ..., true)
          set_config('app.usuario_id',      ..., true)
          set_config('app.rol',             ..., true)
            │
            ├──► vot_campana (PostgreSQL 16 + PostGIS, rol vot_app NOBYPASSRLS)
            └──► vot_gobierno (PostgreSQL 16 + PostGIS, rol vot_app NOBYPASSRLS)
```

### Mapeo de errores PostgreSQL → HTTP (`backend/app/db.py`)

| SQLSTATE | HTTP | Significado |
|---|---|---|
| `23505` | `409 Conflict` | Persona duplicada en el evento / correo duplicado / `op_id` repetido. |
| `23514` | `403` / `422` | `403` si intenta capturar fuera del día del evento; `422` en otras reglas (fecha pasada, evento cancelado, consentimiento revocado). |
| `42501` | `403 Forbidden` | Bloqueado por RLS o permiso insuficiente. |
| `P0002` | `404 Not Found` | Recurso inexistente o fuera de la organización. |
| `23503` | `422 Unprocessable` | Referencia inválida (ej. número de sección inexistente en `geo.secciones`). |

---

## 6. Qué falta

### Prioridad alta (para validar todo en vivo y operar con datos reales)
1. **Pruebas punta a punta contra PostgreSQL real:** correr `docker compose up --build -d` y verificar en vivo login, creación de eventos, captura en eventos de hoy, rechazo de duplicados (`409`), alerta automática al registrar persona `contraria`, y aislamiento real entre `vot_campana` y `vot_gobierno`.
2. **Carga de cartografía y resultados históricos reales de Yucatán:** reemplazar las 13 secciones de muestra de [`db/seed_dev.sql`](db/seed_dev.sql) por los 106 municipios, distritos federales/locales y todas las secciones del INE (`geo.*`), más los resultados reales del IEPAC/INE (`electoral.*` + `REFRESH MATERIALIZED VIEW electoral.mv_ganador_seccion`).

### Prioridad media (experiencia en campo y funcionalidades ya soportadas por el backend)
3. **PWA y cola offline persistente en IndexedDB cifrado:** hoy [`Capture.tsx`](frontend/src/pages/Capture.tsx) guarda la cola sin conexión en memoria (`useRef`); si se recarga o cierra la app sin internet se pierde. Falta Service Worker + IndexedDB cifrado con llave de sesión y limpieza automática al sincronizar.
4. **OCR real de credencial INE:** el botón *"Leer datos (demo)"* en [`Capture.tsx`](frontend/src/pages/Capture.tsx) rellena datos sintéticos; falta integrar lectura OCR/QR (idealmente en el dispositivo para que la imagen no salga del teléfono).
5. **Conectar en UI endpoints que ya existen en el backend:**
   - Editar y cancelar eventos (`PATCH /api/v1/eventos/{id}`) y selector de `sección` al crear evento en [`Events.tsx`](frontend/src/pages/Events.tsx) (hoy no envía `seccion_id`).
   - Botón para marcar alertas como atendidas en [`Dashboard.tsx`](frontend/src/pages/Dashboard.tsx) (`api.atenderAlerta` ya existe en [`api.ts`](frontend/src/services/api.ts)).
   - Cancelación/anonimización ARCO (`DELETE /api/v1/personas/{id}`) en [`People.tsx`](frontend/src/pages/People.tsx).
   - Alta y revocación de teléfonos autorizados (`POST /dispositivos`, `DELETE /dispositivos/{id}`) en [`Users.tsx`](frontend/src/pages/Users.tsx).
   - Dibujar polígonos reales en [`MapPage.tsx`](frontend/src/pages/MapPage.tsx) usando `GET /api/v1/mapa/geojson` (hoy dibuja círculos en los centroides) y ocultar conteos `< 5` por privacidad en secciones pequeñas.

### Prioridad producción, legal y fases posteriores
6. **Seguridad de producción:**
   - **MFA** (TOTP) obligatorio para `admin` y `coordinador`.
   - **KMS real** (AWS KMS / GCP KMS / Vault) para `AES_KEY_B64` y `HMAC_PEPPER_B64` + TLS/HTTPS obligatorio.
   - **Migraciones versionadas** (ej. Alembic) para cambios futuros al esquema SQL sin recrear la BD.
   - **Proveedor de teselas con licencia** (`VITE_TILES_URL` en `frontend/.env`), ya que OpenStreetMap directo es solo para desarrollo.
   - **Pruebas automatizadas de integración** contra Postgres real (aislamiento entre dos organizaciones y pruebas de RLS por rol).
7. **Validación legal y catálogos oficiales:**
   - Texto aprobado del aviso de privacidad en `app.avisos_privacidad` y bases legales de etiquetado con el abogado electoral.
   - Catálogo oficial de partidos/coaliciones (hoy `A`, `B`, `C`) y plazos de retención/cierre de campaña.
8. **Fases futuras ([`docs/DOCUMENTACION.md`](docs/DOCUMENTACION.md) §§12–13):**
   - Servicio **solo lectura y aislado** para consulta puntual del padrón electoral (con bitácora y límites de tasa).
   - Módulo de **IA** conectado únicamente con el rol `vot_lectura` (solo vistas agregadas, sin datos personales).

---

## 7. Qué sigue (orden recomendado de trabajo)

1. **Levantar Docker y probar punta a punta** (`docker compose up --build -d` + `npm run dev` en `frontend/`), validando login, creación de evento para hoy, captura y etiquetado.
2. **Conseguir e importar el GeoJSON/Shapefile del INE de Yucatán y resultados IEPAC/INE** a `geo.*` y `electoral.*` (y activar polígonos en [`MapPage.tsx`](frontend/src/pages/MapPage.tsx)).
3. **Completar los flujos faltantes en UI** (editar/cancelar eventos, asignar sección al evento, atender alertas, cancelar persona ARCO, registrar dispositivos).
4. **Implementar PWA + IndexedDB cifrado + OCR de INE** para trabajo real en campo sin señal.
5. **Endurecimiento previo a producción** (Alembic, KMS, MFA, pruebas de integración con Postgres, revisión legal del aviso de privacidad y despliegue con HTTPS).

---

## 8. Documentación de referencia

- Especificación completa de arquitectura, marco legal, SQL y reglas de negocio: [`docs/DOCUMENTACION.md`](docs/DOCUMENTACION.md)
- Guía del backend: [`backend/README.md`](backend/README.md)
- Guía del frontend: [`frontend/README.md`](frontend/README.md)
