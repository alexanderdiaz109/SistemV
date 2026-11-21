# Vot · Frontend

Sistema web para gestión de eventos de campaña (React + TypeScript + Vite).
**Estado:** prototipo funcional con datos ficticios en memoria. Aún no hay backend ni base de datos.

## Ejecutar

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
npm run build      # revisa tipos y compila
```

## Qué incluye

| Pantalla | Ruta | Notas |
|---|---|---|
| Resumen | `/` | KPIs, próximos eventos, alertas, eventos por valor |
| Eventos | `/eventos` | Crear (no fechas pasadas). Captura **solo se abre el día del evento** |
| Captura móvil | `/eventos/:id/captura` | Foto frente/reverso → revisión → consentimiento → registro. Validación de clave de elector, CURP, sección y vigencia. Detecta duplicados en el evento |
| Mapa | `/mapa` | Por **sección** (agregado): asistencia, histórico y cobertura. Secciones prioritarias |
| Personas | `/personas` | Búsqueda, etiquetas manuales, puntuación de afinidad por reglas |
| Usuarios y roles | `/usuarios` | Matriz de permisos (admin / coordinador / capturista) |

Dos espacios con tema propio y datos separados: **Campaña** (azul) y **Gobierno** (violeta).
Modo claro y oscuro (sigue al sistema; se cambia con el icono de la luna/sol).
El rol y el espacio se cambian desde la interfaz solo para la demostración.

## Diseño

- **Identidad:** marca en punto de cruz (bordado yucateco) y una banda bordada en la portada. Paleta fría tipo cal de Mérida.
- **Tipografía:** Bricolage Grotesque (títulos y cifras) + Instrument Sans (interfaz). Van empaquetadas con la app (`@fontsource-variable`), así que funcionan sin internet.
- **Colores de datos:** `src/theme.ts`. Los 3 partidos (identidad, todos los pares) y las escalas de valor del evento (ordinal, azul y violeta) se validaron con el script de paletas en claro y oscuro. Los colores de interfaz están en `src/styles.css`.
- **Gráficas** (`src/components/charts/`, SVG propio, sin librería): línea/área, medidores por fila, barra segmentada, dispersión y sparkline. Todas tienen ayuda al pasar el cursor, y las principales una vista **Tabla** como alternativa accesible. La línea se recorre con las flechas del teclado.
- El valor del evento se muestra con un glifo de tres barras (no solo color) y una escala de un solo tono, sin semáforo.

## Estructura

```
src/
  services/api.ts        ← ÚNICO punto de acceso a datos. Aquí se conecta la BD/API real
  services/scoring.ts    ← valor de eventos, regla del día, puntuación de afinidad
  services/validators.ts ← validaciones de credencial
  services/session.tsx   ← roles, permisos, espacio y modo (demo; sustituir por login real)
  theme.ts               ← colores de datos validados (claro/oscuro, campaña/gobierno)
  components/charts/     ← gráficas
  data/mock.ts           ← datos ficticios
  pages/ components/
```

## Pendiente / decisiones abiertas

- **Base de datos y backend** (sin decidir). Al elegir, reemplazar las funciones de `services/api.ts`.
- **Login real** y permisos aplicados también en el servidor (la UI por sí sola no protege nada).
- **OCR del INE**: hoy el botón "Leer datos (demo)" rellena datos de ejemplo.
- **Modo sin conexión real (PWA)**: la cola actual es solo en memoria. En producción, IndexedDB **cifrado**; nunca guardar datos personales en `localStorage`.
- Las fotos del INE no se guardan ni se envían; solo se previsualizan. Definir con el abogado si se conservan.
- El mapa usa teselas de OpenStreetMap (requiere internet; sin llave, solo para desarrollo y uso ligero). Para producción configura `VITE_TILES_URL` (ver `.env.example`) con un proveedor propio o aloja las teselas. Para uso sin conexión habrá que alojar las teselas. Hoy son círculos por sección.
- Mapa de calor: hoy círculos por sección. Se pueden usar polígonos de secciones cuando se tengan.
- Partidos genéricos (A/B/C) hasta definir el catálogo.
