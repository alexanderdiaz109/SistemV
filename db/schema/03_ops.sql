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
         clave_elector_hash = sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')),
         curp_hash          = sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')),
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
