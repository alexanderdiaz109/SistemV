-- seed_dev.sql · Datos ficticios de desarrollo (NO usar en producción)
-- Crea catálogos, secciones de muestra en Yucatán, elección histórica,
-- aviso de privacidad v1.0, organización demo, usuarios demo (clave: Demo1234!)
-- y eventos de ejemplo.

-- 1. Partidos ficticios (A, B, C)
INSERT INTO catalogo.partidos (clave, nombre, color_hex) VALUES
  ('A', 'Partido A', '#2563EB'),
  ('B', 'Partido B', '#EA580C'),
  ('C', 'Partido C', '#0D9488')
ON CONFLICT (clave) DO NOTHING;

-- 2. Municipios de Yucatán (muestra inicial)
INSERT INTO geo.municipios (clave_inegi, nombre) VALUES
  ('050', 'Mérida'),
  ('059', 'Progreso'),
  ('102', 'Valladolid'),
  ('096', 'Tizimín'),
  ('089', 'Ticul'),
  ('040', 'Izamal'),
  ('052', 'Motul')
ON CONFLICT (clave_inegi) DO NOTHING;

-- 3. Secciones electorales de muestra con polígono mínimo (genera centroide automáticamente)
WITH sec_seed(numero, clave_inegi, lng, lat) AS (
  VALUES
    (101, '050', -89.6230, 20.9674),
    (102, '050', -89.6150, 20.9750),
    (103, '050', -89.6350, 20.9580),
    (104, '050', -89.5980, 20.9850),
    (105, '050', -89.6420, 20.9920),
    (201, '059', -89.6650, 21.2820),
    (202, '059', -89.6550, 21.2780),
    (301, '102', -88.2010, 20.6890),
    (302, '102', -88.1920, 20.6950),
    (401, '096', -88.1510, 21.1420),
    (501, '089', -89.5340, 20.3980),
    (601, '040', -89.0180, 20.9340),
    (701, '052', -89.2830, 21.0960)
)
INSERT INTO geo.secciones (numero, municipio_id, geom)
SELECT s.numero,
       m.id,
       ST_Multi(
         ST_MakeEnvelope(s.lng - 0.004, s.lat - 0.004, s.lng + 0.004, s.lat + 0.004, 4326)
       )
FROM sec_seed s
JOIN geo.municipios m ON m.clave_inegi = s.clave_inegi
ON CONFLICT (numero) DO NOTHING;

-- 4. Elección histórica de muestra + resultados por sección
INSERT INTO electoral.elecciones (anio, tipo, fecha, fuente)
VALUES (2024, 'ayuntamiento', '2024-06-02', 'IEPAC Yucatán (datos ficticios dev)')
ON CONFLICT (anio, tipo) DO NOTHING;

WITH e AS (SELECT id FROM electoral.elecciones WHERE anio = 2024 AND tipo = 'ayuntamiento'),
     pA AS (SELECT id FROM catalogo.partidos WHERE clave = 'A'),
     pB AS (SELECT id FROM catalogo.partidos WHERE clave = 'B'),
     pC AS (SELECT id FROM catalogo.partidos WHERE clave = 'C')
INSERT INTO electoral.resultados_seccion (eleccion_id, seccion_id, partido_id, votos)
SELECT e.id, s.id, p.pid, p.votos
FROM e
CROSS JOIN geo.secciones s
CROSS JOIN LATERAL (
  VALUES
    ((SELECT id FROM pA), 420 + (s.numero % 7) * 25),
    ((SELECT id FROM pB), 390 + (s.numero % 5) * 30),
    ((SELECT id FROM pC), 140 + (s.numero % 3) * 20)
) AS p(pid, votos)
ON CONFLICT (eleccion_id, seccion_id, partido_id) DO NOTHING;

REFRESH MATERIALIZED VIEW electoral.mv_ganador_seccion;

-- 5. Aviso de privacidad inicial
INSERT INTO app.avisos_privacidad (version, resumen, vigente_desde)
VALUES ('v1.0', 'Aviso de privacidad simplificado para registro de asistencia en eventos.', '2026-01-01')
ON CONFLICT (version) DO NOTHING;

-- 6. Organización, usuarios y eventos demo
DO $$
DECLARE
  v_org uuid;
  v_admin uuid;
  v_coord uuid;
  v_cap uuid;
  v_merida smallint;
  v_tizimin smallint;
  v_sec101 integer;
  v_sec401 integer;
  v_hoy date := app.hoy_local();
  -- Hash Argon2id DEV ONLY para 'Demo1234!'
  v_dev_hash text := '$argon2id$v=19$m=65536,t=3,p=4$jC9rKgKhslfkr7veBPIruQ$MPnb5727Uktx7D7iO0LDR34zV7LJn6JNA4TJU4HVdx4';
  v_espacio app.espacio;
BEGIN
  SELECT espacio INTO v_espacio FROM app.instancia LIMIT 1;

  INSERT INTO app.organizaciones (nombre, partido_id)
  VALUES (
    CASE WHEN v_espacio = 'campana' THEN 'Campaña Yucatán Demo' ELSE 'Gobierno Yucatán Demo' END,
    (SELECT id FROM catalogo.partidos WHERE clave = 'A')
  )
  ON CONFLICT (nombre) DO UPDATE SET nombre = EXCLUDED.nombre
  RETURNING id INTO v_org;

  INSERT INTO app.usuarios (organizacion_id, nombre, correo, rol)
  VALUES (v_org, 'Administrador General', 'admin@ejemplo.mx', 'admin')
  ON CONFLICT (correo) DO UPDATE SET nombre = EXCLUDED.nombre
  RETURNING id INTO v_admin;

  INSERT INTO app.usuarios (organizacion_id, nombre, correo, rol, creado_por)
  VALUES (v_org, 'Coordinadora Zona Centro', 'coord.centro@ejemplo.mx', 'coordinador', v_admin)
  ON CONFLICT (correo) DO UPDATE SET nombre = EXCLUDED.nombre
  RETURNING id INTO v_coord;

  INSERT INTO app.usuarios (organizacion_id, nombre, correo, rol, creado_por)
  VALUES (v_org, 'Capturista 01', 'cap01@ejemplo.mx', 'capturista', v_admin)
  ON CONFLICT (correo) DO UPDATE SET nombre = EXCLUDED.nombre
  RETURNING id INTO v_cap;

  INSERT INTO app.credenciales (usuario_id, password_hash)
  VALUES (v_admin, v_dev_hash), (v_coord, v_dev_hash), (v_cap, v_dev_hash)
  ON CONFLICT (usuario_id) DO NOTHING;

  SELECT id INTO v_merida  FROM geo.municipios WHERE clave_inegi = '050';
  SELECT id INTO v_tizimin FROM geo.municipios WHERE clave_inegi = '096';
  SELECT id INTO v_sec101  FROM geo.secciones  WHERE numero = 101;
  SELECT id INTO v_sec401  FROM geo.secciones  WHERE numero = 401;

  IF NOT EXISTS (SELECT 1 FROM ops.eventos WHERE organizacion_id = v_org) THEN
    INSERT INTO ops.eventos (organizacion_id, nombre, tipo, fecha, hora, lugar, municipio_id, seccion_id, valor, aforo, creado_por)
    VALUES
      (v_org,
       CASE WHEN v_espacio = 'campana' THEN 'Encuentro vecinal Col. Centro' ELSE 'Jornada de atención ciudadana' END,
       CASE WHEN v_espacio = 'campana' THEN 'Discurso del candidato' ELSE 'Atención ciudadana' END,
       v_hoy, '18:00', 'Parque principal', v_merida, v_sec101, 'alto', 400, v_admin),
      (v_org,
       CASE WHEN v_espacio = 'campana' THEN 'Foro con productores' ELSE 'Entrega de apoyos al campo' END,
       CASE WHEN v_espacio = 'campana' THEN 'Foro temático' ELSE 'Entrega de apoyos' END,
       v_hoy + 3, '17:00', 'Casa ejidal', v_tizimin, v_sec401, 'medio', 250, v_coord);
  END IF;
END $$;
