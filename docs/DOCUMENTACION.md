# SistemV (Vot) — Documentación del proyecto, backend y base de datos

> Plataforma web y app móvil para organizar y automatizar campañas electorales en **Yucatán, México**: eventos, captura de asistentes con credencial INE y consentimiento, mapas por sección electoral, etiquetas de afinidad, alertas y reportes.
> Estado: **frontend funcional con datos ficticios; backend y base de datos en diseño** (este documento). El SQL de la sección 8 fue ejecutado y probado en PostgreSQL 16 + PostGIS 3.

---

## Índice

1. [Visión y alcance](#1-visión-y-alcance)
2. [Marco legal y de privacidad (a validar con el abogado electoral)](#2-marco-legal-y-de-privacidad)
3. [Conceptos y reglas de negocio](#3-conceptos-y-reglas-de-negocio)
4. [Arquitectura](#4-arquitectura)
5. [Frontend actual](#5-frontend-actual)
6. [Modelo de datos](#6-modelo-de-datos)
7. [Seguridad de los datos](#7-seguridad-de-los-datos)
8. [Esquema SQL completo](#8-esquema-sql-completo)
9. [API REST propuesta](#9-api-rest-propuesta)
10. [Captura en campo y sincronización sin conexión](#10-captura-en-campo-y-sincronización-sin-conexión)
11. [Mapas, secciones y resultados históricos](#11-mapas-secciones-y-resultados-históricos)
12. [Padrón electoral: consulta aislada](#12-padrón-electoral-consulta-aislada)
13. [IA: consultas, reportes y análisis de fotos](#13-ia-consultas-reportes-y-análisis-de-fotos)
14. [Operación: respaldos, entornos, monitoreo](#14-operación)
15. [Plan por fases](#15-plan-por-fases)
16. [Decisiones pendientes](#16-decisiones-pendientes)
17. [Glosario](#17-glosario)

---

## 1. Visión y alcance

**Objetivo.** Ordenar la operación de campo de una campaña: planear eventos, registrar quién asiste (con su consentimiento), entender dónde hay presencia y dónde falta, y convertirlo en decisiones.

**Alcance inicial.** Solo el estado de **Yucatán** (106 municipios; secciones electorales de INE). El personal de campo usa **su propio celular**.

**Dos espacios de trabajo separados**

| Espacio | Color | Uso |
|---|---|---|
| **Campaña** | Azul | Operación de una candidatura. |
| **Gobierno** | Lila / violeta | Operación gubernamental (programas, eventos institucionales). |

Los espacios **no comparten datos**: cada uno tiene su propia base de datos. Mezclarlos (por ejemplo, usar a quienes recibieron un apoyo de gobierno como base de campaña) puede constituir un delito electoral; la separación es una garantía técnica de que eso no ocurre.

**Roles**

| Rol | Qué puede hacer |
|---|---|
| `admin` | Todo, incluida la administración de usuarios. |
| `coordinador` | Todo salvo administrar usuarios: panel, eventos, mapa, personas, etiquetas, captura. |
| `capturista` | Solo capturar asistentes en eventos **del día**. No ve personas, etiquetas ni alertas. |

**Fuera de alcance por ahora:** otros estados; uso directo del padrón electoral como base operativa; envío masivo de mensajes; domicilios de personas.

---

## 2. Marco legal y de privacidad

> **Aviso.** Esta sección resume el contexto para diseñar el sistema. No es asesoría legal; cada punto debe validarse con el abogado electoral y el responsable de protección de datos antes de operar con personas reales.

- **Padrón electoral y lista nominal.** La LGIPE permite a los partidos acceder a ellos para revisión, no para otros usos; el INE no los entrega a terceros. La Ley General en Materia de Delitos Electorales (arts. 7 y 8) sanciona su uso indebido. El usuario indicó que el acceso a la base está autorizado y en regla; el sistema lo trata como **fuente de consulta aislada** (sección 12) y no copia el padrón a la base operativa.
- **Datos personales.** Nombre, clave de elector y CURP son datos personales; la **preferencia política es dato sensible**. Aplica la LFPDPPP (verificar la versión vigente y la normativa estatal aplicable).
- **Consentimiento.** Se recaba antes de registrar a la persona, con aviso de privacidad versionado y queda guardado (tabla `consentimientos`). Se puede revocar.
- **Programas sociales.** Usar beneficiarios de programas de gobierno con fines electorales es un riesgo penal: por eso el espacio Gobierno nunca se cruza con Campaña.
- **Minimización.** No se guardan domicilios ni fotos de la credencial; la ubicación es la **sección electoral**. La imagen de la credencial se usa para leer los datos y se descarta (si se decide conservarla, debe cifrarse y tener plazo de retención).
- **Derechos ARCO.** Acceso, rectificación, cancelación y oposición: la función `ops.cancelar_persona()` anonimiza a la persona conservando conteos agregados.

---

## 3. Conceptos y reglas de negocio

**Evento.** Tiene nombre, tipo, fecha, hora, lugar, municipio/sección, **valor** (`alto`, `medio`, `bajo`) y aforo.

**Reglas**

1. **No se crean eventos en fechas pasadas** (ni se reprograman al pasado).
2. **Captura solo el día del evento**, comparando la fecha local (`America/Merida`) de la **hora de captura** del teléfono, no la de sincronización. Un registro hecho sin señal y sincronizado al día siguiente sigue siendo válido.
3. **Consentimiento obligatorio** para registrar a una persona.
4. **Duplicados:** la misma credencial no puede registrarse dos veces en el mismo evento (índice único `(evento_id, persona_id)`); a nivel organización la persona se identifica por el hash de su clave de elector.
5. **Validaciones de formato**
   - Clave de elector: `^[A-Z]{6}\d{8}[HM]\d{3}$`
   - CURP: `^[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d$`
   - Vigencia de la credencial: año ≥ año actual.
6. **Alerta automática** cuando una persona etiquetada como *contraria* se registra en un evento. El mensaje no contiene datos personales.

**Puntuación de afinidad (0–100)**

Cada asistencia suma el peso del valor del evento: alto = 3, medio = 2, bajo = 1.

```
afinidad = round( 100 × (1 − e^(−puntos / 6)) )
```

La escala (6) es un parámetro por organización. Ejemplo: 4 puntos → 49; 6 puntos → 63; 12 puntos → 86.

**Etiquetas de afinidad:** `propio`, `afin`, `indeciso`, `contrario` (o sin etiqueta). La etiqueta puede llevar un **partido** (A, B, C mientras no haya catálogo oficial) y debe registrar su **base legal**. Se conserva el historial.

**Zonas a reforzar.** Secciones con margen de victoria anterior menor a 10 puntos y menos de 30 asistentes registrados (parámetros configurables).

---

## 4. Arquitectura

```
 Celular del personal (PWA / app)        Navegador (coordinadores, admin)
        │  HTTPS + JWT                            │  HTTPS + JWT
        └──────────────────┬──────────────────────┘
                           ▼
                 API (FastAPI, Python)
        · autentica y fija el contexto de sesión
        · cifra/descifra con clave en KMS
        · valida reglas y firma operaciones
                           │
          ┌────────────────┴─────────────────┐
          ▼                                  ▼
  PostgreSQL 16 + PostGIS            PostgreSQL 16 + PostGIS
  vot_campana  (azul)                vot_gobierno (lila)
  (esquema idéntico, datos separados)
                           │
                           ▼  (solo lectura, aislado)
                 Servicio de consulta del padrón
```

**Stack propuesto**

| Capa | Tecnología |
|---|---|
| Frontend | React 19, TypeScript, Vite, react-router, Leaflet |
| API | FastAPI (Python), SQLAlchemy/psycopg, Pydantic |
| Base de datos | PostgreSQL 16 + PostGIS 3 (dos bases separadas) |
| Autenticación | JWT de corta duración + refresh; MFA para admin/coordinador |
| Cifrado | AES-256-GCM en la aplicación; llaves en un KMS |
| Móvil | PWA con cola offline (IndexedDB) |

**Alojamiento (pendiente de decidir):** *Supabase* (rápido, Postgres + Auth + RLS administrados; los datos viven en un tercero) frente a *servidor propio / nube privada* (más control sobre datos sensibles, más operación). El esquema SQL funciona en ambos; con Supabase, `app.usuarios.id` es igual a `auth.users.id`.

---

## 5. Frontend actual

Carpeta `frontend/` del proyecto local. Usa datos ficticios detrás de una única capa, `src/services/api.ts`; para conectar el backend real solo se sustituye esa capa.

- **Páginas:** Panel, Eventos, Captura, Mapa, Personas, Usuarios.
- **Diseño:** modo claro/oscuro (`data-modo`) y tema por espacio (`data-theme="campana|gobierno"`). Tipografías Bricolage Grotesque e Instrument Sans.
- **Gráficas:** SVG propio (área/línea, barras segmentadas, medidores, dispersión, mini-series) con paletas validadas: partidos A/B/C en azul/naranja/aqua y rampas ordinales de 3 pasos para el valor del evento; leyenda y vista en tabla; sin doble eje.
- **Mapa:** Leaflet con mosaicos de OpenStreetMap (solo desarrollo; para producción, un proveedor con licencia o mosaicos propios). Se puede cambiar con `VITE_TILES_URL` y `VITE_TILES_ATTRIBUTION`.
- **Permisos:** matriz en `src/services/session.tsx`; la base de datos replica la misma matriz (tabla `app.rol_permisos`).
- **Servicios:** `scoring.ts` (pesos y afinidad), `validators.ts` (clave de elector, CURP, vigencia), `format.ts`.

Equivalencias frontend ↔ backend:

| Frontend (`api.ts`) | Endpoint / objeto de base de datos |
|---|---|
| `listarEventos`, `crearEvento` | `GET/POST /eventos` → `ops.eventos` |
| `registrarAsistente` | `POST /eventos/{id}/asistencias` → `ops.registrar_asistencia()` |
| `listarPersonas`, `etiquetarPersona` | `GET /personas`, `PUT /personas/{id}/etiqueta` |
| `listarSecciones` | `GET /secciones` → `ops.v_seccion_resumen` |
| `listarAlertas` | `GET /alertas` → `ops.alertas` |
| `serieDiaria`, `contarAsistentes` | `GET /panel/*` → vistas `ops.v_registros_*` |
| `puntuacionAfinidad` | `ops.v_afinidad_persona` |

---

## 6. Modelo de datos

Seis esquemas por área:

| Esquema | Contenido | Sensibilidad |
|---|---|---|
| `catalogo` | Partidos | Pública |
| `geo` | Municipios, distritos, secciones, manzanas | Pública |
| `electoral` | Elecciones y resultados por sección | Pública |
| `app` | Organizaciones, usuarios, roles, permisos, dispositivos, parámetros, avisos | Interna |
| `ops` | Eventos, personas, consentimientos, asistencias, etiquetas, alertas, visitas | **Sensible** |
| `audit` | Bitácora de solo anexar | Interna |

```
organizaciones ─┬─< usuarios ─< dispositivos
                ├─< eventos ──────────────┐
                ├─< personas ─┬─< consentimientos
                │             ├─< etiquetas_persona
                │             └─< asistencias >── eventos
                ├─< alertas  (evento, persona)
                └─< visitas_seccion >── geo.secciones
geo: municipios ─< secciones ─< manzanas ;  distritos ─< secciones
electoral: elecciones ─< resultados_seccion >── secciones, partidos
```

**Decisiones de diseño**

- **Inquilino por organización.** Cada tabla operativa lleva `organizacion_id`; las claves foráneas son **compuestas** `(id, organizacion_id)` para que sea imposible enlazar datos de dos organizaciones.
- **Identificadores UUID** en tablas operativas; enteros en catálogos y geografía.
- **Persona única por organización** mediante `clave_elector_hash`; la clave real nunca se consulta, solo se compara su hash.
- **Cancelación sin romper estadísticas:** la persona se anonimiza, las asistencias se conservan.
- **Geografía en SRID 4326**; la sección usa `ST_PointOnSurface` como centroide (siempre cae dentro del polígono).

---

## 7. Seguridad de los datos

| Capa | Medida |
|---|---|
| Aislamiento | Dos bases separadas (campaña/gobierno) + RLS por `organizacion_id` en cada tabla operativa. |
| Roles | Políticas RLS *restrictivas* por permiso; el capturista no puede leer `personas`, etiquetas ni alertas, y solo ve eventos de hoy. |
| Escritura controlada | Altas de personas/asistencias/consentimientos **solo** por funciones `SECURITY DEFINER` (`registrar_asistencia`, `cancelar_persona`). |
| Cifrado en reposo | Clave de elector y CURP cifradas por la API (AES-256-GCM); `version_cifrado` permite rotar llaves. Disco cifrado en el servidor. |
| Cifrado en tránsito | TLS 1.2+ en todos los extremos. |
| Duplicados sin descifrar | Hash HMAC-SHA256 con *pimienta* guardada en el KMS (no en la base). |
| Auditoría | `audit.bitacora` de solo anexar; no registra columnas cifradas ni hashes; lectura limitada a administradores. |
| Dispositivos | Teléfonos registrados y revocables; sesión corta, MFA para roles con acceso a personas. |
| Mínimo privilegio | `vot_api` (sin superusuario, sin `BYPASSRLS`) para la API; `vot_lectura` solo ve vistas agregadas (para analítica e IA). |
| Datos de prueba | Desarrollo y pruebas usan **solo datos ficticios**. Nunca credenciales de producción en chats, repositorios ni logs. |

**Contexto de sesión.** La API autentica y, dentro de cada transacción, ejecuta:

```sql
SELECT set_config('app.organizacion_id', '<uuid>', true),
       set_config('app.usuario_id',      '<uuid>', true),
       set_config('app.rol',             'coordinador', true);
```

Las políticas y funciones leen esos valores. Usar `true` (local a la transacción) evita que un valor se filtre a otra petición en un pool de conexiones.

**Con Supabase** se reemplaza `app.org_actual()` y `app.rol_actual()` por claims del JWT (`auth.jwt()`), manteniendo las mismas políticas.

---

## 8. Esquema SQL completo

PostgreSQL 16 + PostGIS 3. Ejecutar en orden, con un rol propietario de migraciones, en **cada** base (`vot_campana`, `vot_gobierno`); luego `INSERT INTO app.instancia (espacio) VALUES ('campana')` (o `'gobierno'`). Verificado en un PostgreSQL 16 real: los cinco archivos corren sin errores y las pruebas de la sección 8.6 dieron el resultado esperado.

### 8.1 Extensiones, esquemas y tipos (`00_base.sql`)

```sql
-- 00_base.sql · Extensiones, esquemas y tipos enumerados
-- Se ejecuta con el rol propietario de migraciones (vot_migraciones) en CADA base de datos
-- (vot_campana y vot_gobierno usan exactamente el mismo esquema).

CREATE EXTENSION IF NOT EXISTS postgis;    -- geometrías de secciones, municipios y distritos
CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid(), digest(), hmac()
CREATE EXTENSION IF NOT EXISTS citext;     -- correos sin distinguir mayúsculas
CREATE EXTENSION IF NOT EXISTS pg_trgm;    -- búsqueda por nombre aproximado

CREATE SCHEMA IF NOT EXISTS catalogo;      -- catálogos pequeños (partidos)
CREATE SCHEMA IF NOT EXISTS geo;           -- municipios, distritos, secciones, manzanas
CREATE SCHEMA IF NOT EXISTS electoral;     -- elecciones y resultados históricos (datos públicos)
CREATE SCHEMA IF NOT EXISTS app;           -- organizaciones, usuarios, roles, parámetros
CREATE SCHEMA IF NOT EXISTS ops;           -- eventos, personas, asistencias, etiquetas, alertas
CREATE SCHEMA IF NOT EXISTS audit;         -- bitácora de auditoría (solo anexar)

-- Rol de usuario y espacio de trabajo
CREATE TYPE app.rol_usuario AS ENUM ('admin', 'coordinador', 'capturista');
CREATE TYPE app.espacio     AS ENUM ('campana', 'gobierno');

-- Operación
CREATE TYPE ops.valor_evento         AS ENUM ('alto', 'medio', 'bajo');
CREATE TYPE ops.etiqueta_afinidad    AS ENUM ('propio', 'afin', 'indeciso', 'contrario');
CREATE TYPE ops.metodo_captura       AS ENUM ('escaneo', 'manual');
CREATE TYPE ops.metodo_consentimiento AS ENUM ('aviso_en_app', 'firma', 'verbal_registrado');
CREATE TYPE ops.tipo_alerta          AS ENUM ('persona_etiquetada_presente', 'aforo_cercano', 'otro');
CREATE TYPE ops.nivel_alerta         AS ENUM ('info', 'atencion');

-- Geografía y elecciones
CREATE TYPE geo.tipo_distrito        AS ENUM ('federal', 'local');
CREATE TYPE electoral.tipo_eleccion  AS ENUM
  ('presidencia', 'senaduria', 'diputacion_federal', 'gubernatura', 'diputacion_local', 'ayuntamiento');
```

### 8.2 Catálogos, geografía y resultados históricos (`01_referencia.sql`)

```sql
-- 01_referencia.sql · Catálogos, geografía y resultados electorales históricos
-- Son datos públicos o de referencia: no contienen información de personas.

-- ───────── Catálogo de partidos ─────────
CREATE TABLE catalogo.partidos (
  id         smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  clave      text NOT NULL UNIQUE,                       -- 'A', 'B', 'C' mientras no haya catálogo oficial
  nombre     text NOT NULL,
  color_hex  text CHECK (color_hex ~ '^#[0-9a-fA-F]{6}$'),
  activo     boolean NOT NULL DEFAULT true
);
COMMENT ON TABLE catalogo.partidos IS 'Partidos o coaliciones. Las coaliciones se registran como filas propias.';

-- ───────── Geografía ─────────
CREATE TABLE geo.municipios (
  id           smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  clave_inegi  char(3) NOT NULL UNIQUE,                  -- Yucatán: 001 a 106
  nombre       text NOT NULL,
  geom         geometry(MultiPolygon, 4326)
);
CREATE INDEX municipios_geom_gix ON geo.municipios USING gist (geom);

CREATE TABLE geo.distritos (
  id      smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tipo    geo.tipo_distrito NOT NULL,
  numero  smallint NOT NULL CHECK (numero > 0),
  nombre  text,
  geom    geometry(MultiPolygon, 4326),
  UNIQUE (tipo, numero)
);
CREATE INDEX distritos_geom_gix ON geo.distritos USING gist (geom);

CREATE TABLE geo.secciones (
  id                    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  numero                integer NOT NULL UNIQUE CHECK (numero BETWEEN 1 AND 9999),   -- número de sección INE
  municipio_id          smallint NOT NULL REFERENCES geo.municipios (id),
  distrito_federal_id   smallint REFERENCES geo.distritos (id),
  distrito_local_id     smallint REFERENCES geo.distritos (id),
  geom                  geometry(MultiPolygon, 4326),
  centroide             geometry(Point, 4326) GENERATED ALWAYS AS (ST_PointOnSurface(geom)) STORED
);
CREATE INDEX secciones_municipio_ix ON geo.secciones (municipio_id);
CREATE INDEX secciones_geom_gix     ON geo.secciones USING gist (geom);

CREATE TABLE geo.manzanas (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  seccion_id  integer NOT NULL REFERENCES geo.secciones (id),
  clave       text NOT NULL,
  geom        geometry(MultiPolygon, 4326),
  UNIQUE (seccion_id, clave)
);
CREATE INDEX manzanas_geom_gix ON geo.manzanas USING gist (geom);

-- ───────── Resultados electorales históricos ─────────
CREATE TABLE electoral.elecciones (
  id      smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  anio    smallint NOT NULL CHECK (anio BETWEEN 1990 AND 2100),
  tipo    electoral.tipo_eleccion NOT NULL,
  fecha   date,
  fuente  text,                                          -- p. ej. 'IEPAC' o 'INE', con enlace o versión del archivo
  UNIQUE (anio, tipo)
);

CREATE TABLE electoral.resultados_seccion (
  eleccion_id  smallint NOT NULL REFERENCES electoral.elecciones (id),
  seccion_id   integer  NOT NULL REFERENCES geo.secciones (id),
  partido_id   smallint NOT NULL REFERENCES catalogo.partidos (id),
  votos        integer  NOT NULL CHECK (votos >= 0),
  PRIMARY KEY (eleccion_id, seccion_id, partido_id)
);
CREATE INDEX resultados_seccion_ix ON electoral.resultados_seccion (seccion_id);

CREATE TABLE electoral.participacion_seccion (
  eleccion_id    smallint NOT NULL REFERENCES electoral.elecciones (id),
  seccion_id     integer  NOT NULL REFERENCES geo.secciones (id),
  lista_nominal  integer  CHECK (lista_nominal >= 0),    -- dato agregado, no individual
  votos_totales  integer  CHECK (votos_totales >= 0),
  PRIMARY KEY (eleccion_id, seccion_id)
);

-- Ganador, segundo lugar y margen (en puntos porcentuales) por sección y elección.
CREATE MATERIALIZED VIEW electoral.mv_ganador_seccion AS
WITH r AS (
  SELECT eleccion_id, seccion_id, partido_id, votos,
         sum(votos) OVER (PARTITION BY eleccion_id, seccion_id) AS total,
         row_number() OVER (PARTITION BY eleccion_id, seccion_id ORDER BY votos DESC, partido_id) AS pos
  FROM electoral.resultados_seccion
)
SELECT a.eleccion_id,
       a.seccion_id,
       a.partido_id  AS ganador_id,
       a.votos       AS votos_ganador,
       b.partido_id  AS segundo_id,
       b.votos       AS votos_segundo,
       a.total       AS votos_validos,
       CASE WHEN a.total > 0
            THEN round((a.votos - coalesce(b.votos, 0))::numeric * 100 / a.total, 1)
       END           AS margen_pts
FROM r a
LEFT JOIN r b ON b.eleccion_id = a.eleccion_id AND b.seccion_id = a.seccion_id AND b.pos = 2
WHERE a.pos = 1;
CREATE UNIQUE INDEX mv_ganador_seccion_ux ON electoral.mv_ganador_seccion (eleccion_id, seccion_id);

-- Resultado de la elección más reciente cargada (la "elección anterior" del mapa y de "Dónde reforzar").
CREATE VIEW electoral.v_resultado_anterior AS
SELECT m.*
FROM electoral.mv_ganador_seccion m
WHERE m.eleccion_id = (SELECT id FROM electoral.elecciones ORDER BY anio DESC, id DESC LIMIT 1);
```

### 8.3 Organizaciones, usuarios, permisos y contexto de sesión (`02_app.sql`)

```sql
-- 02_app.sql · Instancia, organizaciones, usuarios, roles, dispositivos y parámetros

-- Una sola fila: dice si ESTA base es de campaña o de gobierno.
-- Las dos bases comparten esquema pero nunca datos.
CREATE TABLE app.instancia (
  id            boolean PRIMARY KEY DEFAULT true CHECK (id),
  espacio       app.espacio NOT NULL,
  zona_horaria  text NOT NULL DEFAULT 'America/Merida',
  creado_en     timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE app.instancia IS 'Fila única: espacio (campaña/gobierno) y zona horaria que define "el día del evento".';

-- Una organización es un inquilino: un candidato/campaña en la base de campaña,
-- o una dependencia/programa en la base de gobierno.
CREATE TABLE app.organizaciones (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre      text NOT NULL UNIQUE,
  partido_id  smallint REFERENCES catalogo.partidos (id),
  activa      boolean NOT NULL DEFAULT true,
  creada_en   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app.usuarios (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),   -- con Supabase Auth: igual a auth.users.id
  organizacion_id  uuid NOT NULL REFERENCES app.organizaciones (id),
  nombre           text NOT NULL,
  correo           citext NOT NULL UNIQUE,
  rol              app.rol_usuario NOT NULL,
  activo           boolean NOT NULL DEFAULT true,
  mfa_habilitado   boolean NOT NULL DEFAULT false,
  ultimo_acceso    timestamptz,
  creado_en        timestamptz NOT NULL DEFAULT now(),
  creado_por       uuid REFERENCES app.usuarios (id)
);
CREATE INDEX usuarios_org_rol_ix ON app.usuarios (organizacion_id, rol);
COMMENT ON TABLE app.usuarios IS 'La contraseña NO vive aquí: la maneja el proveedor de identidad (Supabase Auth, Keycloak o el login de FastAPI con hash Argon2id en tabla aparte).';

-- Permisos: las mismas claves que usa el frontend (src/services/session.tsx).
CREATE TABLE app.permisos (
  clave        text PRIMARY KEY,
  descripcion  text NOT NULL
);
CREATE TABLE app.rol_permisos (
  rol      app.rol_usuario NOT NULL,
  permiso  text NOT NULL REFERENCES app.permisos (clave),
  PRIMARY KEY (rol, permiso)
);

-- Teléfonos autorizados (los celulares son del personal: se pueden revocar).
CREATE TABLE app.dispositivos (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id    uuid NOT NULL REFERENCES app.usuarios (id),
  nombre        text,
  huella_hash   bytea NOT NULL,                      -- hash de un identificador de instalación, no del IMEI
  registrado_en timestamptz NOT NULL DEFAULT now(),
  ultimo_uso    timestamptz,
  revocado_en   timestamptz,
  UNIQUE (usuario_id, huella_hash)
);

-- Versiones del aviso de privacidad aceptadas por las personas registradas.
CREATE TABLE app.avisos_privacidad (
  id             smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  version        text NOT NULL UNIQUE,
  resumen        text,
  url            text,
  hash_sha256    bytea,                              -- huella del texto exacto que se mostró
  vigente_desde  date NOT NULL,
  vigente_hasta  date,
  CHECK (vigente_hasta IS NULL OR vigente_hasta >= vigente_desde)
);

-- Parámetros por organización (p. ej. escala de la puntuación de afinidad).
CREATE TABLE app.parametros (
  organizacion_id  uuid NOT NULL REFERENCES app.organizaciones (id),
  clave            text NOT NULL,
  valor            numeric NOT NULL,
  PRIMARY KEY (organizacion_id, clave)
);

-- ───────── Contexto de sesión (lo fija la API en cada transacción) ─────────
-- La API autentica al usuario y ejecuta, dentro de la transacción:
--   SELECT set_config('app.organizacion_id', '<uuid>', true),
--          set_config('app.usuario_id',      '<uuid>', true),
--          set_config('app.rol',             'admin',  true);
CREATE FUNCTION app.org_actual() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.organizacion_id', true), '')::uuid $$;

CREATE FUNCTION app.usuario_actual() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.usuario_id', true), '')::uuid $$;

CREATE FUNCTION app.rol_actual() RETURNS app.rol_usuario
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.rol', true), '')::app.rol_usuario $$;

CREATE FUNCTION app.tiene_permiso(p_permiso text) RETURNS boolean
  LANGUAGE sql STABLE AS
$$ SELECT EXISTS (SELECT 1 FROM app.rol_permisos WHERE rol = app.rol_actual() AND permiso = p_permiso) $$;

CREATE FUNCTION app.hoy_local() RETURNS date
  LANGUAGE sql STABLE AS
$$ SELECT (now() AT TIME ZONE coalesce((SELECT zona_horaria FROM app.instancia), 'America/Merida'))::date $$;
COMMENT ON FUNCTION app.hoy_local() IS '"Hoy" en la zona horaria de la instancia. Define cuándo se abre y se cierra la captura de un evento.';
```

### 8.4 Operación: eventos, personas, asistencias, etiquetas, alertas, funciones y vistas (`03_ops.sql`)

```sql
-- 03_ops.sql · Operación: eventos, personas, consentimientos, asistencias, etiquetas, alertas, visitas

-- ───────── Eventos ─────────
CREATE TABLE ops.eventos (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL REFERENCES app.organizaciones (id),
  nombre           text NOT NULL,
  tipo             text,                                        -- 'Mitin', 'Foro', 'Entrega de apoyos'…
  fecha            date NOT NULL,
  hora             time NOT NULL,
  lugar            text NOT NULL,
  municipio_id     smallint REFERENCES geo.municipios (id),
  seccion_id       integer  REFERENCES geo.secciones (id),      -- si se conoce, cuenta como visita a esa sección
  ubicacion        geography(Point, 4326),
  valor            ops.valor_evento NOT NULL,
  aforo            integer NOT NULL CHECK (aforo > 0),
  cancelado_en     timestamptz,
  creado_por       uuid NOT NULL REFERENCES app.usuarios (id),
  creado_en        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organizacion_id)                                  -- permite claves foráneas compuestas (mismo inquilino)
);
CREATE INDEX eventos_org_fecha_ix ON ops.eventos (organizacion_id, fecha);
CREATE INDEX eventos_seccion_ix   ON ops.eventos (seccion_id) WHERE seccion_id IS NOT NULL;

-- Regla: no se crean eventos en fechas pasadas ni se reprograman hacia el pasado.
CREATE FUNCTION ops.fn_evento_fecha_valida() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.fecha < app.hoy_local() THEN
    RAISE EXCEPTION 'No se pueden crear eventos en fechas pasadas.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.fecha IS DISTINCT FROM OLD.fecha
     AND (OLD.fecha <= app.hoy_local() OR NEW.fecha < app.hoy_local()) THEN
    RAISE EXCEPTION 'Solo se puede reprogramar un evento futuro hacia otra fecha futura.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER eventos_fecha_valida BEFORE INSERT OR UPDATE ON ops.eventos
  FOR EACH ROW EXECUTE FUNCTION ops.fn_evento_fecha_valida();

-- ───────── Personas ─────────
-- Datos sensibles: clave de elector y CURP se guardan CIFRADAS por la aplicación (AES-256-GCM, clave en un KMS)
-- y con un HASH con pimienta (HMAC-SHA256) para detectar duplicados sin descifrar.
-- NO se guarda domicilio: la ubicación es la sección electoral.
CREATE TABLE ops.personas (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id        uuid NOT NULL REFERENCES app.organizaciones (id),
  nombre_completo        text NOT NULL,
  clave_elector_cifrada  bytea NOT NULL,
  clave_elector_hash     bytea NOT NULL,
  clave_elector_ult4     text  NOT NULL CHECK (char_length(clave_elector_ult4) = 4),   -- para mostrar "••••1234"
  curp_cifrada           bytea NOT NULL,
  curp_hash              bytea NOT NULL,
  version_cifrado        smallint NOT NULL DEFAULT 1,                                  -- versión de la clave de cifrado (rotación)
  seccion_id             integer NOT NULL REFERENCES geo.secciones (id),
  vigencia_anio          smallint NOT NULL CHECK (vigencia_anio BETWEEN 2000 AND 2100),
  creada_en              timestamptz NOT NULL DEFAULT now(),
  creada_por             uuid REFERENCES app.usuarios (id),
  eliminada_en           timestamptz,                                                  -- cancelación: ver ops.cancelar_persona()
  UNIQUE (organizacion_id, clave_elector_hash),
  UNIQUE (id, organizacion_id)
);
CREATE INDEX personas_nombre_trgm_ix ON ops.personas USING gin (nombre_completo gin_trgm_ops);
CREATE INDEX personas_org_seccion_ix ON ops.personas (organizacion_id, seccion_id);
CREATE INDEX personas_curp_hash_ix   ON ops.personas (organizacion_id, curp_hash);

-- ───────── Consentimientos ─────────
CREATE TABLE ops.consentimientos (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL,
  persona_id       uuid NOT NULL,
  aviso_id         smallint NOT NULL REFERENCES app.avisos_privacidad (id),
  metodo           ops.metodo_consentimiento NOT NULL,
  finalidad        text NOT NULL DEFAULT 'registro_asistencia',
  otorgado_en      timestamptz NOT NULL,
  recabado_por     uuid NOT NULL REFERENCES app.usuarios (id),
  evento_id        uuid,
  revocado_en      timestamptz,
  motivo_revocacion text,
  FOREIGN KEY (persona_id, organizacion_id) REFERENCES ops.personas (id, organizacion_id),
  FOREIGN KEY (evento_id,  organizacion_id) REFERENCES ops.eventos  (id, organizacion_id),
  CHECK (revocado_en IS NULL OR revocado_en >= otorgado_en)
);
CREATE INDEX consentimientos_persona_ix ON ops.consentimientos (persona_id);

-- ───────── Asistencias ─────────
CREATE TABLE ops.asistencias (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id   uuid NOT NULL,
  evento_id         uuid NOT NULL,
  persona_id        uuid NOT NULL,
  consentimiento_id uuid NOT NULL REFERENCES ops.consentimientos (id),
  metodo            ops.metodo_captura NOT NULL,
  capturado_en      timestamptz NOT NULL,                  -- hora del teléfono (puede sincronizarse después)
  recibido_en       timestamptz NOT NULL DEFAULT now(),    -- hora del servidor
  registrado_por    uuid NOT NULL REFERENCES app.usuarios (id),
  dispositivo_id    uuid REFERENCES app.dispositivos (id),
  op_id_cliente     uuid NOT NULL,                         -- identificador generado en el teléfono: hace idempotente el reintento
  FOREIGN KEY (evento_id,  organizacion_id) REFERENCES ops.eventos  (id, organizacion_id),
  FOREIGN KEY (persona_id, organizacion_id) REFERENCES ops.personas (id, organizacion_id),
  UNIQUE (evento_id, persona_id),                          -- una credencial, una vez por evento
  UNIQUE (organizacion_id, op_id_cliente)
);
CREATE INDEX asistencias_persona_ix ON ops.asistencias (persona_id);
CREATE INDEX asistencias_org_cap_ix ON ops.asistencias (organizacion_id, capturado_en);

-- Regla: solo se registra el día del evento (según la hora de CAPTURA, no la de sincronización).
CREATE FUNCTION ops.fn_asistencia_valida() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  v_fecha date; v_cancelado timestamptz; v_revocado timestamptz; v_tz text;
BEGIN
  SELECT fecha, cancelado_en INTO v_fecha, v_cancelado FROM ops.eventos WHERE id = NEW.evento_id;
  SELECT coalesce(zona_horaria, 'America/Merida') INTO v_tz FROM app.instancia;
  IF v_cancelado IS NOT NULL THEN
    RAISE EXCEPTION 'El evento fue cancelado.' USING ERRCODE = '23514';
  END IF;
  IF (NEW.capturado_en AT TIME ZONE coalesce(v_tz, 'America/Merida'))::date <> v_fecha THEN
    RAISE EXCEPTION 'La captura solo es válida el día del evento (%).', v_fecha USING ERRCODE = '23514';
  END IF;
  IF NEW.capturado_en > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'La hora de captura está en el futuro.' USING ERRCODE = '23514';
  END IF;
  SELECT revocado_en INTO v_revocado FROM ops.consentimientos WHERE id = NEW.consentimiento_id;
  IF v_revocado IS NOT NULL THEN
    RAISE EXCEPTION 'El consentimiento fue revocado.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER asistencias_valida BEFORE INSERT ON ops.asistencias
  FOR EACH ROW EXECUTE FUNCTION ops.fn_asistencia_valida();

-- ───────── Etiquetas de afinidad (dato sensible: preferencia política) ─────────
-- Solo hay una etiqueta vigente por persona; las anteriores quedan como historial.
CREATE TABLE ops.etiquetas_persona (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL,
  persona_id       uuid NOT NULL,
  etiqueta         ops.etiqueta_afinidad NOT NULL,
  partido_id       smallint REFERENCES catalogo.partidos (id),
  base_legal       text NOT NULL,                          -- por qué es lícito registrar esto (lo define el área legal)
  nota             text,
  asignada_por     uuid NOT NULL REFERENCES app.usuarios (id),
  asignada_en      timestamptz NOT NULL DEFAULT now(),
  retirada_en      timestamptz,
  FOREIGN KEY (persona_id, organizacion_id) REFERENCES ops.personas (id, organizacion_id)
);
CREATE UNIQUE INDEX etiqueta_vigente_ux ON ops.etiquetas_persona (persona_id) WHERE retirada_en IS NULL;

-- ───────── Alertas ─────────
-- El mensaje NUNCA lleva datos personales; apunta a la persona por id.
CREATE TABLE ops.alertas (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL REFERENCES app.organizaciones (id),
  evento_id        uuid,
  persona_id       uuid,
  tipo             ops.tipo_alerta NOT NULL,
  nivel            ops.nivel_alerta NOT NULL,
  mensaje          text NOT NULL,
  creada_en        timestamptz NOT NULL DEFAULT now(),
  atendida_por     uuid REFERENCES app.usuarios (id),
  atendida_en      timestamptz,
  FOREIGN KEY (evento_id,  organizacion_id) REFERENCES ops.eventos  (id, organizacion_id),
  FOREIGN KEY (persona_id, organizacion_id) REFERENCES ops.personas (id, organizacion_id)
);
CREATE INDEX alertas_org_pend_ix ON ops.alertas (organizacion_id, creada_en DESC) WHERE atendida_en IS NULL;

-- Alerta automática: alguien etiquetado como "contrario" se registra en un evento.
CREATE FUNCTION ops.fn_alerta_persona_etiquetada() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = ops, app, catalogo, pg_temp AS
$$
DECLARE
  v_etq ops.etiqueta_afinidad; v_partido smallint; v_evento text; v_clave text;
BEGIN
  SELECT e.etiqueta, e.partido_id INTO v_etq, v_partido
  FROM ops.etiquetas_persona e WHERE e.persona_id = NEW.persona_id AND e.retirada_en IS NULL;
  IF v_etq = 'contrario' THEN
    SELECT nombre INTO v_evento FROM ops.eventos WHERE id = NEW.evento_id;
    SELECT clave  INTO v_clave  FROM catalogo.partidos WHERE id = v_partido;
    INSERT INTO ops.alertas (organizacion_id, evento_id, persona_id, tipo, nivel, mensaje)
    VALUES (NEW.organizacion_id, NEW.evento_id, NEW.persona_id, 'persona_etiquetada_presente', 'atencion',
            'Una persona etiquetada como contraria' || coalesce(' (Partido ' || v_clave || ')', '') ||
            ' se registró en ' || v_evento || '.');
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER asistencias_alerta AFTER INSERT ON ops.asistencias
  FOR EACH ROW EXECUTE FUNCTION ops.fn_alerta_persona_etiquetada();

-- ───────── Visitas a secciones (alimentan "cobertura") ─────────
CREATE TABLE ops.visitas_seccion (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id  uuid NOT NULL REFERENCES app.organizaciones (id),
  seccion_id       integer NOT NULL REFERENCES geo.secciones (id),
  fecha            date NOT NULL,
  evento_id        uuid,
  fuente           text NOT NULL DEFAULT 'evento' CHECK (fuente IN ('evento', 'recorrido', 'manual')),
  registrada_por   uuid REFERENCES app.usuarios (id),
  FOREIGN KEY (evento_id, organizacion_id) REFERENCES ops.eventos (id, organizacion_id),
  UNIQUE (organizacion_id, seccion_id, fecha)
);

-- ───────── Pesos y parámetros de la puntuación de afinidad ─────────
CREATE TABLE ops.pesos_valor_evento (
  organizacion_id  uuid NOT NULL REFERENCES app.organizaciones (id),
  valor            ops.valor_evento NOT NULL,
  peso             numeric(6,2) NOT NULL CHECK (peso > 0),
  PRIMARY KEY (organizacion_id, valor)
);

-- Al crear una organización se siembran los valores por defecto del frontend.
CREATE FUNCTION app.fn_semilla_organizacion() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  INSERT INTO ops.pesos_valor_evento (organizacion_id, valor, peso)
  VALUES (NEW.id, 'alto', 3), (NEW.id, 'medio', 2), (NEW.id, 'bajo', 1);
  INSERT INTO app.parametros (organizacion_id, clave, valor)
  VALUES (NEW.id, 'afinidad_escala', 6),     -- afinidad = 100 · (1 − e^(−puntos / escala))
         (NEW.id, 'zona_margen_pts', 10),    -- "Dónde reforzar": margen anterior menor a esto…
         (NEW.id, 'zona_asistentes', 30),    -- …y menos asistentes que esto
         (NEW.id, 'alerta_aforo_pct', 80);   -- avisar al llegar a este % del aforo
  RETURN NEW;
END
$$;
CREATE TRIGGER organizaciones_semilla AFTER INSERT ON app.organizaciones
  FOR EACH ROW EXECUTE FUNCTION app.fn_semilla_organizacion();

-- ───────── Funciones de negocio (SECURITY DEFINER) ─────────
-- El capturista NO puede leer la tabla de personas. Registra y consulta únicamente a través de estas funciones,
-- que validan organización, permiso y reglas por dentro.

CREATE FUNCTION ops.registrar_asistencia(
  p_evento_id uuid, p_nombre text,
  p_clave_cifrada bytea, p_clave_hash bytea, p_clave_ult4 text,
  p_curp_cifrada bytea,  p_curp_hash bytea,  p_version_cifrado smallint,
  p_seccion_numero integer, p_vigencia smallint,
  p_aviso_id smallint, p_metodo_consentimiento ops.metodo_consentimiento,
  p_metodo_captura ops.metodo_captura, p_capturado_en timestamptz,
  p_op_id uuid, p_dispositivo_id uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ops, app, geo, pg_temp AS
$$
DECLARE
  v_org uuid := app.org_actual();
  v_usr uuid := app.usuario_actual();
  v_seccion integer; v_persona uuid; v_consent uuid; v_asist uuid;
BEGIN
  IF v_org IS NULL OR v_usr IS NULL THEN
    RAISE EXCEPTION 'Sesión no válida.' USING ERRCODE = '28000';
  END IF;
  IF NOT app.tiene_permiso('eventos:capturar') THEN
    RAISE EXCEPTION 'No tienes permiso para capturar asistentes.' USING ERRCODE = '42501';
  END IF;

  -- Idempotencia: si el teléfono reintenta la misma operación, se devuelve la misma asistencia.
  SELECT id INTO v_asist FROM ops.asistencias WHERE organizacion_id = v_org AND op_id_cliente = p_op_id;
  IF FOUND THEN RETURN v_asist; END IF;

  PERFORM 1 FROM ops.eventos WHERE id = p_evento_id AND organizacion_id = v_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'El evento no existe.' USING ERRCODE = 'P0002'; END IF;

  IF p_dispositivo_id IS NOT NULL THEN
    PERFORM 1 FROM app.dispositivos WHERE id = p_dispositivo_id AND usuario_id = v_usr AND revocado_en IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Dispositivo no autorizado.' USING ERRCODE = '42501'; END IF;
  END IF;

  SELECT id INTO v_seccion FROM geo.secciones WHERE numero = p_seccion_numero;
  IF v_seccion IS NULL THEN
    RAISE EXCEPTION 'La sección % no existe en el catálogo.', p_seccion_numero USING ERRCODE = '23503';
  END IF;

  INSERT INTO ops.personas (organizacion_id, nombre_completo, clave_elector_cifrada, clave_elector_hash,
                            clave_elector_ult4, curp_cifrada, curp_hash, version_cifrado, seccion_id,
                            vigencia_anio, creada_por)
  VALUES (v_org, p_nombre, p_clave_cifrada, p_clave_hash, p_clave_ult4, p_curp_cifrada, p_curp_hash,
          p_version_cifrado, v_seccion, p_vigencia, v_usr)
  ON CONFLICT (organizacion_id, clave_elector_hash)
    DO UPDATE SET vigencia_anio = EXCLUDED.vigencia_anio
  RETURNING id INTO v_persona;

  INSERT INTO ops.consentimientos (organizacion_id, persona_id, aviso_id, metodo, otorgado_en, recabado_por, evento_id)
  VALUES (v_org, v_persona, p_aviso_id, p_metodo_consentimiento, p_capturado_en, v_usr, p_evento_id)
  RETURNING id INTO v_consent;

  -- Si la persona ya estaba registrada en este evento, el índice único lanza 23505 (la API responde 409).
  INSERT INTO ops.asistencias (organizacion_id, evento_id, persona_id, consentimiento_id, metodo,
                               capturado_en, registrado_por, dispositivo_id, op_id_cliente)
  VALUES (v_org, p_evento_id, v_persona, v_consent, p_metodo_captura,
          p_capturado_en, v_usr, p_dispositivo_id, p_op_id)
  RETURNING id INTO v_asist;

  RETURN v_asist;
END
$$;

-- Lista mínima de registrados en un evento (lo que ve el capturista). Sin datos sensibles.
CREATE FUNCTION ops.listar_registrados_evento(p_evento_id uuid)
RETURNS TABLE (asistencia_id uuid, nombre text, clave_ult4 text, seccion integer, capturado_en timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ops, app, geo, pg_temp AS
$$
DECLARE v_fecha date;
BEGIN
  IF app.org_actual() IS NULL OR NOT app.tiene_permiso('eventos:capturar') THEN
    RAISE EXCEPTION 'No tienes permiso para ver este evento.' USING ERRCODE = '42501';
  END IF;
  SELECT fecha INTO v_fecha FROM ops.eventos WHERE id = p_evento_id AND organizacion_id = app.org_actual();
  IF NOT FOUND THEN RAISE EXCEPTION 'El evento no existe.' USING ERRCODE = 'P0002'; END IF;
  IF app.rol_actual() = 'capturista' AND v_fecha <> app.hoy_local() THEN
    RAISE EXCEPTION 'El capturista solo ve eventos del día.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT a.id, p.nombre_completo, p.clave_elector_ult4, s.numero, a.capturado_en
    FROM ops.asistencias a
    JOIN ops.personas p ON p.id = a.persona_id
    JOIN geo.secciones s ON s.id = p.seccion_id
    WHERE a.evento_id = p_evento_id AND a.organizacion_id = app.org_actual()
    ORDER BY a.capturado_en DESC;
END
$$;

-- Derecho de cancelación: anonimiza a la persona conservando los conteos agregados.
CREATE FUNCTION ops.cancelar_persona(p_persona_id uuid, p_motivo text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ops, app, pg_temp AS
$$
BEGIN
  IF app.org_actual() IS NULL OR NOT app.tiene_permiso('usuarios') THEN
    RAISE EXCEPTION 'Solo un administrador puede cancelar datos personales.' USING ERRCODE = '42501';
  END IF;
  UPDATE ops.personas
     SET nombre_completo = '[cancelado]',
         clave_elector_cifrada = '\x', curp_cifrada = '\x',
         clave_elector_hash = digest(gen_random_bytes(32), 'sha256'),   -- ya no coincide con ninguna credencial real
         curp_hash          = digest(gen_random_bytes(32), 'sha256'),
         clave_elector_ult4 = '----',
         eliminada_en = now()
   WHERE id = p_persona_id AND organizacion_id = app.org_actual() AND eliminada_en IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'La persona no existe o ya fue cancelada.' USING ERRCODE = 'P0002'; END IF;
  UPDATE ops.etiquetas_persona SET retirada_en = now() WHERE persona_id = p_persona_id AND retirada_en IS NULL;
  UPDATE ops.consentimientos   SET revocado_en = now(), motivo_revocacion = p_motivo
   WHERE persona_id = p_persona_id AND revocado_en IS NULL;
END
$$;

-- ───────── Vistas (heredan RLS del usuario que consulta) ─────────
CREATE VIEW ops.v_aforo_evento WITH (security_invoker = true) AS
SELECT e.id AS evento_id, e.organizacion_id, e.aforo,
       count(a.id)::int AS asistentes,
       round(100.0 * count(a.id) / e.aforo, 1) AS pct_aforo
FROM ops.eventos e
LEFT JOIN ops.asistencias a ON a.evento_id = e.id
GROUP BY e.id;

CREATE VIEW ops.v_registros_por_dia WITH (security_invoker = true) AS
SELECT a.organizacion_id,
       (a.capturado_en AT TIME ZONE (SELECT zona_horaria FROM app.instancia))::date AS fecha,
       count(*)::int AS total
FROM ops.asistencias a
GROUP BY 1, 2;

CREATE VIEW ops.v_registros_por_valor WITH (security_invoker = true) AS
SELECT e.organizacion_id, e.valor,
       count(DISTINCT e.id)::int AS eventos,
       count(a.id)::int          AS registros
FROM ops.eventos e
LEFT JOIN ops.asistencias a ON a.evento_id = e.id
GROUP BY e.organizacion_id, e.valor;

CREATE VIEW ops.v_cobertura_municipio WITH (security_invoker = true) AS
SELECT o.id AS organizacion_id, m.id AS municipio_id, m.nombre AS municipio,
       count(s.id)::int AS secciones_total,
       count(v.seccion_id)::int AS secciones_visitadas
FROM app.organizaciones o
CROSS JOIN geo.municipios m
JOIN geo.secciones s ON s.municipio_id = m.id
LEFT JOIN (SELECT DISTINCT organizacion_id, seccion_id FROM ops.visitas_seccion) v
       ON v.organizacion_id = o.id AND v.seccion_id = s.id
GROUP BY o.id, m.id, m.nombre;

-- Una fila por organización y sección: alimenta el mapa, "Dónde reforzar" y las secciones prioritarias.
CREATE VIEW ops.v_seccion_resumen WITH (security_invoker = true) AS
SELECT o.id AS organizacion_id, s.id AS seccion_id, s.numero, s.municipio_id,
       coalesce(att.asistentes, 0)::int AS asistentes,
       (v.seccion_id IS NOT NULL)       AS visitada,
       g.ganador_id, g.margen_pts
FROM app.organizaciones o
CROSS JOIN geo.secciones s
LEFT JOIN (
  SELECT p.organizacion_id, p.seccion_id, count(DISTINCT p.id) AS asistentes
  FROM ops.personas p
  JOIN ops.asistencias a ON a.persona_id = p.id
  WHERE p.eliminada_en IS NULL
  GROUP BY p.organizacion_id, p.seccion_id
) att ON att.organizacion_id = o.id AND att.seccion_id = s.id
LEFT JOIN (SELECT DISTINCT organizacion_id, seccion_id FROM ops.visitas_seccion) v
       ON v.organizacion_id = o.id AND v.seccion_id = s.id
LEFT JOIN electoral.v_resultado_anterior g ON g.seccion_id = s.id;

-- Puntuación de afinidad 0-100 (idéntica a puntuacionAfinidad() del frontend).
CREATE VIEW ops.v_afinidad_persona WITH (security_invoker = true) AS
SELECT p.id AS persona_id, p.organizacion_id,
       count(a.id)::int AS eventos_asistidos,
       coalesce(sum(w.peso), 0) AS puntos,
       round(100 * (1 - exp(-coalesce(sum(w.peso), 0) / coalesce(par.valor, 6))))::int AS afinidad
FROM ops.personas p
LEFT JOIN ops.asistencias a ON a.persona_id = p.id
LEFT JOIN ops.eventos e     ON e.id = a.evento_id
LEFT JOIN ops.pesos_valor_evento w ON w.organizacion_id = p.organizacion_id AND w.valor = e.valor
LEFT JOIN app.parametros par ON par.organizacion_id = p.organizacion_id AND par.clave = 'afinidad_escala'
WHERE p.eliminada_en IS NULL
GROUP BY p.id, p.organizacion_id, par.valor;
```

### 8.5 Permisos, auditoría, roles y RLS (`04_seguridad.sql`)

```sql
-- 04_seguridad.sql · Permisos, auditoría, RLS y roles de base de datos

-- Matriz de permisos (idéntica a src/services/session.tsx)
INSERT INTO app.permisos (clave, descripcion) VALUES
  ('dashboard',       'Ver el panel de resumen'),
  ('eventos:crear',   'Crear y editar eventos'),
  ('eventos:capturar','Registrar asistentes en un evento'),
  ('mapa',            'Ver el mapa y las secciones'),
  ('personas',        'Ver el directorio de personas'),
  ('usuarios',        'Administrar usuarios'),
  ('etiquetar',       'Asignar etiquetas de afinidad');

INSERT INTO app.rol_permisos (rol, permiso)
SELECT 'admin', clave FROM app.permisos;
INSERT INTO app.rol_permisos (rol, permiso)
SELECT 'coordinador', clave FROM app.permisos WHERE clave <> 'usuarios';
INSERT INTO app.rol_permisos VALUES ('capturista', 'eventos:capturar');

-- ───────── Bitácora de auditoría (solo anexar) ─────────
CREATE TABLE audit.bitacora (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ocurrido_en      timestamptz NOT NULL DEFAULT now(),
  organizacion_id  uuid,
  usuario_id       uuid,
  rol              text,
  accion           text NOT NULL,            -- INSERT | UPDATE | DELETE | LECTURA
  tabla            text NOT NULL,
  registro_id      text,
  datos_antes      jsonb,                    -- nunca incluye columnas cifradas ni hashes
  datos_despues    jsonb,
  ip               inet
);
CREATE INDEX bitacora_org_ix ON audit.bitacora (organizacion_id, ocurrido_en DESC);

CREATE FUNCTION audit.fn_registrar() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = audit, app, pg_temp AS
$$
DECLARE
  v_ant jsonb; v_nvo jsonb;
  v_secretos text[] := ARRAY['clave_elector_cifrada','clave_elector_hash','curp_cifrada','curp_hash'];
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') THEN v_ant := to_jsonb(OLD) - v_secretos; END IF;
  IF TG_OP IN ('INSERT','UPDATE') THEN v_nvo := to_jsonb(NEW) - v_secretos; END IF;
  INSERT INTO audit.bitacora (organizacion_id, usuario_id, rol, accion, tabla, registro_id, datos_antes, datos_despues)
  VALUES (app.org_actual(), app.usuario_actual(), current_setting('app.rol', true), TG_OP,
          TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME,
          coalesce((v_nvo ->> 'id'), (v_ant ->> 'id')), v_ant, v_nvo);
  RETURN NULL;
END
$$;

CREATE TRIGGER aud_eventos         AFTER INSERT OR UPDATE OR DELETE ON ops.eventos
  FOR EACH ROW EXECUTE FUNCTION audit.fn_registrar();
CREATE TRIGGER aud_personas        AFTER INSERT OR UPDATE OR DELETE ON ops.personas
  FOR EACH ROW EXECUTE FUNCTION audit.fn_registrar();
CREATE TRIGGER aud_asistencias     AFTER INSERT OR UPDATE OR DELETE ON ops.asistencias
  FOR EACH ROW EXECUTE FUNCTION audit.fn_registrar();
CREATE TRIGGER aud_etiquetas       AFTER INSERT OR UPDATE OR DELETE ON ops.etiquetas_persona
  FOR EACH ROW EXECUTE FUNCTION audit.fn_registrar();
CREATE TRIGGER aud_consentimientos AFTER INSERT OR UPDATE OR DELETE ON ops.consentimientos
  FOR EACH ROW EXECUTE FUNCTION audit.fn_registrar();
CREATE TRIGGER aud_usuarios        AFTER INSERT OR UPDATE OR DELETE ON app.usuarios
  FOR EACH ROW EXECUTE FUNCTION audit.fn_registrar();

-- La bitácora no se edita ni se borra, ni siquiera por el dueño de la aplicación.
CREATE FUNCTION audit.fn_inmutable() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION 'La bitácora es de solo anexar.' USING ERRCODE = '42501'; END $$;
CREATE TRIGGER bitacora_inmutable BEFORE UPDATE OR DELETE ON audit.bitacora
  FOR EACH ROW EXECUTE FUNCTION audit.fn_inmutable();

-- ───────── Roles de base de datos ─────────
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'vot_api') THEN
    CREATE ROLE vot_api NOLOGIN NOBYPASSRLS;           -- la API se conecta con un LOGIN que hereda de este
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'vot_lectura') THEN
    CREATE ROLE vot_lectura NOLOGIN NOBYPASSRLS;       -- analítica / IA: solo lectura, sin datos de identidad
  END IF;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA ops, app, audit FROM PUBLIC;
GRANT USAGE ON SCHEMA catalogo, geo, electoral, app, ops TO vot_api, vot_lectura;
GRANT USAGE ON SCHEMA audit TO vot_api;

-- Referencia: lectura para todos
GRANT SELECT ON ALL TABLES IN SCHEMA catalogo, geo, electoral TO vot_api, vot_lectura;

-- API: operación normal
GRANT SELECT, INSERT, UPDATE ON ops.eventos, ops.etiquetas_persona, ops.alertas, ops.visitas_seccion TO vot_api;
GRANT SELECT ON ops.personas, ops.consentimientos, ops.asistencias, ops.pesos_valor_evento TO vot_api;
GRANT SELECT ON app.organizaciones, app.usuarios, app.permisos, app.rol_permisos, app.parametros,
                app.avisos_privacidad, app.instancia TO vot_api;
GRANT INSERT, UPDATE ON app.usuarios TO vot_api;
GRANT SELECT, INSERT, UPDATE ON app.dispositivos TO vot_api;
GRANT SELECT ON ALL TABLES IN SCHEMA ops TO vot_api;           -- incluye vistas
GRANT INSERT ON audit.bitacora TO vot_api;
GRANT SELECT ON audit.bitacora TO vot_api;

-- Escrituras de personas/asistencias/consentimientos: SOLO mediante las funciones SECURITY DEFINER
REVOKE ALL ON FUNCTION ops.registrar_asistencia FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.listar_registrados_evento FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.cancelar_persona FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.registrar_asistencia, ops.listar_registrados_evento, ops.cancelar_persona TO vot_api;

-- Analítica: solo vistas agregadas (sin nombre, clave ni CURP)
GRANT SELECT ON ops.v_aforo_evento, ops.v_registros_por_dia, ops.v_registros_por_valor,
                ops.v_cobertura_municipio, ops.v_seccion_resumen TO vot_lectura;
GRANT SELECT ON ops.eventos, ops.alertas TO vot_lectura;

-- ───────── Seguridad a nivel de fila (RLS) ─────────
ALTER TABLE ops.eventos          ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.personas         ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.consentimientos  ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.asistencias      ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.etiquetas_persona ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.alertas          ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.visitas_seccion  ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.pesos_valor_evento ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.usuarios         ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.dispositivos     ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.parametros       ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.organizaciones   ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit.bitacora       ENABLE ROW LEVEL SECURITY;

-- Aislamiento por organización en todas las tablas operativas
CREATE POLICY aislamiento ON ops.eventos           USING (organizacion_id = app.org_actual()) WITH CHECK (organizacion_id = app.org_actual());
CREATE POLICY aislamiento ON ops.personas          USING (organizacion_id = app.org_actual()) WITH CHECK (organizacion_id = app.org_actual());
CREATE POLICY aislamiento ON ops.consentimientos   USING (organizacion_id = app.org_actual()) WITH CHECK (organizacion_id = app.org_actual());
CREATE POLICY aislamiento ON ops.asistencias       USING (organizacion_id = app.org_actual()) WITH CHECK (organizacion_id = app.org_actual());
CREATE POLICY aislamiento ON ops.etiquetas_persona USING (organizacion_id = app.org_actual()) WITH CHECK (organizacion_id = app.org_actual());
CREATE POLICY aislamiento ON ops.alertas           USING (organizacion_id = app.org_actual()) WITH CHECK (organizacion_id = app.org_actual());
CREATE POLICY aislamiento ON ops.visitas_seccion   USING (organizacion_id = app.org_actual()) WITH CHECK (organizacion_id = app.org_actual());
CREATE POLICY aislamiento ON ops.pesos_valor_evento USING (organizacion_id = app.org_actual());
CREATE POLICY aislamiento ON app.usuarios          USING (organizacion_id = app.org_actual()) WITH CHECK (organizacion_id = app.org_actual());
CREATE POLICY aislamiento ON app.parametros        USING (organizacion_id = app.org_actual());
CREATE POLICY aislamiento ON app.organizaciones    USING (id = app.org_actual());
CREATE POLICY aislamiento ON app.dispositivos      USING (usuario_id IN (SELECT id FROM app.usuarios WHERE organizacion_id = app.org_actual()));
CREATE POLICY aislamiento ON audit.bitacora        FOR SELECT USING (organizacion_id = app.org_actual() AND app.tiene_permiso('usuarios'));
CREATE POLICY insertar    ON audit.bitacora        FOR INSERT WITH CHECK (true);

-- Reglas por rol sobre las tablas (además del aislamiento)
-- Capturista: ve solo eventos de hoy; no lee personas, etiquetas ni alertas.
CREATE POLICY rol_eventos_lectura ON ops.eventos AS RESTRICTIVE FOR SELECT
  USING (app.rol_actual() <> 'capturista' OR fecha = app.hoy_local());
CREATE POLICY rol_eventos_escritura ON ops.eventos AS RESTRICTIVE FOR INSERT
  WITH CHECK (app.tiene_permiso('eventos:crear'));
CREATE POLICY rol_eventos_update ON ops.eventos AS RESTRICTIVE FOR UPDATE
  USING (app.tiene_permiso('eventos:crear'));
CREATE POLICY rol_personas ON ops.personas AS RESTRICTIVE FOR SELECT
  USING (app.tiene_permiso('personas'));
CREATE POLICY rol_asistencias ON ops.asistencias AS RESTRICTIVE FOR SELECT
  USING (app.tiene_permiso('personas') OR app.tiene_permiso('dashboard'));
CREATE POLICY rol_consent ON ops.consentimientos AS RESTRICTIVE FOR SELECT
  USING (app.tiene_permiso('personas'));
CREATE POLICY rol_etiquetas_lectura ON ops.etiquetas_persona AS RESTRICTIVE FOR SELECT
  USING (app.tiene_permiso('personas'));
CREATE POLICY rol_etiquetas_escritura ON ops.etiquetas_persona AS RESTRICTIVE FOR INSERT
  WITH CHECK (app.tiene_permiso('etiquetar'));
CREATE POLICY rol_etiquetas_update ON ops.etiquetas_persona AS RESTRICTIVE FOR UPDATE
  USING (app.tiene_permiso('etiquetar'));
CREATE POLICY rol_alertas ON ops.alertas AS RESTRICTIVE FOR SELECT
  USING (app.tiene_permiso('dashboard'));
CREATE POLICY rol_usuarios_escritura ON app.usuarios AS RESTRICTIVE FOR INSERT
  WITH CHECK (app.tiene_permiso('usuarios'));
CREATE POLICY rol_usuarios_update ON app.usuarios AS RESTRICTIVE FOR UPDATE
  USING (app.tiene_permiso('usuarios'));
```

### 8.6 Pruebas realizadas

Con un rol sin privilegios especiales (`LOGIN IN ROLE vot_api`) sobre PostgreSQL 16:

| Prueba | Resultado |
|---|---|
| Capturista intenta crear un evento | Rechazado por RLS (`rol_eventos_escritura`). |
| Capturista lee `ops.personas` | 0 filas. |
| Admin crea evento con fecha pasada | Rechazado: «No se pueden crear eventos en fechas pasadas». |
| Capturista registra asistente en evento de hoy | Se crea la asistencia. |
| Mismo asistente otra vez en el mismo evento | Rechazado por índice único. |
| Lista de registrados vía función | Devuelve nombre, últimos 4 de clave, sección; sin datos sensibles. |
| `UPDATE` sobre `audit.bitacora` | Rechazado (solo anexar). |

Pendiente de probar con volumen real: rendimiento de `v_seccion_resumen` (se recomienda convertirla en vista materializada si supera unos miles de secciones × organizaciones) y pruebas de aislamiento con dos organizaciones y datos cruzados.

### 8.7 Consultas de ejemplo

```sql
-- Afinidad por persona (solo coordinación/admin; el capturista no tiene acceso)
SELECT persona_id, eventos_asistidos, puntos, afinidad FROM ops.v_afinidad_persona ORDER BY afinidad DESC LIMIT 20;

-- Dónde reforzar: margen anterior < 10 pts y menos de 30 asistentes
SELECT numero, asistentes, margen_pts
FROM ops.v_seccion_resumen
WHERE margen_pts < 10 AND asistentes < 30
ORDER BY margen_pts, asistentes;

-- Cobertura por municipio
SELECT municipio, secciones_visitadas, secciones_total,
       round(100.0 * secciones_visitadas / secciones_total) AS pct
FROM ops.v_cobertura_municipio ORDER BY pct DESC;

-- Mapa de calor: asistentes por sección con geometría (GeoJSON)
SELECT s.numero, r.asistentes, ST_AsGeoJSON(g.geom)::json AS geom
FROM ops.v_seccion_resumen r
JOIN geo.secciones g ON g.id = r.seccion_id
JOIN geo.secciones s ON s.id = r.seccion_id;
```

---

## 9. API REST propuesta

Prefijo `/api/v1`. JSON. Autenticación `Authorization: Bearer <JWT>`. Errores en formato `{ "codigo", "mensaje" }`.

| Método y ruta | Permiso | Descripción |
|---|---|---|
| `POST /auth/login`, `/auth/refresh`, `/auth/logout` | — | Sesión; MFA si aplica. |
| `GET /yo` | cualquiera | Usuario, rol, permisos, espacio. |
| `GET /eventos?desde&hasta&valor` | `dashboard` / capturista: solo hoy | Lista de eventos. |
| `POST /eventos` | `eventos:crear` | Crea evento (rechaza fechas pasadas). |
| `PATCH /eventos/{id}` | `eventos:crear` | Edita o cancela. |
| `GET /eventos/{id}/asistencias` | `eventos:capturar` | Registrados (campos mínimos). |
| `POST /eventos/{id}/asistencias` | `eventos:capturar` | Registra asistente (idempotente por `op_id`). |
| `GET /personas?q&seccion&etiqueta` | `personas` | Directorio. |
| `GET /personas/{id}` | `personas` | Detalle con historial y afinidad. |
| `PUT /personas/{id}/etiqueta` | `etiquetar` | Asigna etiqueta + base legal. |
| `DELETE /personas/{id}` | `usuarios` | Cancelación ARCO (anonimiza). |
| `GET /secciones` · `GET /secciones/{n}` | `mapa` | Resumen y detalle por sección. |
| `GET /mapa/geojson?capa=asistentes\|margen\|cobertura` | `mapa` | Capas para el mapa. |
| `GET /alertas` · `POST /alertas/{id}/atender` | `dashboard` | Alertas. |
| `GET /panel/resumen` · `/panel/serie` | `dashboard` | Tarjetas y series. |
| `GET/POST/PATCH /usuarios` | `usuarios` | Administración de usuarios. |
| `POST /dispositivos` · `DELETE /dispositivos/{id}` | `usuarios` | Alta y revocación de teléfonos. |
| `POST /sync` | `eventos:capturar` | Envío por lotes de operaciones sin conexión. |

**Códigos de error relevantes:** `409` duplicado en el evento; `422` formato inválido (clave, CURP, vigencia); `403` fuera de día o sin permiso; `404` evento inexistente.

**Mapeo de errores de la base:** `23505` → 409; `23514` → 403/422 según el mensaje; `42501` → 403; `P0002` → 404; `23503` → 422.

---

## 10. Captura en campo y sincronización sin conexión

1. El capturista abre el evento del día y acepta el **aviso de privacidad** con la persona.
2. Escanea la credencial (OCR/QR en el teléfono) o captura manualmente. La **imagen no sale del teléfono**.
3. La app valida formato (clave, CURP, vigencia) y arma la operación con un `op_id` (UUID) y la hora local.
4. La API **cifra** clave y CURP, calcula los hashes y llama a `ops.registrar_asistencia()`.
5. Sin conexión: la operación queda en una cola local (IndexedDB), cifrada con una llave de sesión, y se reenvía en cuanto hay señal.
6. **Idempotencia:** si un reintento llega dos veces, el `op_id` evita duplicados y devuelve la misma asistencia.
7. La hora que cuenta para «día del evento» es `capturado_en`, no la hora de llegada al servidor.

Seguridad en el teléfono: cola cifrada, bloqueo de pantalla requerido, cierre de sesión por inactividad, revocación remota del dispositivo, y limpieza de la cola tras sincronizar.

---

## 11. Mapas, secciones y resultados históricos

- **Geografía:** secciones, distritos y municipios de Yucatán a partir de la cartografía electoral del INE (cargar a `geo.*`).
- **Resultados históricos:** IEPAC (local) e INE (federal) por sección → `electoral.*`. Cada elección guarda su `fuente`.
- **Capas del mapa:** (a) asistentes por sección (calor), (b) margen de la elección anterior, (c) cobertura (visitada / no visitada), (d) «dónde reforzar».
- **Privacidad:** el mapa trabaja a nivel de **sección**, nunca de domicilio. Evitar mostrar conteos muy pequeños (por ejemplo < 5) para no identificar personas en secciones diminutas.
- **Mosaicos:** OpenStreetMap solo en desarrollo; producción con proveedor licenciado.

---

## 12. Padrón electoral: consulta aislada

El usuario confirmó que el acceso a la base del padrón está autorizado. Diseño de seguridad recomendado:

- Servicio y base **separados** de `vot_campana`/`vot_gobierno`, en modo **solo lectura**.
- Uso **únicamente para consulta puntual** (verificar que una credencial existe o está vigente), nunca para volcarlo a las tablas operativas ni para cruzarlo masivamente con programas de gobierno.
- Cada consulta queda en la bitácora con usuario, hora y motivo.
- Límite de consultas por usuario y alertas por patrones de extracción masiva.
- Credenciales propias y rotadas; ninguna se comparte por chat ni se guarda en el repositorio.

---

## 13. IA: consultas, reportes y análisis de fotos

Fase posterior. Principios:

- La IA accede con el rol **`vot_lectura`**: solo vistas **agregadas**, sin nombre, clave ni CURP.
- **Consultas en lenguaje natural** → la IA genera SQL de solo lectura sobre vistas aprobadas, con tiempo y filas máximos; la API valida el SQL antes de ejecutarlo.
- **Reportes** (por municipio, por evento, comparativos) generados desde consultas auditadas.
- **Análisis de fotos de eventos:** estimación de asistencia o cobertura sin identificar personas (sin reconocimiento facial).
- Toda salida de IA se etiqueta como generada y se registra en la bitácora.

---

## 14. Operación

| Tema | Recomendación |
|---|---|
| Entornos | `dev` (datos ficticios), `staging` (datos sintéticos), `prod`. Bases separadas por espacio en cada entorno. |
| Migraciones | Un archivo por cambio, versionado (Alembic o similar); el SQL de la sección 8 es la migración inicial. |
| Respaldos | Diarios cifrados + PITR; prueba de restauración mensual; retención definida con el área legal. |
| Llaves | KMS; rotación periódica usando `version_cifrado`; la pimienta del HMAC nunca en la base. |
| Monitoreo | Métricas de API, errores, latencia, intentos fallidos de login, picos de consultas al padrón. |
| Retención | Plazo máximo de conservación de personas inactivas y de la bitácora, definido con el área legal. |
| Cierre de campaña | Procedimiento para cancelar o anonimizar datos al terminar el proceso electoral. |
| Pruebas | Unitarias de reglas (día del evento, duplicados, afinidad), de aislamiento (dos organizaciones) y de permisos por rol. |

---

## 15. Plan por fases

| Fase | Contenido |
|---|---|
| 0. Hecha | Frontend con datos ficticios, diseño y gráficas, mapa base. |
| 1. Base de datos | Decidir alojamiento; crear `vot_campana` y `vot_gobierno` con el SQL de la sección 8; cargar geografía y resultados históricos. |
| 2. API | FastAPI con autenticación, contexto de sesión, endpoints de eventos y captura, cifrado con KMS. |
| 3. Conectar frontend | Sustituir `services/api.ts` por llamadas reales; pruebas de punta a punta. |
| 4. Móvil | PWA de captura con cola offline y escaneo de credencial. |
| 5. Mapas avanzados | Capas por sección, «dónde reforzar», cobertura. |
| 6. Endurecimiento | MFA, auditoría revisada, pruebas de penetración, aviso de privacidad aprobado. |
| 7. IA | Consultas en lenguaje natural, reportes y análisis de fotos. |

---

## 16. Decisiones pendientes

1. **Alojamiento de la base:** Supabase o servidor propio / nube privada.
2. **Confirmar FastAPI** como backend (frente a otra opción).
3. **Aviso de privacidad** y base legal de etiquetas: redacción con el abogado.
4. **Plazos de retención** de personas, bitácora y respaldos.
5. **Catálogo oficial de partidos** (hoy A, B, C ficticios).
6. **Proveedor de mosaicos** de mapa para producción.
7. **¿Conservar la imagen de la credencial?** Recomendado no; si sí, cifrada y con plazo.

---

## 17. Glosario

- **INE:** Instituto Nacional Electoral. **IEPAC:** Instituto Electoral y de Participación Ciudadana de Yucatán.
- **Padrón electoral / lista nominal:** registros de ciudadanos del INE.
- **Clave de elector:** identificador de 18 caracteres impreso en la credencial. **CURP:** clave única de registro de población.
- **Sección electoral:** unidad geográfica mínima del INE; base de los mapas.
- **RLS:** seguridad a nivel de fila de PostgreSQL. **PostGIS:** extensión geoespacial.
- **KMS:** servicio de gestión de llaves. **PITR:** recuperación a un punto en el tiempo.
- **ARCO:** derechos de acceso, rectificación, cancelación y oposición.
