-- 02_app.sql · Instancia, organizaciones, usuarios, permisos, dispositivos y parámetros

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
COMMENT ON TABLE app.usuarios IS 'La contraseña NO vive aquí: la maneja el proveedor de identidad o app.credenciales (Argon2id).';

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
