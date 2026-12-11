/**
 * Lectura de la credencial con OCR que corre DENTRO del teléfono (tesseract.js, WebAssembly).
 * Las fotos no se envían a ningún servidor: solo se envían los datos que la persona confirma.
 */
import type { Worker } from 'tesseract.js'
import { lecturaCompleta, parseCredencial, type LecturaCredencial } from './parseCredencial'

let workerP: Promise<Worker> | null = null
let alProgreso: ((fraccion: number) => void) | null = null

interface Region {
  x: number
  y: number
  w: number
  h: number
}

/** Crea (una sola vez) el motor de OCR. Los archivos salen de /ocr y quedan en caché para uso sin conexión. */
export function obtenerMotor(): Promise<Worker> {
  if (!workerP) {
    workerP = import('tesseract.js')
      .then(({ createWorker }) => createWorker('spa', 1, {
        workerPath: '/ocr/worker.min.js',
        corePath: '/ocr',
        langPath: '/ocr/lang',
        workerBlobURL: false,
        logger: m => { if (m.status === 'recognizing text') alProgreso?.(m.progress) },
      }))
      .then(async w => { await w.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: '300' }); return w })
      .catch(e => { workerP = null; throw e })
  }
  return workerP
}

/** Descarga el motor en segundo plano (≈15 MB, una vez) para que luego funcione sin conexión. */
export function precalentarOcr(): void {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } }
  if (nav.connection?.saveData) return
  void obtenerMotor().catch(() => { /* se reintentará al leer */ })
}

/**
 * Recorta (opcionalmente) una región normalizada (0..1), escala a resolución óptima para OCR,
 * convierte a grises, estira el contraste y aplica un realce suave de bordes.
 */
async function prepararImagen(archivo: File, region?: Region): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(archivo, { imageOrientation: 'from-image' })
  const sx = region ? Math.round(bmp.width * region.x) : 0
  const sy = region ? Math.round(bmp.height * region.y) : 0
  const sw = region ? Math.max(1, Math.round(bmp.width * region.w)) : bmp.width
  const sh = region ? Math.max(1, Math.round(bmp.height * region.h)) : bmp.height

  const lado = Math.max(sw, sh)
  const escala = Math.max(0.75, Math.min(2.5, 1900 / lado))
  const w = Math.round(sw * escala), h = Math.round(sh * escala)
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h)
  bmp.close()

  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  const gray = new Uint8ClampedArray(w * h)
  const hist = new Uint32Array(256)

  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0
    gray[p] = g
    hist[g]++
  }

  const total = w * h
  let acc = 0, lo = 0, hi = 255
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * 0.02) { lo = v; break } }
  acc = 0
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= total * 0.02) { hi = v; break } }
  const rango = Math.max(40, hi - lo)

  for (let p = 0; p < gray.length; p++) {
    gray[p] = Math.max(0, Math.min(255, ((gray[p] - lo) * 255) / rango))
  }

  // Realce suave 3x3 (unsharp) para letras pequeñas de sección/vigencia/CURP
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x
      const sharp = Math.max(
        0,
        Math.min(
          255,
          gray[idx] * 1.4 - (gray[idx - 1] + gray[idx + 1] + gray[idx - w] + gray[idx + w]) * 0.1,
        ),
      )
      const di = idx * 4
      d[di] = d[di + 1] = d[di + 2] = sharp
    }
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}

async function textoDe(
  w: Worker,
  canvas: HTMLCanvasElement,
  modo: '6' | '11',
  whitelist = '',
): Promise<string> {
  await w.setParameters({
    tessedit_pageseg_mode: modo as never,
    tessedit_char_whitelist: whitelist,
  })
  const r = await w.recognize(canvas)
  return r.data.text
}

export type Progreso = (etapa: string, fraccion: number) => void

/** Lee el frente (y, si hay, el reverso) y devuelve los datos encontrados con los dudosos marcados. */
export async function leerCredencial(frente: File, reverso: File | null, progreso: Progreso): Promise<LecturaCredencial> {
  progreso('Preparando el motor de lectura…', 0.02)
  const w = await obtenerMotor()

  // 1) Zona de texto del frente (excluye logo superior y retrato izquierdo para reducir ruido)
  progreso('Preparando la foto del frente…', 0.08)
  const cZonaTexto = await prepararImagen(frente, { x: 0.22, y: 0.12, w: 0.77, h: 0.86 })
  alProgreso = f => progreso('Leyendo datos del frente…', 0.12 + f * 0.35)
  let textoFrente = await textoDe(w, cZonaTexto, '6')
  let lectura = parseCredencial(textoFrente)

  // 2) Si faltó algún dato, lee el frente completo disperso (captura esquinas / encabezados)
  if (!lecturaCompleta(lectura)) {
    const cFull = await prepararImagen(frente)
    alProgreso = f => progreso('Revisando el frente completo…', 0.48 + f * 0.18)
    textoFrente += '\n' + await textoDe(w, cFull, '11')
    lectura = parseCredencial(textoFrente)
  }

  // 3) Si sigue faltando sección o vigencia, enfoca la franja inferior derecha
  if (lectura.seccion === undefined || lectura.vigencia === undefined) {
    const cPie = await prepararImagen(frente, { x: 0.22, y: 0.58, w: 0.77, h: 0.40 })
    alProgreso = f => progreso('Leyendo sección y vigencia…', 0.67 + f * 0.13)
    textoFrente += '\n' + await textoDe(w, cPie, '6')
    lectura = parseCredencial(textoFrente)
  }

  // 4) Reverso: enfoca directamente la zona MRZ (3 líneas limpias al pie)
  if (reverso) {
    progreso('Preparando el reverso…', 0.82)
    const cMrz = await prepararImagen(reverso, { x: 0.02, y: 0.56, w: 0.96, h: 0.42 })
    alProgreso = f => progreso('Leyendo código del reverso…', 0.84 + f * 0.14)
    let textoReverso = await textoDe(w, cMrz, '6', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<')
    lectura = parseCredencial(textoFrente, textoReverso)

    if (!lectura.nombre || !lectura.vigencia) {
      const cRevFull = await prepararImagen(reverso)
      textoReverso += '\n' + await textoDe(w, cRevFull, '6', '')
      lectura = parseCredencial(textoFrente, textoReverso)
    }
    await w.setParameters({ tessedit_char_whitelist: '' })
  }

  alProgreso = null
  progreso('Listo', 1)
  return lectura
}
