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
