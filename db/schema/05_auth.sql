-- 05_auth.sql · Credenciales (Argon2id) y refresh tokens aislados para FastAPI
-- vot_api nunca tiene SELECT directo sobre app.credenciales ni app.refresh_tokens;
-- interactúa únicamente mediante estas funciones SECURITY DEFINER.

CREATE TABLE app.credenciales (
  usuario_id     uuid PRIMARY KEY REFERENCES app.usuarios (id) ON DELETE CASCADE,
  password_hash  text NOT NULL,
  actualizada_en timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app.refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id  uuid NOT NULL REFERENCES app.usuarios (id) ON DELETE CASCADE,
  token_hash  bytea NOT NULL UNIQUE,
  expira_en   timestamptz NOT NULL,
  revocado_en timestamptz,
  creado_en   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_usuario_ix ON app.refresh_tokens (usuario_id) WHERE revocado_en IS NULL;

REVOKE ALL ON app.credenciales, app.refresh_tokens FROM PUBLIC, vot_api, vot_lectura;

-- Búsqueda puntual durante login (cuando aún no existe contexto RLS de sesión).
CREATE FUNCTION app.autenticar_por_correo(p_correo citext)
RETURNS TABLE (
  id uuid,
  organizacion_id uuid,
  nombre text,
  correo text,
  rol app.rol_usuario,
  activo boolean,
  password_hash text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS
$$
  SELECT u.id, u.organizacion_id, u.nombre, u.correo::text, u.rol, u.activo, c.password_hash
  FROM app.usuarios u
  JOIN app.credenciales c ON c.usuario_id = u.id
  WHERE u.correo = p_correo
  LIMIT 1
$$;

CREATE FUNCTION app.obtener_usuario_sesion(p_usuario_id uuid)
RETURNS TABLE (
  id uuid,
  organizacion_id uuid,
  nombre text,
  correo text,
  rol app.rol_usuario,
  activo boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS
$$
  SELECT u.id, u.organizacion_id, u.nombre, u.correo::text, u.rol, u.activo
  FROM app.usuarios u
  WHERE u.id = p_usuario_id
  LIMIT 1
$$;

CREATE FUNCTION app.registrar_ultimo_acceso(p_usuario_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = app, pg_temp AS
$$
  UPDATE app.usuarios SET ultimo_acceso = now() WHERE id = p_usuario_id
$$;

CREATE FUNCTION app.establecer_password(p_usuario_id uuid, p_password_hash text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS
$$
DECLARE v_org uuid;
BEGIN
  IF app.org_actual() IS NULL OR NOT app.tiene_permiso('usuarios') THEN
    RAISE EXCEPTION 'Solo un administrador puede asignar contraseñas.' USING ERRCODE = '42501';
  END IF;
  SELECT organizacion_id INTO v_org FROM app.usuarios WHERE id = p_usuario_id;
  IF NOT FOUND OR v_org <> app.org_actual() THEN
    RAISE EXCEPTION 'Usuario no encontrado en la organización.' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO app.credenciales (usuario_id, password_hash)
  VALUES (p_usuario_id, p_password_hash)
  ON CONFLICT (usuario_id) DO UPDATE
    SET password_hash = EXCLUDED.password_hash,
        actualizada_en = now();
END
$$;

CREATE FUNCTION app.guardar_refresh_token(p_usuario_id uuid, p_token_hash bytea, p_expira_en timestamptz) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = app, pg_temp AS
$$
  INSERT INTO app.refresh_tokens (usuario_id, token_hash, expira_en)
  VALUES (p_usuario_id, p_token_hash, p_expira_en)
$$;

CREATE FUNCTION app.consumir_refresh_token(p_token_hash bytea)
RETURNS TABLE (usuario_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS
$$
BEGIN
  RETURN QUERY
    UPDATE app.refresh_tokens rt
       SET revocado_en = now()
     WHERE rt.token_hash = p_token_hash
       AND rt.revocado_en IS NULL
       AND rt.expira_en > now()
    RETURNING rt.usuario_id;
END
$$;

CREATE FUNCTION app.revocar_refresh_token(p_token_hash bytea) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = app, pg_temp AS
$$
  UPDATE app.refresh_tokens
     SET revocado_en = now()
   WHERE token_hash = p_token_hash AND revocado_en IS NULL
$$;

CREATE FUNCTION app.cambiar_mi_password(p_password_hash text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS
$$
DECLARE v_usr uuid := app.usuario_actual();
BEGIN
  IF v_usr IS NULL OR app.org_actual() IS NULL THEN
    RAISE EXCEPTION 'Sesión no válida.' USING ERRCODE = '28000';
  END IF;
  INSERT INTO app.credenciales (usuario_id, password_hash)
  VALUES (v_usr, p_password_hash)
  ON CONFLICT (usuario_id) DO UPDATE
    SET password_hash = EXCLUDED.password_hash,
        actualizada_en = now();
END
$$;

CREATE FUNCTION app.actualizar_configuracion(
  p_afinidad_escala numeric,
  p_zona_margen_pts numeric,
  p_zona_asistentes numeric,
  p_alerta_aforo_pct numeric,
  p_peso_alto numeric,
  p_peso_medio numeric,
  p_peso_bajo numeric
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, ops, pg_temp AS
$$
DECLARE v_org uuid := app.org_actual();
BEGIN
  IF v_org IS NULL OR NOT app.tiene_permiso('usuarios') THEN
    RAISE EXCEPTION 'Solo un administrador puede modificar la configuración.' USING ERRCODE = '42501';
  END IF;
  IF p_afinidad_escala <= 0 OR p_zona_margen_pts < 0 OR p_zona_asistentes < 0
     OR p_alerta_aforo_pct <= 0 OR p_alerta_aforo_pct > 100
     OR p_peso_alto <= 0 OR p_peso_medio <= 0 OR p_peso_bajo <= 0 THEN
    RAISE EXCEPTION 'Todos los parámetros deben ser valores positivos válidos.' USING ERRCODE = '23514';
  END IF;

  INSERT INTO app.parametros (organizacion_id, clave, valor) VALUES
    (v_org, 'afinidad_escala', p_afinidad_escala),
    (v_org, 'zona_margen_pts', p_zona_margen_pts),
    (v_org, 'zona_asistentes', p_zona_asistentes),
    (v_org, 'alerta_aforo_pct', p_alerta_aforo_pct)
  ON CONFLICT (organizacion_id, clave) DO UPDATE SET valor = EXCLUDED.valor;

  INSERT INTO ops.pesos_valor_evento (organizacion_id, valor, peso) VALUES
    (v_org, 'alto', p_peso_alto),
    (v_org, 'medio', p_peso_medio),
    (v_org, 'bajo', p_peso_bajo)
  ON CONFLICT (organizacion_id, valor) DO UPDATE SET peso = EXCLUDED.peso;
END
$$;

REVOKE ALL ON FUNCTION
  app.autenticar_por_correo,
  app.obtener_usuario_sesion,
  app.registrar_ultimo_acceso,
  app.establecer_password,
  app.guardar_refresh_token,
  app.consumir_refresh_token,
  app.revocar_refresh_token,
  app.cambiar_mi_password,
  app.actualizar_configuracion
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  app.autenticar_por_correo,
  app.obtener_usuario_sesion,
  app.registrar_ultimo_acceso,
  app.establecer_password,
  app.guardar_refresh_token,
  app.consumir_refresh_token,
  app.revocar_refresh_token,
  app.cambiar_mi_password,
  app.actualizar_configuracion
TO vot_api;
