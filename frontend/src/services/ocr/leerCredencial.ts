/**
 * Lectura de la credencial con OCR que corre DENTRO del teléfono (tesseract.js, WebAssembly).
 * Combina eliminación morfológica de sombras + umbralización Sauvola + detección geométrica 2D
 * por coordenadas de palabras para delimitar Nombre, Clave/CURP, Sección, Vigencia y MRZ.
 * Las fotos nunca salen del dispositivo.
 */
import type { Page, Worker } from 'tesseract.js'
import {
  extraerPorGeometria,
  lecturaCompleta,
  parseCredencial,
  type LecturaCredencial,
  type PalabraOcr,
  type RegionNorm,
} from './parseCredencial'

let workerP: Promise<Worker> | null = null
let alProgreso: ((fraccion: number) => void) | null = null

type ModoPreproceso = 'shadow' | 'sauvola' | 'natural'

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

/** Máximo móvil separable O(W*H) para estimar la superficie del papel/fondo y borrar sombras. */
function maximoLocal2D(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const tmp = new Uint8Array(w * h)
  const dst = new Uint8Array(w * h)
  const dq = new Int32Array(Math.max(w, h) + 2)

  // Pasada horizontal
  for (let y = 0; y < h; y++) {
    const off = y * w
    let head = 0, tail = 0
    for (let x = 0; x < w + r; x++) {
      if (x < w) {
        const v = src[off + x]
        while (tail > head && src[off + dq[tail - 1]] <= v) tail--
        dq[tail++] = x
      }
      const out = x - r
      if (out >= 0) {
        if (dq[head] < out - r) head++
        tmp[off + out] = src[off + dq[head]]
      }
    }
  }

  // Pasada vertical
  for (let x = 0; x < w; x++) {
    let head = 0, tail = 0
    for (let y = 0; y < h + r; y++) {
      if (y < h) {
        const v = tmp[y * w + x]
        while (tail > head && tmp[dq[tail - 1] * w + x] <= v) tail--
        dq[tail++] = y
      }
      const out = y - r
      if (out >= 0) {
        if (dq[head] < out - r) head++
        dst[out * w + x] = tmp[dq[head] * w + x]
      }
    }
  }
  return dst
}

/** Imagen integral de valor y valor² para promedio/desviación estándar en O(W*H). */
function integrales(src: Uint8Array, w: number, h: number): { sat: Float64Array; sat2: Float64Array } {
  const stride = w + 1
  const sat = new Float64Array(stride * (h + 1))
  const sat2 = new Float64Array(stride * (h + 1))
  for (let y = 1; y <= h; y++) {
    let rs = 0, rs2 = 0
    const gRow = (y - 1) * w
    const sRow = y * stride
    const sPrev = (y - 1) * stride
    for (let x = 1; x <= w; x++) {
      const v = src[gRow + x - 1]
      rs += v
      rs2 += v * v
      sat[sRow + x] = sat[sPrev + x] + rs
      sat2[sRow + x] = sat2[sPrev + x] + rs2
    }
  }
  return { sat, sat2 }
}

function sumaVentana(sat: Float64Array, stride: number, w: number, h: number, x: number, y: number, r: number): [number, number] {
  const x0 = Math.max(0, x - r)
  const y0 = Math.max(0, y - r)
  const x1 = Math.min(w, x + r + 1)
  const y1 = Math.min(h, y + r + 1)
  const area = (x1 - x0) * (y1 - y0)
  const sum = sat[y1 * stride + x1] - sat[y0 * stride + x1] - sat[y1 * stride + x0] + sat[y0 * stride + x0]
  return [sum, area]
}

/**
 * Recorta región opcional, escala a ~300 DPI efectivos, elimina tintas pastel de seguridad usando max(R,G,B),
 * estima la iluminación del fondo (borrando sombras y brillos desiguales) y entrega imagen limpia en modo
 * `shadow` (grises sobre blanco puro) o `sauvola` (binarización adaptativa por desviación local).
 */
async function prepararImagen(bmp: ImageBitmap, region?: RegionNorm, modo: ModoPreproceso = 'shadow', objetivo = region ? 1950 : 2050): Promise<HTMLCanvasElement> {
  const sx = region ? Math.round(bmp.width * region.x) : 0
  const sy = region ? Math.round(bmp.height * region.y) : 0
  const sw = region ? Math.max(8, Math.round(bmp.width * region.w)) : bmp.width
  const sh = region ? Math.max(8, Math.round(bmp.height * region.h)) : bmp.height

  // "objetivo" = lado mayor en píxeles con que se lee esa zona: más grande es más lento.
  const lado = Math.max(sw, sh)
  const escala = Math.max(0.5, Math.min(3.8, objetivo / lado))
  const w = Math.max(16, Math.round(sw * escala))
  const h = Math.max(16, Math.round(sh * escala))

  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h)

  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  const total = w * h
  const val = new Uint8Array(total)

  // max(R,G,B) empuja fondos pastel (rosa, cian, verde) hacia blanco sin aclarar la tinta negra.
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    const r = d[i], g = d[i + 1], b = d[i + 2]
    val[p] = r >= g ? (r >= b ? r : b) : (g >= b ? g : b)
  }

  if (modo === 'natural') {
    const hist = new Uint32Array(256)
    for (let i = 0; i < total; i++) hist[val[i]]++
    let acc = 0, lo = 0, hi = 255
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * 0.015) { lo = v; break } }
    acc = 0
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= total * 0.02) { hi = v; break } }
    const rango = Math.max(35, hi - lo)
    for (let idx = 0; idx < total; idx++) {
      const out = Math.max(0, Math.min(255, Math.round(((val[idx] - lo) * 255) / rango)))
      const di = idx * 4
      d[di] = d[di + 1] = d[di + 2] = out
    }
    ctx.putImageData(img, 0, 0)
    return canvas
  }

  // Superficie del fondo: dilatación (salta letras negras) + suavizado (suaviza transiciones de sombra).
  const rDil = Math.max(9, Math.min(24, Math.round(Math.min(w, h) * 0.022)))
  const dilated = maximoLocal2D(val, w, h, rDil)
  const { sat: satBg } = integrales(dilated, w, h)
  const stride = w + 1
  const rBlur = Math.max(6, Math.round(rDil * 0.65))
  const normImg = new Uint8Array(total)

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x
      const [sumBg, areaBg] = sumaVentana(satBg, stride, w, h, x, y, rBlur)
      const bg = sumBg / areaBg
      const div = Math.min(255, Math.round(((val[idx] + 10) / (bg + 10)) * 255))
      normImg[idx] = div
    }
  }

  if (modo === 'sauvola') {
    const { sat, sat2 } = integrales(normImg, w, h)
    const rSau = Math.max(12, Math.min(34, Math.round(Math.min(w, h) * 0.04)))
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x
        const [s1, area] = sumaVentana(sat, stride, w, h, x, y, rSau)
        const [s2] = sumaVentana(sat2, stride, w, h, x, y, rSau)
        const mean = s1 / area
        const std = Math.sqrt(Math.max(0, s2 / area - mean * mean))
        const th = mean * (1 + 0.16 * (std / 128 - 1))
        const out = (normImg[idx] < th && (mean - normImg[idx]) > 8) ? 0 : 255
        const di = idx * 4
        d[di] = d[di + 1] = d[di + 2] = out
      }
    }
  } else {
    // Limpia fondo >= 236 a blanco puro (255) conservando íntegros los trazos finos de fin de palabra.
    for (let idx = 0; idx < total; idx++) {
      const v = normImg[idx]
      const out = v >= 236 ? 255 : Math.max(0, Math.min(255, Math.round(((v - 70) / (236 - 70)) * 255)))
      const di = idx * 4
      d[di] = d[di + 1] = d[di + 2] = out
    }
  }

  ctx.putImageData(img, 0, 0)
  return canvas
}

interface ResultadoOcr {
  text: string
  /** Mismo texto, línea por línea, sin las palabras cortas de baja confianza (ruido del fondo). */
  textoConfiable: string
  palabras: PalabraOcr[]
}

async function reconocer(
  w: Worker,
  canvas: HTMLCanvasElement,
  modo: '4' | '6' | '7' | '11',
  whitelist = '',
  conBloques = false,
): Promise<ResultadoOcr> {
  await w.setParameters({
    tessedit_pageseg_mode: modo as never,
    tessedit_char_whitelist: whitelist,
  })
  const r = await w.recognize(canvas, undefined, conBloques ? { blocks: true, text: true } : { text: true })
  const palabras: PalabraOcr[] = []
  const lineas: string[] = []
  const page = r.data as Page
  if (conBloques && page.blocks) {
    for (const b of page.blocks) {
      for (const p of b.paragraphs ?? []) {
        for (const l of p.lines ?? []) {
          const buenas: string[] = []
          for (const wd of l.words ?? []) {
            palabras.push({ texto: wd.text, x0: wd.bbox.x0, y0: wd.bbox.y0, x1: wd.bbox.x1, y1: wd.bbox.y1, conf: wd.confidence })
            const corta = wd.text.replace(/[^\p{L}\p{N}]/gu, '').length <= 3
            if (wd.confidence >= (corta ? 70 : 45)) buenas.push(wd.text)
          }
          if (buenas.length) lineas.push(buenas.join(' '))
        }
      }
    }
  }
  return { text: r.data.text, textoConfiable: conBloques ? lineas.join('\n') : r.data.text, palabras }
}

export type Progreso = (etapa: string, fraccion: number) => void

export interface OpcionesLectura {
  /** Secciones del catálogo: una sección leída que no esté aquí se marca para revisar. */
  seccionesValidas?: ReadonlySet<number>
}

// Zona del número de sección cuando no se encontró la etiqueta (credencial encuadrada en el marco).
const ZONA_SECCION_FIJA: RegionNorm = { x: 0.50, y: 0.84, w: 0.20, h: 0.15 }
const DIGITOS = '0123456789'
const ALFANUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 :.-'

/** Lee frente (detección geométrica + zoom por zonas) y reverso MRZ. */
export async function leerCredencial(
  frente: File,
  reverso: File | null,
  progreso: Progreso,
  opciones: OpcionesLectura = {},
): Promise<LecturaCredencial> {
  progreso('Preparando el motor de lectura…', 0.02)
  const w = await obtenerMotor()

  const bmpFrente = await createImageBitmap(frente, { imageOrientation: 'from-image' })
  const bmpReverso = reverso ? await createImageBitmap(reverso, { imageOrientation: 'from-image' }) : null

  const zonas = { textoNombreZona: '', textoPieZona: '', textoSeccionDigitos: '' }
  let textoFrente = ''
  let textoReverso = ''
  let geo: ReturnType<typeof extraerPorGeometria> = {}
  const interpretar = (nombreZona = zonas.textoNombreZona, rev = textoReverso) => parseCredencial(textoFrente, rev, undefined, {
    textoNombreZona: nombreZona,
    textoPieZona: zonas.textoPieZona,
    textoSeccionDigitos: zonas.textoSeccionDigitos,
    seccionGeo: geo.seccion,
    vigenciaGeo: geo.vigencia,
    seccionesValidas: opciones.seccionesValidas,
  })
  const soloLetras = (s?: string) => (s ?? '').replace(/[^A-ZÁÉÍÓÚÜÑa-záéíóúüñ]/g, '').length

  try {
    // 1) Escaneo general del frente: ubica las etiquetas (NOMBRE, CLAVE, SECCIÓN…) por sus coordenadas.
    progreso('Ubicando los datos de la credencial…', 0.06)
    const cFull = await prepararImagen(bmpFrente, undefined, 'shadow', 1600)
    alProgreso = f => progreso('Ubicando los datos de la credencial…', 0.08 + f * 0.27)
    const fullScan = await reconocer(w, cFull, '11', '', true)
    geo = extraerPorGeometria(fullScan.palabras, cFull.width, cFull.height)
    textoFrente = fullScan.text
    zonas.textoNombreZona = geo.nombreTexto ?? ''

    // 2) Sección: lectura dedicada, solo dígitos, del número que está debajo de la etiqueta.
    //    Tres tratamientos de imagen (el recorte es chico, es rápido): se decide por mayoría y por catálogo.
    const rectSecValor = geo.seccionValorRect ?? ZONA_SECCION_FIJA
    const lecturasSec: string[] = []
    for (const [i, modo] of (['shadow', 'natural', 'sauvola'] as const).entries()) {
      const cSec = await prepararImagen(bmpFrente, rectSecValor, modo, 900)
      alProgreso = f => progreso('Leyendo la sección…', 0.35 + (i + f) * 0.02)
      lecturasSec.push((await reconocer(w, cSec, '7', DIGITOS)).text.replace(/\s+/g, ' ').trim())
    }
    zonas.textoSeccionDigitos = lecturasSec.join('\n')

    // 3) Nombre en alta resolución, descartando palabras cortas de baja confianza (ruido del fondo).
    const rectNom = geo.nombreRect ?? { x: 0.22, y: 0.16, w: 0.65, h: 0.29 }
    const cNom = await prepararImagen(bmpFrente, rectNom, 'shadow', 1500)
    alProgreso = f => progreso('Leyendo el nombre…', 0.40 + f * 0.14)
    const nom = await reconocer(w, cNom, '6', '', true)
    const candidatosNom = [nom.textoConfiable, geo.nombreTexto ?? '', nom.text]
    let lectura = interpretar(nom.textoConfiable || zonas.textoNombreZona)
    let mejorTextoNombre = nom.textoConfiable || zonas.textoNombreZona

    if (!lectura.nombre || lectura.dudosos.includes('nombre') || soloLetras(lectura.nombre) < 12) {
      const cNomNat = await prepararImagen(bmpFrente, rectNom, 'natural', 1500)
      alProgreso = f => progreso('Confirmando el nombre…', 0.54 + f * 0.08)
      candidatosNom.push((await reconocer(w, cNomNat, '6', '', true)).textoConfiable)
    }
    for (const candTexto of candidatosNom) {
      if (!candTexto) continue
      const cand = interpretar(candTexto)
      if (!cand.nombre) continue
      const candOk = !cand.dudosos.includes('nombre')
      const lectOk = Boolean(lectura.nombre) && !lectura.dudosos.includes('nombre')
      const mejorCerteza = !lectura.nombre || (candOk && !lectOk)
      const mismaCertezaMasCompleto = candOk === lectOk && soloLetras(cand.nombre) > soloLetras(lectura.nombre)
      if (mejorCerteza || mismaCertezaMasCompleto) { mejorTextoNombre = candTexto; lectura = cand }
    }
    zonas.textoNombreZona = mejorTextoNombre

    // 4) Clave de elector y CURP con lista blanca alfanumérica, solo si hizo falta.
    const faltaClave = () => !lectura.claveElector || !lectura.curp || lectura.dudosos.includes('claveElector') || lectura.dudosos.includes('curp')
    if (faltaClave()) {
      const rectClave = geo.claveRect ?? { x: 0.21, y: 0.48, w: 0.68, h: 0.36 }
      const cClave = await prepararImagen(bmpFrente, rectClave, 'shadow', 1600)
      alProgreso = f => progreso('Leyendo clave de elector y CURP…', 0.62 + f * 0.10)
      textoFrente += '\n' + (await reconocer(w, cClave, '6', ALFANUM)).text
      lectura = interpretar()
      if (faltaClave()) {
        const cClaveSau = await prepararImagen(bmpFrente, rectClave, 'sauvola', 1600)
        alProgreso = f => progreso('Confirmando clave de elector y CURP…', 0.72 + f * 0.06)
        textoFrente += '\n' + (await reconocer(w, cClaveSau, '6', ALFANUM)).text
        lectura = interpretar()
      }
    }

    // 5) Vigencia (y sección de respaldo) en el pie de la credencial, solo si hizo falta.
    if (!lectura.seccion || !lectura.vigencia || lectura.dudosos.includes('vigencia') || lectura.dudosos.includes('seccion')) {
      const cPie = await prepararImagen(bmpFrente, { x: 0.42, y: 0.70, w: 0.57, h: 0.29 }, 'sauvola', 1400)
      alProgreso = f => progreso('Leyendo sección y vigencia…', 0.78 + f * 0.06)
      zonas.textoPieZona = (await reconocer(w, cPie, '6')).text
      lectura = interpretar()
    }

    // 6) Reverso: zona de lectura mecánica (fecha de nacimiento, sexo, vigencia y nombre).
    if (bmpReverso) {
      progreso('Preparando el reverso…', 0.84)
      const cMrz = await prepararImagen(bmpReverso, { x: 0.01, y: 0.58, w: 0.98, h: 0.41 }, 'shadow', 1600)
      alProgreso = f => progreso('Leyendo código del reverso…', 0.85 + f * 0.12)
      textoReverso = (await reconocer(w, cMrz, '6', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<')).text
      lectura = interpretar()
      if (!lectura.vigencia || !lectura.nombre || lectura.dudosos.includes('nombre')) {
        const cMrzSau = await prepararImagen(bmpReverso, { x: 0.01, y: 0.60, w: 0.98, h: 0.39 }, 'sauvola', 1600)
        const revSau = (await reconocer(w, cMrzSau, '6', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<')).text
        const candSau = interpretar(undefined, revSau)
        const mejoraNombre = candSau.nombre && (
          (!candSau.dudosos.includes('nombre') && lectura.dudosos.includes('nombre')) ||
          (candSau.dudosos.includes('nombre') === lectura.dudosos.includes('nombre') && soloLetras(candSau.nombre) > soloLetras(lectura.nombre))
        )
        if (lecturaCompleta(candSau) || (candSau.vigencia && !lectura.vigencia) || mejoraNombre) { textoReverso = revSau; lectura = candSau }
      }
    }

    progreso('Listo', 1)
    // Solo en desarrollo: deja a la mano lo que leyó cada zona para depurar.
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__ocrDebug = { geo, zonas, textoFrente, textoReverso }
    return lectura
  } finally {
    bmpFrente.close()
    bmpReverso?.close()
    alProgreso = null
    await w.setParameters({ tessedit_char_whitelist: '' }).catch(() => { /* no crítico */ })
  }
}
