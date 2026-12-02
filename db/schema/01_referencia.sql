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
