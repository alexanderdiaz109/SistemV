# Mejoras pendientes

Lista viva de cambios a hacer. Cada punto: qué falla, qué se espera y cómo saber que quedó.
Estado: [ ] pendiente · [~] en curso · [x] hecho

## Interfaz

- [x] **Login: mostrar/ocultar contraseña** (hecho 2026-12-08/09, extraído como `PasswordInput` reutilizable en Login, Usuarios y Cambio de contraseña)
  - Hoy: el campo tiene botón de ojo accesible con teclado y etiqueta ("Mostrar contraseña" / "Ocultar contraseña").

- [x] **Aprovechar todo el ancho de la pantalla** (hecho 2026-12-08/09)
  - Contenido fluido sin ancho máximo fijo (`--pad-x`), `.ev-grid` de 2+ columnas desde pantallas medianas-grandes, `.map-wrap` a todo el alto disponible, columnas adicionales en Personas (`.col-wide`) y tamaño de letra base fijo.

- [x] **Mapa: centrar y hacer zoom automático** sobre las secciones con datos (hecho 2026-12-09)
  - `AjustaVista` encuadra automáticamente los polígonos/puntos visibles al cargar o filtrar municipio, más botón **Centrar** para reencuadrar en cualquier momento.

- [x] **Cambio de contraseña propio, edición de rol/clave en Usuarios, parámetros de organización, bitácora de auditoría y alerta automática de aforo** (hecho 2026-12-09)
  - `POST /api/v1/auth/cambiar-password`, `GET/PUT /api/v1/configuracion` (conectado a `Dashboard`), `GET /api/v1/auditoria`, alerta `aforo_cercano` al superar `alerta_aforo_pct` y pestañas de Parámetros / Bitácora en `Users.tsx`.

## Backend y base de datos

- [x] **Corregir `ops.cancelar_persona`** (hecho 2026-12-08, probado con PostgreSQL real) (borrado/anonimización por solicitud ARCO)
  - Hoy: falla con "function gen_random_bytes does not exist".
  - Arreglo: en `db/schema/03_ops.sql` reemplazar `digest(gen_random_bytes(32), 'sha256')` por `sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8'))`.
  - Recrear la base después: `docker compose down -v` y `docker compose up -d --build`.

- [x] **Publicar puertos solo en local** (hecho 2026-12-08)
  - Hoy: Postgres (5432) y backend (8000) quedan abiertos a la red con contraseñas de desarrollo.
  - Arreglo: en `docker-compose.yml` usar `127.0.0.1:5432:5432` y `127.0.0.1:8000:8000`.

## Seguridad (antes de usar datos reales)

- [x] Límite de intentos de login y bloqueo temporal (5 fallos por correo+IP → 15 min; hecho 2026-12-08). Limitación: el conteo vive en la memoria del proceso; con varios servidores hay que moverlo a la base o a Redis.
- [x] Verificar el rol y que el usuario siga activo en la base en cada petición (hecho 2026-12-08).
- [~] CORS: métodos y cabeceras ya acotados (2026-12-08). Falta definir `CORS_ORIGINS` con el dominio real al desplegar; en prod el backend se niega a arrancar con localhost.
- [ ] Llaves de cifrado y pimienta en un gestor de secretos, no en variables de entorno planas.
- [~] Cambiar contraseñas y llaves por defecto (`Demo1234!`, `vot_dev_pass`, llaves de desarrollo). En prod el backend ya se niega a arrancar con las de desarrollo; falta crear las reales y no cargar `seed_dev.sql`.
- [ ] Exigir bloqueo de pantalla en los teléfonos del personal (la cola sin conexión vive en el aparato).

## Lectura de la credencial (lo más importante para el campo)

- [~] **Lectura real de la credencial** (2026-12-08; reforzada 2026-12-10 y 2026-12-11): construida con OCR dentro del teléfono (`tesseract.js` autoalojado), validación cruzada clave/CURP/dígito verificador y pantalla de revisión que marca lo dudoso; ahora incluye visor de cámara en vivo con marco guía proporción CR-80 (`CamaraINE.tsx`) con recorte PNG exacto, toque para enfocar, linterna y respaldo de galería, eliminación morfológica de sombras + umbralización Sauvola (`leerCredencial.ts`) y detección geométrica 2D por cajas de palabras en `parseCredencial.ts` (vigencia en rango `YYYY-YYYY`, `SECCIÓN` tabular/multilínea, bloqueo de encabezados, corrección de dígitos en nombres, extracción desde línea 2 del MRZ y fusión palabra por palabra frente/reverso). **Falta confirmar en campo la versión final** con fotos reales de distintos modelos de INE. Notas de la investigación (2026-12-08):
  - Las credenciales emitidas desde finales de 2019 traen tres códigos QR atrás. Dos están cifrados por el INE y solo los lee la app del INE o instituciones con convenio; el tercero lleva a servicios del INE. No sirven para sacar la clave de elector.
  - Lo que sí es público es el texto impreso: nombre, clave de elector, CURP, sección y vigencia (adelante) y la zona de lectura mecánica (atrás).
  - Camino recomendado: OCR en el propio teléfono sobre la foto, con la pantalla de revisión obligatoria antes de guardar (la imagen no sale del aparato). Evaluar librerías de OCR en el navegador y medir su exactitud con credenciales de prueba.
  - Camino alternativo: gestionar un convenio con el INE para leer los QR. Es lento y depende de ellos; consultarlo con el abogado.

## Despliegue

- [x] Catálogo de 106 municipios de Yucatán cargado siempre; herramientas `agregar-seccion` e `importar-secciones` (2026-12-08).
- [ ] **Cargar el catálogo oficial de secciones** (CSV del INE) y la cartografía (polígonos). Mientras falte, las secciones hay que darlas de alta una por una.
- [ ] Decidir con Jorge: ¿se permite que el sistema dé de alta una sección desconocida al capturar, o solo el administrador? (hoy: solo el administrador por herramienta).
- [x] Ajuste de tamaños para celular (tipografía, tarjetas, tablas con desplazamiento lateral).
- [x] `docker-compose.prod.yml`, Caddy (HTTPS, cabeceras de seguridad, CSP), túnel opcional, `scripts/generar_env.py`, `scripts/admin_tools.py` y `docs/DESPLIEGUE.md` (2026-12-08). Probado: Caddy + API + navegador sin violaciones de CSP, mensajes de bloqueo y cambio de claves. Construcción en Docker, arranque en prod y túnel probados por Alexander el 2026-12-08.
- [ ] Probar en un celular real con el túnel: cámara, instalación de la PWA, captura sin conexión (plan en `docs/PENDIENTES_Y_PRUEBAS.md`).
- [ ] Respaldos automáticos y prueba de restauración.

## Pendientes de datos

- [ ] Cargar cartografía real de secciones de Yucatán (INE) con el importador.
- [ ] Cargar resultados históricos reales (IEPAC / INE).
- [ ] Definir catálogo oficial de partidos (hoy A, B, C ficticios).
- [ ] Definir proveedor de mosaicos del mapa para producción (hoy OpenStreetMap, solo desarrollo).

## Cómo anotar un cambio nuevo

Copia esta plantilla:

- [ ] **Título corto**
  - Hoy:
  - Esperado:
  - Listo cuando:
