-- 00_base.sql · Extensiones, esquemas y tipos enumerados
-- Se ejecuta con el rol propietario de migraciones en CADA base de datos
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
CREATE TYPE ops.valor_evento          AS ENUM ('alto', 'medio', 'bajo');
CREATE TYPE ops.etiqueta_afinidad     AS ENUM ('propio', 'afin', 'indeciso', 'contrario');
CREATE TYPE ops.metodo_captura        AS ENUM ('escaneo', 'manual');
CREATE TYPE ops.metodo_consentimiento AS ENUM ('aviso_en_app', 'firma', 'verbal_registrado');
CREATE TYPE ops.tipo_alerta           AS ENUM ('persona_etiquetada_presente', 'aforo_cercano', 'otro');
CREATE TYPE ops.nivel_alerta          AS ENUM ('info', 'atencion');

-- Geografía y elecciones
CREATE TYPE geo.tipo_distrito        AS ENUM ('federal', 'local');
CREATE TYPE electoral.tipo_eleccion  AS ENUM
  ('presidencia', 'senaduria', 'diputacion_federal', 'gubernatura', 'diputacion_local', 'ayuntamiento');
