/**
 * Lectura de la credencial con OCR que corre DENTRO del teléfono (tesseract.js, WebAssembly).
 * Las fotos no se envían a ningún servidor: solo se envían los datos que la persona confirma.
 */
import type { Worker } from 'tesseract.js'
import { lecturaCompleta, parseCredencial, type LecturaCredencial } from './parseCredencial'

let workerP: Promise<Worker> | null = null
let alProgreso: ((fraccion: number) => void) | null = null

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

/** Reduce/ajusta la foto y estira el contraste para que el OCR lea mejor. */
async function prepararImagen(archivo: File): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(archivo, { imageOrientation: 'from-image' })
  const lado = Math.max(bmp.width, bmp.height)
  const escala = Math.max(0.5, Math.min(2, 2200 / lado))
  const w = Math.round(bmp.width * escala), h = Math.round(bmp.height * escala)
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0, w, h)
  bmp.close()
  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  const hist = new Uint32Array(256)
  for (let i = 0; i < d.length; i += 4) {
    const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0
    d[i] = d[i + 1] = d[i + 2] = g
    hist[g]++
  }
  const total = w * h
  let acc = 0, lo = 0, hi = 255
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * 0.02) { lo = v; break } }
  acc = 0
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= total * 0.02) { hi = v; break } }
  const rango = Math.max(40, hi - lo)
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(0, Math.min(255, ((d[i] - lo) * 255) / rango))
    d[i] = d[i + 1] = d[i + 2] = v
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}

async function textoDe(w: Worker, canvas: HTMLCanvasElement, modo: '6' | '11'): Promise<string> {
  await w.setParameters({ tessedit_pageseg_mode: modo as never })
  const r = await w.recognize(canvas)
  return r.data.text
}

export type Progreso = (etapa: string, fraccion: number) => void

/** Lee el frente (y, si hay, el reverso) y devuelve los datos encontrados con los dudosos marcados. */
export async function leerCredencial(frente: File, reverso: File | null, progreso: Progreso): Promise<LecturaCredencial> {
  progreso('Preparando el motor de lectura…', 0.02)
  const w = await obtenerMotor()

  progreso('Preparando la foto del frente…', 0.1)
  const cFrente = await prepararImagen(frente)
  alProgreso = f => progreso('Leyendo el frente…', 0.15 + f * 0.45)
  let textoFrente = await textoDe(w, cFrente, '6')
  let lectura = parseCredencial(textoFrente)

  if (!lecturaCompleta(lectura)) {
    alProgreso = f => progreso('Leyendo el frente otra vez…', 0.6 + f * 0.2)
    textoFrente += '\n' + await textoDe(w, cFrente, '11')
    lectura = parseCredencial(textoFrente)
  }

  if (reverso) {
    progreso('Preparando la foto del reverso…', 0.82)
    const cRev = await prepararImagen(reverso)
    alProgreso = f => progreso('Leyendo el reverso…', 0.85 + f * 0.13)
    const textoReverso = await textoDe(w, cRev, '6')
    lectura = parseCredencial(textoFrente, textoReverso)
  }
  alProgreso = null
  progreso('Listo', 1)
  return lectura
}
