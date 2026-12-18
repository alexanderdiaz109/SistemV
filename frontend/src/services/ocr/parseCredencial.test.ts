// Ejecutar:  npx tsx --test src/services/ocr/parseCredencial.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { curpConDigitoValido, digitoVerificadorCurp, extraerPorGeometria, parseCredencial, type PalabraOcr } from './parseCredencial'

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

test('formato tabular modelo G/H con LOCALIDAD y DOMICILIO mal leído no contamina nombre ni sección', () => {
  const t = `INSTITUTO NACIONAL ELECTORAL
NOMBRE
GOMEZ .
GARCIA
GABRIEL H
DOMICILI0
AV REFORMA SUR
CLAVE DE ELECTOR GMGRGB56042730M100
CURP ${CURP}
LOCALIDAD 0001 SECCIÓN VIGENCIA
2015 03 0456 2024 - 2034`
  const r = parseCredencial(t, '', 2026)
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
  assert.equal(r.seccion, 456)
  assert.equal(r.vigencia, 2034)
})

test('limpia ruido al final de <<< en MRZ y soporta sexo F en línea 2', () => {
  const t = frente().replace('VIGENCIA 2030', '')
  const rev = 'IDMEX1234567890<<0123456789012\n5604273F3312319MEX<<<<<<<<<<<0\nGOMEZ<GARCIA<<GABRIEL<<<<K<<C<'
  const r = parseCredencial(t, rev, 2026)
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
  assert.equal(r.vigencia, 2033)
})

test('zona de nombre sin encabezado NOMBRE y reparación de CURP con 1 confusión', () => {
  const tClave = `CLAVE DE ELECTOR GMGRGB56042730M100\nCURP HEGG560427MVZRRLO4\nSECCIÓN 0456 VIGENCIA 2030`
  const r = parseCredencial(tClave, '', 2026, { textoNombreZona: 'GOMEZ\nGARCIA\nGABRIEL\nSEXO M' })
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
  assert.equal(r.curp, CURP)
})

test('nunca incluye CREDENCIAL PARA VOTAR ni INSTITUTO NACIONAL ELECTORAL en el nombre', () => {
  const tClave = `CLAVE DE ELECTOR GMGRGB56042730M100\nCURP ${CURP}\nSECCIÓN 0456 VIGENCIA 2030`
  const r = parseCredencial(tClave, '', 2026, {
    textoNombreZona: 'INSTITUTO NACIONAL ELECTORAL\nCREDENCIAL PARA VOTAR\nGOMEZ\nGARCIA\nGABRIEL',
  })
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
})

test('motor geométrico 2D delimita nombre sin SEXO ni encabezado y alinea columnas de sección y vigencia', () => {
  const w = 1000, h = 630
  const palabras: PalabraOcr[] = [
    { texto: 'CREDENCIAL', x0: 280, y0: 55, x1: 430, y1: 80 },
    { texto: 'PARA', x0: 440, y0: 55, x1: 510, y1: 80 },
    { texto: 'VOTAR', x0: 520, y0: 55, x1: 610, y1: 80 },
    { texto: 'NOMBRE', x0: 260, y0: 105, x1: 350, y1: 125 },
    { texto: 'SEXO', x0: 760, y0: 110, x1: 820, y1: 130 },
    { texto: 'H', x0: 830, y0: 110, x1: 850, y1: 130 },
    { texto: 'GOMEZ', x0: 260, y0: 135, x1: 360, y1: 160 },
    { texto: 'GARCIA', x0: 260, y0: 165, x1: 370, y1: 190 },
    { texto: 'GABRIEL', x0: 260, y0: 195, x1: 380, y1: 220 },
    { texto: 'DOMICILIO', x0: 260, y0: 245, x1: 390, y1: 270 },
    { texto: 'SECCIÓN', x0: 520, y0: 510, x1: 620, y1: 530 },
    { texto: 'VIGENCIA', x0: 710, y0: 510, x1: 830, y1: 530 },
    { texto: '0812', x0: 525, y0: 540, x1: 595, y1: 565 },
    { texto: '2023-2033', x0: 710, y0: 540, x1: 845, y1: 565 },
  ]
  const geo = extraerPorGeometria(palabras, w, h)
  assert.equal(geo.seccion, 812)
  assert.equal(geo.vigencia, 2033)
  assert.ok(geo.nombreRect && geo.nombreRect.x + geo.nombreRect.w <= 0.88)
  assert.ok(!geo.nombreTexto?.includes('SEXO'))
  assert.ok(!geo.nombreTexto?.includes('VOTAR'))

  const r = parseCredencial(
    `CLAVE DE ELECTOR GMGRGB56042730M100\nCURP ${CURP}`,
    '',
    2026,
    { textoNombreZona: geo.nombreTexto, seccionGeo: geo.seccion, vigenciaGeo: geo.vigencia },
  )
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
  assert.equal(r.seccion, 812)
  assert.equal(r.vigencia, 2033)
})

test('corrige dígitos dentro de nombres largos sin amputar letras finales ni cortar a la derecha de SEXO', () => {
  const w = 1000, h = 630
  const palabras: PalabraOcr[] = [
    { texto: 'NOMBRE', x0: 250, y0: 100, x1: 350, y1: 120 },
    { texto: 'SEXO', x0: 660, y0: 100, x1: 720, y1: 120 },
    { texto: 'H', x0: 730, y0: 100, x1: 750, y1: 120 },
    { texto: 'H3RNANDEZ', x0: 250, y0: 135, x1: 520, y1: 160 },
    { texto: 'M0NDRAG0N', x0: 250, y0: 165, x1: 790, y1: 190 },
    { texto: 'CARL0S', x0: 250, y0: 195, x1: 420, y1: 220 },
    { texto: 'MART1N', x0: 435, y0: 195, x1: 815, y1: 220 },
    { texto: 'DOMICILIO', x0: 250, y0: 245, x1: 390, y1: 270 },
  ]
  const geo = extraerPorGeometria(palabras, w, h)
  const r = parseCredencial(
    `CLAVE DE ELECTOR GMGRGB56042730M100\nCURP ${CURP}\nSECCIÓN 0456 VIGENCIA 2030`,
    '',
    2026,
    { textoNombreZona: geo.nombreTexto },
  )
  assert.equal(r.nombre, 'CARLOS MARTIN HERNANDEZ MONDRAGON')
})

test('combina frente y reverso palabra por palabra sin acortar nombres completos', () => {
  const t = `NOMBRE\nHERNANDEZ\nMONDRAGON\nALEJANDRO`
  const revTrunc = 'IDMEX1234567890<<0123456789012\n5604273H3312319MEX<<<<<<<<<<<0\nHERNANDEZ<MONDRAGON<<ALEJAND<<'
  const r1 = parseCredencial(t, revTrunc, 2026)
  assert.equal(r1.nombre, 'ALEJANDRO HERNANDEZ MONDRAGON')

  const tCorto = `NOMBRE\nHERNAN\nMONDR\nALEJAND`
  const revCompleto = 'IDMEX1234567890<<0123456789012\n5604273H3312319MEX<<<<<<<<<<<0\nHERNANDEZ<MONDRAGON<<ALEJANDRO'
  const r2 = parseCredencial(tCorto, revCompleto, 2026)
  assert.equal(r2.nombre, 'ALEJANDRO HERNANDEZ MONDRAGON')
})

// ---- Casos vistos en pruebas con teléfono (datos inventados) ----

test('año de la CURP mal leído: se corrige con la clave de elector, no recalculando el último dígito', () => {
  // El OCR leyó 55 en vez de 56 en la CURP; la clave de elector sí trae 560427.
  const t = frente().replace(`CURP ${CURP}`, 'CURP HEGG550427MVZRRL04')
  const r = parseCredencial(t, '', 2026)
  assert.equal(r.curp, CURP)
  assert.ok(r.dudosos.includes('curp'))
  assert.ok(r.avisos.some(a => /clave de elector/.test(a)))
})

test('sin clave que lo respalde, no recalcula el dígito verificador (escondería el error)', () => {
  const r = parseCredencial('CURP HEGG550427MVZRRL04\nSECCIÓN 0456 VIGENCIA 2030', '', 2026)
  assert.notEqual(r.curp?.slice(17), digitoVerificadorCurp('HEGG550427MVZRRL0'))
  assert.ok(r.dudosos.includes('curp'))
})

test('sección validada contra el catálogo', () => {
  const ok = parseCredencial(frente(), '', 2026, { seccionesValidas: new Set([456, 457]) })
  assert.equal(ok.seccion, 456)
  assert.ok(!ok.dudosos.includes('seccion'))

  const fuera = parseCredencial(frente(), '', 2026, { seccionesValidas: new Set([898]) })
  assert.equal(fuera.seccion, 456)
  assert.ok(fuera.dudosos.includes('seccion'))
  assert.ok(fuera.avisos.some(a => /catálogo/.test(a)))
})

test('la lectura dedicada de dígitos manda, y si no está en el catálogo se usa la que sí está', () => {
  const r = parseCredencial(frente(), '', 2026, { textoSeccionDigitos: '0465', seccionesValidas: new Set([456]) })
  assert.equal(r.seccion, 456)
  assert.ok(r.dudosos.includes('seccion'), 'las lecturas no coinciden: hay que revisarla')

  const r2 = parseCredencial(frente(), '', 2026, { textoSeccionDigitos: 'O456', seccionesValidas: new Set([456]) })
  assert.equal(r2.seccion, 456)
  assert.ok(!r2.dudosos.includes('seccion'))
})

test('quita letras sueltas y palabras sin vocales del nombre (ruido del fondo)', () => {
  const r = parseCredencial(`CLAVE DE ELECTOR GMGRGB56042730M100\nCURP ${CURP}\nSECCIÓN 0456 VIGENCIA 2030`, '', 2026, {
    textoNombreZona: 'GOMEZ E\nGARCIA KKK\nGABRIEL TI DG',
  })
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
})

test('conserva partículas reales del nombre', () => {
  const r = parseCredencial(`CLAVE DE ELECTOR GMGRGB56042730M100\nCURP ${CURP}\nSECCIÓN 0456 VIGENCIA 2030`, '', 2026, {
    textoNombreZona: 'DE LA CRUZ\nGARCIA\nMARIA DEL CARMEN',
  })
  assert.equal(r.nombre, 'MARIA DEL CARMEN DE LA CRUZ GARCIA')
})

test('DOMICILIO mal leído (DOMICIUO) no se cuela en el nombre', () => {
  const r = parseCredencial(`CLAVE DE ELECTOR GMGRGB56042730M100\nCURP ${CURP}\nSECCIÓN 0456 VIGENCIA 2030`, '', 2026, {
    textoNombreZona: 'GOMEZ\nGARCIA\nGABRIEL\nDOMICIUO\nC 20 ENTRE 15 Y 87',
  })
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
})

test('el domicilio no se cuela en el nombre aunque no se lea la etiqueta DOMICILIO', () => {
  const r = parseCredencial(`CLAVE DE ELECTOR GMGRGB56042730M100\nCURP ${CURP}\nSECCIÓN 0456 VIGENCIA 2030`, '', 2026, {
    textoNombreZona: 'GOMEZ\nGARCIA\nGABRIEL\nC 20 ENTRE 15 Y 87\nCENTRO',
  })
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
})

test('DOMICILIO con letras cambiadas (DOMICILJO) tampoco entra al nombre', () => {
  const r = parseCredencial(`CLAVE DE ELECTOR GMGRGB56042730M100\nCURP ${CURP}\nSECCIÓN 0456 VIGENCIA 2030`, '', 2026, {
    textoNombreZona: 'GOMEZ\nGARCIA\nGABRIEL\nDOMICILJO',
  })
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
})

test('una cuarta línea ilegible no se agrega al nombre y queda para revisar', () => {
  const r = parseCredencial(`CLAVE DE ELECTOR GMGRGB56042730M100\nCURP ${CURP}\nSECCIÓN 0456 VIGENCIA 2030`, '', 2026, {
    textoNombreZona: 'GOMEZ\nGARCIA\nGABRIEL\nENTOC AAZO',
  })
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
  assert.ok(r.dudosos.includes('nombre'))
})

test('una letra suelta pegada al apellido en el frente no gana al reverso (CGOMEZ → GOMEZ)', () => {
  const t = frente().replace('GOMEZ\nGARCIA\nGABRIEL\n', 'CGOMEZ\nGARCIA\nGABRIEL\n')
  const rev = 'IDMEX1234567890<<0123456789012\n5604273M3212319MEX<<<<<<<<<<<0\nGOMEZ<GARCIA<<GABRIEL<<<<<<<<<'
  const r = parseCredencial(t, rev, 2026)
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
})

test('si el nombre del reverso cabe completo, una palabra de más en el frente no se agrega', () => {
  const t = frente().replace('GOMEZ\nGARCIA\nGABRIEL\n', 'GOMEZ\nGARCIA\nGABRIEL LON\n')
  const rev = 'IDMEX1234567890<<0123456789012\n5604273M3212319MEX<<<<<<<<<<<0\nGOMEZ<GARCIA<<GABRIEL<<<<<<<<<'
  const r = parseCredencial(t, rev, 2026)
  assert.equal(r.nombre, 'GABRIEL GOMEZ GARCIA')
})
