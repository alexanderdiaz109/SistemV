// Copia el motor de OCR (tesseract.js) y el idioma español a public/ocr para servirlos desde el
// mismo dominio: así la lectura de credenciales no depende de ningún CDN y la foto nunca sale del teléfono.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..')
const nm = join(raiz, 'node_modules')
const destino = join(raiz, 'public', 'ocr')

const origenes = [
  [join(nm, 'tesseract.js', 'dist', 'worker.min.js'), join(destino, 'worker.min.js')],
  ...['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js']
    .map(f => [join(nm, 'tesseract.js-core', f), join(destino, f)]),
  [join(nm, '@tesseract.js-data', 'spa', '4.0.0_best_int', 'spa.traineddata.gz'), join(destino, 'lang', 'spa.traineddata.gz')],
]

for (const [o] of origenes) {
  if (!existsSync(o)) { console.error(`Falta ${o}. Ejecuta "npm ci" primero.`); process.exit(1) }
}
rmSync(destino, { recursive: true, force: true })
for (const [o, d] of origenes) { mkdirSync(dirname(d), { recursive: true }); cpSync(o, d) }
console.log(`OCR listo en public/ocr (${origenes.length} archivos)`)
