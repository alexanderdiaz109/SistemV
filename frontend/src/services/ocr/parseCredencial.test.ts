// Ejecutar:  npx tsx --test src/services/ocr/parseCredencial.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { curpConDigitoValido, digitoVerificadorCurp, parseCredencial } from './parseCredencial'

// Datos inventados. La CURP "HEGG560427MVZRRL04" es el ejemplo público del instructivo de RENAPO.
const CURP = 'HEGG560427MVZRRL04'
const frente = (extra = '') => `INSTITUTO NACIONAL ELECTORAL
CREDENCIAL PARA VOTAR
NOMBRE
GOMEZ
GARCIA
GABRIEL
DOMICILIO
CALLE 12 NUM 45 COL CENTRO
CLAVE DE ELECTOR GMGRGB56042730M100
CURP ${CURP}
AÑO DE REGISTRO 2019 03
SECCIÓN 0456 VIGENCIA 2030
${extra}`

test('dígito verificador de la CURP', () => {
  assert.equal(digitoVerificadorCurp(CURP.slice(0, 17)), '4')
  assert.ok(curpConDigitoValido(CURP))
  assert.ok(!curpConDigitoValido('HEGG560427MVZRRL05'))
})

test('lee un frente limpio', () => {
  const r = parseCredencial(frente(), '', 2026)
  assert.equal(r.curp, CURP)
  assert.equal(r.claveElector, 'GMGRGB56042730M100')
  assert.equal(r.seccion, 456)
  assert.equal(r.vigencia, 2030)
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
  assert.deepEqual(r.dudosos, [])
})

test('corrige confusiones O/0 e I/1 por posición', () => {
  const t = frente().replace('GMGRGB56042730M100', 'GMGRGB5604273OMI00').replace('SECCIÓN 0456', 'SECCION O456').replace('VIGENCIA 2030', 'VIGENCIA 2O30')
  const r = parseCredencial(t, '', 2026)
  assert.equal(r.claveElector, 'GMGRGB56042730M100')
  assert.equal(r.seccion, 456)
  assert.equal(r.vigencia, 2030)
})

test('repara una sola confusión en la CURP usando el dígito verificador', () => {
  const t = frente().replace(`CURP ${CURP}`, 'CURP HEGG56O427MVZRRL04')
  const r = parseCredencial(t, '', 2026)
  assert.equal(r.curp, CURP)
})

test('marca como dudoso lo que no se puede validar', () => {
  const t = frente().replace(`CURP ${CURP}`, 'CURP HEGG560427MVZRRL99')
  const r = parseCredencial(t, '', 2026)
  assert.ok(r.dudosos.includes('curp'))
})

test('nombre desde la zona de lectura mecánica del reverso', () => {
  const t = frente().replace('NOMBRE\nGOMEZ\nGARCIA\nGABRIEL\n', '')
  const r = parseCredencial(t, 'IDMEX1234567890<<0123456789012\nGOMEZ<GARCIA<<GABRIEL<<<<<<<<<<<<', 2026)
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
  assert.ok(r.dudosos.includes('nombre'))
})

test('credencial vencida queda marcada', () => {
  const r = parseCredencial(frente().replace('VIGENCIA 2030', 'VIGENCIA 2024'), '', 2026)
  assert.ok(r.dudosos.includes('vigencia'))
})

test('texto vacío no inventa nada', () => {
  const r = parseCredencial('ruido sin sentido', '', 2026)
  assert.equal(r.curp, undefined); assert.equal(r.claveElector, undefined); assert.equal(r.nombre, undefined)
  assert.equal(r.dudosos.length, 5)
})

test('la homoclave se decide por el siglo (O vs 0)', () => {
  // Nacida en 1956 -> la posición 17 es un dígito, aunque el OCR haya visto una O.
  const r = parseCredencial(frente('FECHA DE NACIMIENTO 27/04/1956').replace(`CURP ${CURP}`, 'CURP HEGG560427MVZRRLO4'), '', 2026)
  assert.equal(r.curp, CURP)
  // Sin fecha impresa: YY=56 no puede ser 20xx para un adulto -> también dígito.
  const r2 = parseCredencial(frente().replace(`CURP ${CURP}`, 'CURP HEGG560427MVZRRLO4'), '', 2026)
  assert.equal(r2.curp, CURP)
})

test('lee vigencia en rango (2023-2033) y sección en línea siguiente', () => {
  const t = frente()
    .replace('SECCIÓN 0456 VIGENCIA 2030', 'SECCIÓN\n0456\nVIGENCIA\n2023 - 2033')
    .replace('GOMEZ\nGARCIA\nGABRIEL', 'GOMEZ SEXO H\nGARCIA FECHA DE NACIMIENTO 27/04/1956\nGABRIEL')
  const r = parseCredencial(t, '', 2026)
  assert.equal(r.seccion, 456)
  assert.equal(r.vigencia, 2033)
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
})

test('extrae vigencia y nombre desde el MRZ completo del reverso', () => {
  const t = frente().replace('VIGENCIA 2030', '').replace('GOMEZ\nGARCIA\nGABRIEL\n', '')
  const rev = 'IDMEX1234567890<<0123456789012\n5604273M3212319MEX<<<<<<<<<<<0\nGOMEZ<GARCIA<<GABRIEL<<<<<<<<<'
  const r = parseCredencial(t, rev, 2026)
  assert.equal(r.vigencia, 2032)
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
})
