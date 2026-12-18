/**
 * Interpreta el texto que el OCR sacó de la credencial para votar.
 * Es código puro (sin navegador) para poder probarlo. No adivina: cuando un dato no pasa
 * las validaciones (formato, fecha, dígito verificador de la CURP), lo marca como dudoso
 * para que la persona lo revise contra la credencial antes de registrar.
 */

export type Campo = 'nombre' | 'claveElector' | 'curp' | 'seccion' | 'vigencia'

export interface LecturaCredencial {
  nombre?: string
  claveElector?: string
  curp?: string
  seccion?: number
  vigencia?: number
  /** Datos que hay que revisar con especial cuidado. */
  dudosos: Campo[]
  avisos: string[]
}

const DIC = '0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ'
const ESTADOS_CURP = new Set(['AS', 'BC', 'BS', 'CC', 'CL', 'CM', 'CS', 'CH', 'DF', 'DG', 'GT', 'GR', 'HG', 'JC', 'MC', 'MN', 'MS', 'NT', 'NL', 'OC', 'PL', 'QT', 'QR', 'SP', 'SL', 'SR', 'TC', 'TS', 'TL', 'VZ', 'YN', 'ZS', 'NE'])

/** Dígito verificador oficial de la CURP (posición 18). */
export function digitoVerificadorCurp(c17: string): string {
  let suma = 0
  for (let i = 0; i < 17; i++) suma += DIC.indexOf(c17[i]) * (18 - i)
  return String((10 - (suma % 10)) % 10)
}
export function curpConDigitoValido(curp: string): boolean {
  return curp.length === 18 && !/[^0-9A-ZÑ]/.test(curp) && digitoVerificadorCurp(curp.slice(0, 17)) === curp[17]
}

export const sinAcentos = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const norm = (s: string) => sinAcentos(s).toUpperCase()

// Confusiones típicas del OCR según lo que debería haber en esa posición.
const A_DIGITO: Record<string, string> = { O: '0', Q: '0', D: '0', I: '1', L: '1', '|': '1', '!': '1', Z: '2', S: '5', G: '6', T: '7', B: '8', A: '4' }
const A_LETRA: Record<string, string> = { '0': 'O', '1': 'I', '!': 'I', '|': 'I', '2': 'Z', '5': 'S', '6': 'G', '8': 'B' }
// Alternativas de una sola letra para intentar corregir un dígito verificador que no cuadra.
const ALTERNAS: Record<string, string> = { O: '0', '0': 'O', I: '1', '1': 'I', S: '5', '5': 'S', B: '8', '8': 'B', Z: '2', '2': 'Z', G: '6', '6': 'G', D: '0', Q: '0' }

type Tipo = 'd' | 'l' | 's' | 'a'
const PLANTILLA_CLAVE: Tipo[] = [...'llllll', ...'dddddddd', 's', ...'ddd'] as Tipo[]
const PLANTILLA_CURP: Tipo[] = [...'llll', ...'dddddd', 's', ...'ll', ...'lll', 'a', 'd'] as Tipo[]

function forzar(ch: string, t: Tipo): string | null {
  switch (t) {
    case 'd': return /[0-9]/.test(ch) ? ch : (A_DIGITO[ch] ?? null)
    case 'l': return /[A-ZÑ]/.test(ch) ? ch : (A_LETRA[ch] ?? null)
    case 's': return ch === 'H' || ch === 'M' || ch === 'X' ? ch : (ch === 'N' ? 'M' : null)
    case 'a': return /[0-9A-ZÑ]/.test(ch) ? ch : null
  }
}

function ajustar(ventana: string, plantilla: Tipo[]): { texto: string; sust: number } | null {
  let out = ''
  let sust = 0
  for (let i = 0; i < plantilla.length; i++) {
    const r = forzar(ventana[i], plantilla[i])
    if (r === null) return null
    if (r !== ventana[i]) sust++
    out += r
  }
  return { texto: out, sust }
}

const fechaOk = (yy: string, mm: string, dd: string) => {
  const m = Number(mm), d = Number(dd)
  return /^\d\d$/.test(yy) && m >= 1 && m <= 12 && d >= 1 && d <= 31
}
const claveFechaOk = (c: string) => {
  const est = Number(c.slice(12, 14))
  return fechaOk(c.slice(6, 8), c.slice(8, 10), c.slice(10, 12)) && ((est >= 1 && est <= 33) || est === 87 || est === 88) && (c[14] === 'H' || c[14] === 'M')
}
const curpFechaOk = (c: string) => fechaOk(c.slice(4, 6), c.slice(6, 8), c.slice(8, 10)) && ESTADOS_CURP.has(c.slice(11, 13))

interface Cand { texto: string; sust: number; bonus: number }

function candidatos(
  lineas: string[],
  plantilla: Tipo[],
  ok: (t: string) => boolean,
  etiqueta: RegExp,
  mrzBonus?: (t: string) => number,
): Cand[] {
  const out: Cand[] = []
  for (let idx = 0; idx < lineas.length; idx++) {
    const linea = lineas[idx]
    const compacta = norm(linea).replace(/[^0-9A-Z|!]/g, '').replace(/Ñ/g, 'N')
    const prevNorm = idx > 0 ? norm(lineas[idx - 1]) : ''
    const baseBonus = etiqueta.test(norm(linea)) || etiqueta.test(prevNorm) ? 1 : 0
    for (let i = 0; i + 18 <= compacta.length; i++) {
      const aj = ajustar(compacta.slice(i, i + 18), plantilla)
      if (aj && ok(aj.texto)) {
        const extra = mrzBonus ? mrzBonus(aj.texto) : 0
        out.push({ ...aj, bonus: baseBonus + extra })
      }
    }
  }
  return out
}

const mejor = (c: Cand[]) => c.slice().sort((a, b) => a.sust - b.sust || b.bonus - a.bonus)[0]

/** Fecha de nacimiento (AAMMDD) y sexo según la clave de elector, si la clave tiene formato válido. */
function datosDeClave(clave?: string): { fecha: string; sexo: string } | null {
  if (!clave || clave.length !== 18 || !claveFechaOk(clave)) return null
  return { fecha: clave.slice(6, 12), sexo: clave[14] }
}

/**
 * Intenta arreglar una CURP cuyo dígito verificador no cuadra.
 * 1) Si la clave de elector (fuente independiente) trae otra fecha o sexo, prueba con los de la clave.
 * 2) Busca UNA sola confusión de caracteres (O/0, I/1, S/5…) que haga cuadrar el dígito.
 * 3) Recalcula el dígito verificador SOLO si la fecha y el sexo ya coinciden con la clave; si no, recalcularlo
 *    escondería el error en otra posición (por ejemplo, un año mal leído).
 */
function repararCurp(curp: string, clave?: string): { curp: string; aviso: string } | null {
  const dc = datosDeClave(clave)
  if (dc && (curp.slice(4, 10) !== dc.fecha || (curp[10] !== dc.sexo && curp[10] !== 'X'))) {
    const conClave = curp.slice(0, 4) + dc.fecha + (curp[10] === 'X' ? 'X' : dc.sexo) + curp.slice(11)
    if (curpFechaOk(conClave) && curpConDigitoValido(conClave)) {
      return { curp: conClave, aviso: 'La fecha de nacimiento de la CURP se corrigió con la clave de elector; compárala con la credencial.' }
    }
  }
  const hallazgos = new Set<string>()
  for (let i = 0; i < 17; i++) {
    const alt = ALTERNAS[curp[i]]
    if (!alt) continue
    const prueba = curp.slice(0, i) + alt + curp.slice(i + 1)
    const aj = ajustar(prueba, PLANTILLA_CURP)
    if (aj && aj.sust === 0 && curpFechaOk(prueba) && curpConDigitoValido(prueba)) hallazgos.add(prueba)
  }
  if (hallazgos.size === 1) return { curp: [...hallazgos][0], aviso: 'La CURP se corrigió automáticamente; compárala con la credencial.' }
  if (hallazgos.size > 1) return null
  if (dc && curp.slice(4, 10) === dc.fecha && curp[10] === dc.sexo) {
    const recalculado = curp.slice(0, 17) + digitoVerificadorCurp(curp.slice(0, 17))
    if (recalculado !== curp && curpFechaOk(recalculado)) {
      return { curp: recalculado, aviso: 'El último carácter de la CURP no se leyó bien y se recalculó; compárala con la credencial.' }
    }
  }
  return null
}

const digitosDe = (s: string) => s.split('').map(c => (/[0-9]/.test(c) ? c : (A_DIGITO[c] ?? ''))).join('')
const digitosSinLetraA = (s: string) => s.split('').map(c => (/[0-9]/.test(c) ? c : (c === 'A' ? '' : (A_DIGITO[c] ?? '')))).join('')
const letrasDe = (s: string) => s.split('').map(c => (/[A-Z]/.test(c) ? c : (A_LETRA[c] ?? c))).join('')

/**
 * La posición 17 de la CURP (homoclave) es un DÍGITO si naciste en 1900-1999 y una LETRA si naciste desde 2000.
 */
function homoclaveSegunSiglo(curp: string, textoTodo: string, anioActual: number, birthYY?: string): string {
  const yy = Number(curp.slice(4, 6))
  let siglo: 1900 | 2000 | null = null
  const t = norm(textoTodo)
  for (const m of t.matchAll(/([0-9OQDILZSGTB|!]{2})\s*[\/.\-]\s*([0-9OQDILZSGTB|!]{2})\s*[\/.\-]\s*([0-9OQDILZSGTB|!]{4})/g)) {
    const y = Number(digitosDe(m[3]))
    if (y % 100 === yy && digitosDe(m[2]) === curp.slice(6, 8) && digitosDe(m[1]) === curp.slice(8, 10)) { siglo = y >= 2000 ? 2000 : 1900; break }
  }
  if (!siglo && birthYY && Number(birthYY) === yy) {
    const maxAnio = anioActual - 18
    if (maxAnio >= 2000 && yy <= maxAnio - 2000) siglo = 2000
    else if (yy >= 27 || yy > maxAnio % 100) siglo = 1900
  }
  if (!siglo) {
    const maxAnio = anioActual - 18
    if (maxAnio >= 2000 && yy <= maxAnio - 2000) siglo = 2000
    else if (yy >= 27 || yy > maxAnio % 100) siglo = 1900
  }
  if (!siglo) return curp
  const c = curp[16]
  const nuevo = siglo === 1900 ? (/[0-9]/.test(c) ? c : (A_DIGITO[c] ?? c)) : (/[A-ZÑ]/.test(c) ? c : (A_LETRA[c] ?? c))
  return curp.slice(0, 16) + nuevo + curp.slice(17)
}

const ENCABEZADO_INE_RE = /(?:INSTITUT[O0]|NACI[O0]N[A4]L|ELECT[O0]R[A4]L|CREDEN[CG]I[A41IL]{1,2}|P[A4]R[A4]\s*V[O0]T[A4]R|V[O0]T[A4]R|REGISTR[O0]\s+FEDER[A4]L|EST[A4]D[O0]S\s+UNID[O0]S|MEXIC[A4]N[O0]S)/
const RUIDO_NOMBRE = /^(?:H|M|X|DE|LA|EL|LOS|LAS|DEL|SEXO|EDAD|FECHA|NACIMIENTO|DOMICILIO|INE|MEXICO|MEXIC0|MEXICANOS|ESTADOS|UNIDOS|INSTITUTO|NACIONAL|ELECTORAL|CREDENCIAL|PARA|VOTAR|FEDERAL|ELECTORES|NOMBRE|APELLIDO|APELLIDOS|CLAVE|ELECTOR|CURP|ESTADO|MUNICIPIO|LOCALIDAD|SECCION|EMISION|VIGENCIA|REGISTRO|ANO)$/
const STOP_NOMBRE = /D[O0]M[I1L!|]C[I1LU!|][L1IU!|]{0,2}[O0Q]|^\W*(?:C[A4]LLE|AV(?:ENIDA)?|BLVD|PRIV(?:ADA)?|PROL(?:ONGACION)?|FRACC|COL(?:ONIA)?|MZ|LT|C\.?\s*P\.?)\b|\b(?:CL[A4]VE|ELECT[O0]R|CURP|EST[A4]D[O0]|MUNICIP[I1][O0]|L[O0]C[A4]L[I1]D[A4]D|SECC[I1][O0]N|VIGENC[I1][A4]|EM[I1]S[I1][O0]N|REGISTR[O0])\b/

/** "DOMICILIO" leído con hasta 2 letras cambiadas (DOMICIUO, DOMICILJO, D0MICILI0…). */
function pareceDomicilio(tok: string): boolean {
  return tok.length >= 7 && tok.length <= 11 && tok.startsWith('D') && distancia(tok.replace(/0/g, 'O').replace(/1/g, 'I'), 'DOMICILIO') <= 2
}
/**
 * La línea ya es el domicilio: la etiqueta, una palabra de dirección, "ENTRE" o un número de calle
 * (2-3 dígitos que no son parte de una fecha, en una línea que no habla de fecha, sexo o edad).
 */
function esDomicilio(linea: string): boolean {
  const n = norm(linea)
  if (STOP_NOMBRE.test(n) || /\bENTRE\b/.test(n)) return true
  if (n.split(/[^A-Z0-9]+/).some(pareceDomicilio)) return true
  if (/FECHA|NACIM|SEXO|EDAD/.test(n)) return false
  return /(?<![\/\d])\b\d{2,3}\b(?![\/\d])/.test(n)
}
function corrigeDigitosEnPalabra(tok: string): string {
  if (!/[A-ZÁÉÍÓÚÜÑ]/i.test(tok)) return tok
  return tok
    .replace(/0/g, 'O')
    .replace(/1/g, 'I')
    .replace(/3/g, 'E')
    .replace(/4/g, 'A')
    .replace(/5/g, 'S')
    .replace(/6/g, 'G')
    .replace(/8/g, 'B')
}

function limpiaNombre(l: string): string {
  const n = norm(l)
  // Si la línea completa es parte del encabezado institucional o de otra sección, descártala de inmediato
  if (ENCABEZADO_INE_RE.test(n) || STOP_NOMBRE.test(n)) return ''
  const sinCola = l
    .replace(/\b(?:SEXO|SEX[O0]|FECHA|NACIMIENTO|EDAD|ESTADO|MUNICIPIO|LOCALIDAD|DOMICILIO|D[O0]M[I1L!|]C[I1LU!|][L1IU!|]{0,2}[O0Q]|CLAVE|ELECTOR|CURP|REGISTRO|EMISION|VIGENCIA|SECCION|CREDENCIAL|PARA|VOTAR|INSTITUTO|NACIONAL|ELECTORAL)\b.*$/i, '')
    .replace(/\b\d{1,2}\s*[\/.\-]\s*\d{1,2}\s*[\/.\-]\s*\d{2,4}\b.*$/g, '')
    .replace(/[^A-ZÁÉÍÓÚÜÑa-záéíóúüñ0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(corrigeDigitosEnPalabra)
    .join(' ')
  const limpia = sinCola
    .replace(/[^A-ZÁÉÍÓÚÜÑa-záéíóúüñ ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .replace(/(?:^|\s+)[HM](?=\s*$)/, '')
    .trim()
  if (!limpia) return ''
  if (ENCABEZADO_INE_RE.test(norm(limpia)) || STOP_NOMBRE.test(norm(limpia))) return ''
  const palabras = limpia.split(' ').filter(Boolean).filter(palabraDeNombre)
  if (!palabras.length || palabras.every(p => RUIDO_NOMBRE.test(p))) return ''
  return palabras.join(' ')
}

// Partículas y nombres cortos reales; cualquier otra palabra de 1-2 letras suele ser ruido del fondo
// (mapa, hologramas, foto fantasma) que el OCR confunde con letras.
const CORTAS_VALIDAS = /^(?:Y|DE|LA|EL|DA|DO|DI|DU|MC|LI|LU|WU|XU|YU|HU)$/
/** Descarta letras sueltas y "palabras" sin vocales (KKK, DG, TT…), que no existen en nombres. */
function palabraDeNombre(p: string): boolean {
  const s = sinAcentos(p)
  if (pareceDomicilio(norm(s))) return false
  if (s.length <= 2) return CORTAS_VALIDAS.test(s)
  return /[AEIOUY]/.test(s)
}

function nombreDelFrente(lineas: string[], sinEtiquetaNombre = false): { nombre?: string; lineas: number; sobra?: boolean } {
  const iNom = lineas.findIndex(l => /^\W*(?:N[O0]M[B8R][R][E3]|N[O0]M[E3][R][E3]|H[O0]MBRE|N[O0]MBRE)\b/.test(norm(l)))
  let crudas: string[]
  if (iNom >= 0) {
    let iDom = lineas.findIndex((l, i) => i > iNom && esDomicilio(l))
    if (iDom < 0 || iDom > iNom + 6) iDom = iNom + 5
    const primera = lineas[iNom].replace(/^\W*(?:N[O0]M[B8R][R][E3]|N[O0]M[E3][R][E3]|H[O0]MBRE|N[O0]MBRE)\b/i, '')
    crudas = [primera, ...lineas.slice(iNom + 1, iDom)]
  } else if (sinEtiquetaNombre) {
    let iStart = 0
    for (let i = 0; i < lineas.length; i++) {
      if (ENCABEZADO_INE_RE.test(norm(lineas[i]))) iStart = i + 1
    }
    const despuesHeader = lineas.slice(iStart)
    const iStop = despuesHeader.findIndex(l => esDomicilio(l))
    crudas = (iStop >= 0 ? despuesHeader.slice(0, iStop) : despuesHeader).slice(0, 5)
  } else {
    return { lineas: 0 }
  }

  const limpias = crudas
    .map(limpiaNombre)
    .filter(l => l.length >= 2 && !/\d/.test(l) && !RUIDO_NOMBRE.test(l))
    .slice(0, 4)
  const sobra = limpias.length > 3
  if (sobra) limpias.length = 3
  if (limpias.length === 0) return { lineas: 0 }
  if (limpias.length === 1) return { nombre: limpias[0], lineas: 1 }
  // Si quedaron 3+ líneas: 2 apellidos arriba y 1-2 líneas de nombres abajo.
  const nAp = limpias.length >= 3 ? 2 : 1
  const apellidos = limpias.slice(0, nAp).join(' ')
  const nombres = limpias.slice(nAp).join(' ')
  return { nombre: `${nombres} ${apellidos}`.trim(), lineas: limpias.length, sobra }
}

interface DatosMrz {
  nombre?: string
  fechaNacYYMMDD?: string
  sexo?: 'H' | 'M'
  vigencia?: number
}

/**
 * Extrae datos de la zona de lectura mecánica (MRZ) del reverso de la INE (ICAO TD1):
 * - Línea 2: <YYMMDD nac><d><H|M|F><YYMMDD vig><d>MEX...
 * - Línea 3: APELLIDO1<APELLIDO2<<NOMBRE(S)<<<
 */
function datosDelReversoMrz(lineas: string[]): DatosMrz {
  const out: DatosMrz = {}
  for (const l of lineas) {
    const c = norm(l).replace(/\s+/g, '').replace(/[«‹〈]/g, '<')

    // Línea 2 MRZ (contiene fecha nac + sexo + fecha vencimiento + MEX)
    const m2 = c.match(/([0-9OQDILZSGTB]{6})([0-9OQDILZSGTB<])([HMFX01])([0-9OQDILZSGTB]{6})([0-9OQDILZSGTB<])M[E3]X/)
    if (m2) {
      const fnac = digitosSinLetraA(m2[1])
      const fvig = digitosSinLetraA(m2[4])
      const rawSex = m2[3]
      const sex = rawSex === 'H' ? 'H' : (rawSex === 'M' || rawSex === 'F') ? 'M' : undefined
      if (fnac.length === 6 && fechaOk(fnac.slice(0, 2), fnac.slice(2, 4), fnac.slice(4, 6))) {
        out.fechaNacYYMMDD = fnac
      }
      if (sex) out.sexo = sex
      if (fvig.length === 6 && fechaOk(fvig.slice(0, 2), fvig.slice(2, 4), fvig.slice(4, 6))) {
        const y = 2000 + Number(fvig.slice(0, 2))
        if (y >= 2015 && y <= 2099) out.vigencia = y
      }
      continue
    }

    // Descarta línea 1 del MRZ (IDMEX...) o líneas con dígitos largos (nunca son la línea 3 de nombre)
    if (/(?:IDMEX|1DMEX|DMEX|MEX<|\d{5,})/.test(c)) continue

    // Línea 3 MRZ (APELLIDO1<APELLIDO2<<NOMBRES<<<<...): separa en el primer '<<' y limpia relleno final
    const sinRelleno = c.replace(/<{2,}(?:[CKELS]<*)*$/, '')
    const sep = sinRelleno.indexOf('<<')
    if (sep > 1) {
      const rawAp = sinRelleno.slice(0, sep).replace(/^<+/, '')
      const rawNom = sinRelleno.slice(sep + 2).replace(/<{2,}/g, '<').replace(/<[CKELS]$/, '').replace(/<+$/, '')
      const aLetrasMrz = (s: string) => letrasDe(s).replace(/3/g, 'E').replace(/4/g, 'A').replace(/7/g, 'T').replace(/9/g, 'G')
      const tokAp = aLetrasMrz(rawAp).split('<').filter(t => t.length >= 2 || /^(?:DE|LA|EL|Y|I)$/.test(t))
      const tokNom = aLetrasMrz(rawNom).split('<').filter(t => t.length >= 2 || /^(?:Y|I)$/.test(t))
      const apellidos = tokAp.join(' ').trim()
      const nombres = tokNom.join(' ').trim()
      if (apellidos.length >= 2 && nombres.length >= 2) {
        out.nombre = `${nombres} ${apellidos}`
      }
    }
  }
  return out
}

const letras = (s: string) => sinAcentos(s).toUpperCase().replace(/[^A-Z]/g, '')
function distancia(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) dp[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  return dp[a.length][b.length]
}

export interface ExtrasLectura {
  textoNombreZona?: string
  textoPieZona?: string
  seccionGeo?: number
  vigenciaGeo?: number
  /** Texto de la lectura dedicada (solo dígitos) del recuadro de la sección. */
  textoSeccionDigitos?: string
  /** Secciones que existen en el catálogo. Si viene, una sección fuera del catálogo queda dudosa. */
  seccionesValidas?: ReadonlySet<number>
}

/** Número de sección (3-4 dígitos) dentro de una lectura que solo debía traer dígitos. */
export function seccionDeDigitos(texto: string): number | undefined {
  const toks = [...norm(texto).matchAll(/[0-9OQDILZSGTB|!]{3,4}/g)].map(m => digitosSinLetraA(m[0]))
  const t = toks.find(x => x.length === 4) ?? toks.find(x => x.length === 3)
  const n = t ? Number(t) : NaN
  return n >= 1 && n <= 9999 ? n : undefined
}

function extraerSeccion(texto: string): number | undefined {
  const t = norm(texto)
  // 1) Patrón directo: SECCIÓN seguido de 3-4 dígitos en misma línea o siguiente
  const mSec = t.match(/SECC[I1L!|]?[O0Q]N[\s:.\-]{0,16}([0-9OQDILZSGTB|!]{3,4})(?![0-9A-Z])/)
  if (mSec) {
    const n = Number(digitosSinLetraA(mSec[1]))
    if (n >= 1 && n <= 9999) return n
  }
  // 2) Formato tabular de INE (Modelos G/H): encabezado "SECCIÓN VIGENCIA" y valores en línea(s) siguiente(s)
  const lineas = t.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const iSec = lineas.findIndex(l => /SECC[I1L!|]?[O0Q]N/.test(l))
  if (iSec >= 0) {
    const bloque = lineas.slice(iSec, iSec + 3).join(' ')
      .replace(/\b(?:L[O0]C[A4]L[I1]D[A4]D|MUNICIP[I1][O0]|EST[A4]D[O0])\s*[:.]?\s*[0-9OQDILZSGTB|!]{1,4}\b/g, ' ')
      .replace(/\b[0-9OQDILZSGTB|!]{4}\s*[-–/]\s*[0-9OQDILZSGTB|!]{4}\b/g, ' ') // quita el rango de vigencia, aunque venga mal leído
      .replace(/\b(?:19\d\d|20[0-4]\d)\b/g, ' ')         // quita años sueltos (registro/emisión/vigencia)
    const toks = [...bloque.matchAll(/(?<![0-9A-Z])([0-9OQDILZSGTB|!]{4})(?![0-9A-Z])/g)]
    for (const tk of toks) {
      const n = Number(digitosSinLetraA(tk[1]))
      if (n >= 1 && n <= 9999) return n
    }
  }
  return undefined
}

function extraerVigencia(texto: string): number | undefined {
  const t = norm(texto)
  const mVigRango = t.match(/VIGENCIA[\s:.\-]{0,16}([0-9OQDILZSGTB|!]{4})\s*[-–/]\s*([0-9OQDILZSGTB|!]{4})(?![0-9])/)
  if (mVigRango) {
    const y = Number(digitosSinLetraA(mVigRango[2]))
    if (y >= 2000 && y <= 2099) return y
  }
  // Prioriza cualquier rango YYYY-YYYY realista de vigencia antes que un año suelto (evita tomar AÑO DE REGISTRO)
  for (const m of t.matchAll(/(?<![0-9])([0-9OQDILZSGTB|!]{4})\s*[-–/]\s*([0-9OQDILZSGTB|!]{4})(?![0-9])/g)) {
    const y1 = Number(digitosSinLetraA(m[1]))
    const y2 = Number(digitosSinLetraA(m[2]))
    if (y1 >= 2010 && y1 <= 2040 && y2 > y1 && y2 - y1 <= 15 && y2 >= 2018 && y2 <= 2055) {
      return y2
    }
  }
  const mVigSimple = t.match(/VIGENCIA[\s:.\-]{0,16}([0-9OQDILZSGTB|!]{4})(?![0-9])/)
  if (mVigSimple) {
    const y = Number(digitosSinLetraA(mVigSimple[1]))
    if (y >= 2000 && y <= 2099) return y
  }
  return undefined
}

export interface PalabraOcr {
  texto: string
  x0: number
  y0: number
  x1: number
  y1: number
  conf?: number
}

export interface RegionNorm {
  x: number
  y: number
  w: number
  h: number
}

export interface GeometriaIne {
  nombreRect?: RegionNorm
  claveRect?: RegionNorm
  seccionRect?: RegionNorm
  /** Solo el número de la sección, justo debajo de la etiqueta SECCIÓN (para leerlo con lista de dígitos). */
  seccionValorRect?: RegionNorm
  vigenciaRect?: RegionNorm
  nombreTexto?: string
  seccion?: number
  vigencia?: number
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
function normRect(x0: number, y0: number, x1: number, y1: number, ancho: number, alto: number): RegionNorm {
  const x = clamp01(x0 / ancho)
  const y = clamp01(y0 / alto)
  const w = clamp01((x1 - x0) / ancho)
  const h = clamp01((y1 - y0) / alto)
  return { x, y, w: Math.min(1 - x, Math.max(0.05, w)), h: Math.min(1 - y, Math.max(0.05, h)) }
}

/**
 * Motor geométrico 2D: usa las coordenadas (x0,y0,x1,y1) de cada palabra detectada en la INE
 * para delimitar exactamente Nombre (entre encabezado/NOMBRE y DOMICILIO, a la izquierda de SEXO),
 * Clave/CURP y las columnas Sección y Vigencia aunque haya sombras o columnas desalineadas.
 */
export function extraerPorGeometria(palabras: PalabraOcr[], ancho: number, alto: number): GeometriaIne {
  if (!palabras.length || ancho <= 0 || alto <= 0) return {}
  const cx = (p: PalabraOcr) => (p.x0 + p.x1) / 2
  const cy = (p: PalabraOcr) => (p.y0 + p.y1) / 2
  const limpias = palabras.filter(p => p.texto.trim().length > 0 && (p.conf === undefined || p.conf >= 15))

  // 1) Ancla de NOMBRE y encabezado superior
  const limpiaTok = (t: string) => norm(t).replace(/[^0-9A-Z]/g, '')
  const headerWords = limpias.filter(p => p.y1 < alto * 0.34 && /^(?:INSTITUT[O0]|NACI[O0]N[A4]L|ELECT[O0]R[A4]L|CREDEN[CG]I[A41IL]{1,2}|V[O0]T[A4]R|M[E3]XIC[O0])$/.test(limpiaTok(p.texto)))
  const headerBotY = headerWords.length ? Math.max(...headerWords.map(p => p.y1)) : undefined

  const nomAnchor = limpias.find(p =>
    p.x0 < ancho * 0.65 && p.y0 < alto * 0.55 && /^(?:N[O0]M[B8R]{1,2}[RE3]{1,2}|H[O0]MBRE|N[O0]MBRE)$/.test(limpiaTok(p.texto)),
  )

  const nameTopY = nomAnchor
    ? nomAnchor.y1 + alto * 0.002
    : (headerBotY !== undefined ? headerBotY + alto * 0.01 : alto * 0.16)

  const stopWords = limpias.filter(p =>
    p.y0 > nameTopY + alto * 0.02 &&
    /^(?:D[O0]M[I1L!|]C[I1LU!|][L1IU!|]{0,2}[O0Q]|C[A4]LLE|FECHA|NACIMIENTO|CL[A4]VE|CURP)$/.test(limpiaTok(p.texto)),
  )
  const stopDom = stopWords.find(p => /D[O0]M[I1L]C/.test(norm(p.texto)))
  const rawBotY = stopWords.length ? Math.min(...stopWords.map(p => p.y0)) - alto * 0.004 : nameTopY + alto * 0.25
  const nameBotY = Math.min(nameTopY + alto * 0.27, Math.max(nameTopY + alto * 0.09, rawBotY))

  const sexoAnchor = limpias.find(p =>
    p.x0 > ancho * 0.58 && p.y0 >= nameTopY - alto * 0.06 && p.y0 <= nameBotY + alto * 0.04 &&
    /^(?:SEXO|SEX[O0]|EDAD)$/.test(limpiaTok(p.texto)),
  )
  // Nunca recortar el ancho por debajo de 0.87 para no amputar el final de nombres/apellidos largos;
  // solo se excluyen palabras ubicadas en la misma fila que SEXO a su derecha.
  const nameRightX = ancho * 0.87
  const nameLeftX = Math.max(ancho * 0.21, nomAnchor ? nomAnchor.x0 - ancho * 0.035 : ancho * 0.23)

  let nombreRect: RegionNorm | undefined
  let nombreTexto: string | undefined
  if (nameBotY > nameTopY + alto * 0.05 && nameRightX > nameLeftX + ancho * 0.18) {
    nombreRect = normRect(nameLeftX - ancho * 0.01, nameTopY - alto * 0.005, nameRightX, nameBotY, ancho, alto)
    const dentro = limpias
      .filter(p => {
        if (cx(p) < nameLeftX || cx(p) > nameRightX || cy(p) < nameTopY || cy(p) > nameBotY) return false
        if (sexoAnchor && Math.abs(cy(p) - cy(sexoAnchor)) <= alto * 0.036 && p.x0 >= sexoAnchor.x0 - ancho * 0.015) return false
        return true
      })
      .sort((a, b) => cy(a) - cy(b) || a.x0 - b.x0)
    // Agrupa palabras por fila (tolerancia vertical ~2.2% del alto de tarjeta)
    const filas: PalabraOcr[][] = []
    for (const w of dentro) {
      const ultima = filas[filas.length - 1]
      if (ultima && Math.abs(cy(ultima[0]) - cy(w)) <= alto * 0.024) ultima.push(w)
      else filas.push([w])
    }
    const lineasNom = filas.map(f => f.sort((a, b) => a.x0 - b.x0).map(w => w.texto).join(' '))
    if (lineasNom.length) nombreTexto = lineasNom.join('\n')
  }

  // 2) Ancla de Clave / CURP
  const claveStartAnchor = limpias.find(p => p.y0 > alto * 0.45 && /^(?:CL[A4]VE|ELECT[O0]R|CURP)$/.test(norm(p.texto).replace(/[^0-9A-Z]/g, '')))
  const claveTopY = claveStartAnchor
    ? Math.max(alto * 0.44, claveStartAnchor.y0 - alto * 0.025)
    : (stopDom ? Math.max(alto * 0.46, stopDom.y1 + alto * 0.11) : alto * 0.50)
  const claveRect = normRect(ancho * 0.21, claveTopY, ancho * 0.89, Math.min(alto * 0.88, claveTopY + alto * 0.34), ancho, alto)

  // 3) Anclas de SECCIÓN y VIGENCIA por alineación vertical en columna 2D
  const secAnchor = limpias.find(p => p.y0 > alto * 0.55 && /^SECC/.test(norm(p.texto).replace(/[^0-9A-Z]/g, '')))
  const vigAnchor = limpias.find(p => p.y0 > alto * 0.55 && /^VIGENC/.test(norm(p.texto).replace(/[^0-9A-Z]/g, '')))

  let seccion: number | undefined
  let seccionRect: RegionNorm | undefined
  let seccionValorRect: RegionNorm | undefined
  if (secAnchor) {
    seccionRect = normRect(secAnchor.x0 - ancho * 0.05, secAnchor.y0 - alto * 0.02, secAnchor.x1 + ancho * 0.14, secAnchor.y1 + alto * 0.15, ancho, alto)
    const altoEtiqueta = Math.max(secAnchor.y1 - secAnchor.y0, alto * 0.02)
    // El número va alineado a la izquierda con la etiqueta, inmediatamente debajo; a la derecha empieza la vigencia.
    seccionValorRect = normRect(secAnchor.x0 - ancho * 0.02, secAnchor.y1 - altoEtiqueta * 0.6, secAnchor.x1 + ancho * 0.01, secAnchor.y1 + altoEtiqueta * 2.4, ancho, alto)
    const scx = cx(secAnchor)
    const cands = limpias
      .filter(p => p !== secAnchor && p.y0 >= secAnchor.y0 - alto * 0.02 && p.y0 <= secAnchor.y1 + alto * 0.15 && Math.abs(cx(p) - scx) <= ancho * 0.15)
      .sort((a, b) => a.y0 - b.y0)
    for (const w of cands) {
      const d = digitosSinLetraA(norm(w.texto).replace(/[^0-9A-Z|!]/g, ''))
      if (d.length >= 3 && d.length <= 4) {
        const n = Number(d)
        if (n >= 1 && n <= 9999) { seccion = n; break }
      }
    }
  }

  let vigencia: number | undefined
  let vigenciaRect: RegionNorm | undefined
  if (vigAnchor) {
    vigenciaRect = normRect(vigAnchor.x0 - ancho * 0.05, vigAnchor.y0 - alto * 0.02, Math.min(ancho, vigAnchor.x1 + ancho * 0.18), vigAnchor.y1 + alto * 0.15, ancho, alto)
    const vcx = cx(vigAnchor)
    const textoCol = limpias
      .filter(p => p !== vigAnchor && p.y0 >= vigAnchor.y0 - alto * 0.02 && p.y0 <= vigAnchor.y1 + alto * 0.15 && Math.abs(cx(p) - vcx) <= ancho * 0.18)
      .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)
      .map(p => p.texto)
      .join(' ')
    vigencia = extraerVigencia(`VIGENCIA ${textoCol}`)
  }

  return { nombreRect, claveRect, seccionRect, seccionValorRect, vigenciaRect, nombreTexto, seccion, vigencia }
}

function reconciliarNombre(frontNombre: string, revNombre: string): { nombre: string; dudoso: boolean; aviso?: string } {
  const wf = norm(frontNombre).split(/\s+/).filter(Boolean)
  const wr = norm(revNombre).split(/\s+/).filter(Boolean)
  const a = letras(frontNombre), b = letras(revNombre)
  if (a === b) return { nombre: frontNombre, dudoso: false }

  const alinean = (x: string, y: string) => {
    const p = Math.min(3, x.length, y.length)
    return x === y || (p >= 3 && x.slice(0, p) === y.slice(0, p)) || distancia(x, y) <= Math.max(1, Math.floor(Math.max(x.length, y.length) * 0.35))
  }

  // Si ambos comparten palabras, fusiona palabra por palabra conservando siempre la versión completa más larga
  // (evita que el MRZ truncado a 30 chars recorte el frente, y evita que el frente truncado gane al MRZ completo).
  let coincidencias = 0
  const combinadas = wr.map(r => {
    const matchF = wf.find(f => alinean(f, r))
    if (!matchF) return r
    coincidencias++
    if (matchF === r) return r
    if (r.startsWith(matchF)) return r
    if (matchF.startsWith(r)) return matchF
    // Letras sueltas pegadas por delante en el frente (p. ej. la "C" de una calle del domicilio → "CGOMEZ"):
    // el reverso (MRZ) no recorta el inicio de una palabra, así que gana su versión.
    if (matchF.endsWith(r)) return r
    return r.length >= matchF.length ? r : matchF
  })

  if (coincidencias >= 2) {
    // Agrega palabras del frente que no estaban en el MRZ (por ej. un 2.º nombre cortado por límite de 30 chars atrás).
    // Solo si el MRZ pudo venir recortado: si el nombre cabe holgado en sus 30 caracteres, está completo y
    // una palabra de más en el frente es basura de la lectura (ruido del fondo, el domicilio…).
    const mrzCompleto = b.length + wr.length + 1 <= 28
    for (const f of wf) {
      if (!mrzCompleto && f.length >= 2 && !combinadas.some(c => alinean(f, c))) combinadas.push(f)
    }
    const unido = combinadas.join(' ')
    const usoRev = letras(unido) !== a
    return {
      nombre: unido,
      dudoso: usoRev && distancia(a, b) > Math.max(2, Math.floor(Math.max(a.length, b.length) * 0.25)),
      aviso: usoRev ? 'Se completó el nombre combinando frente y reverso.' : undefined,
    }
  }

  if (distancia(a, b) <= Math.max(2, Math.floor(Math.max(a.length, b.length) * 0.2))) {
    // Nunca reemplaces un frente completo más largo por un reverso recortado
    return b.length > a.length
      ? { nombre: revNombre, dudoso: false, aviso: 'Se usó el nombre del reverso (más completo).' }
      : { nombre: frontNombre, dudoso: false }
  }

  return { nombre: frontNombre, dudoso: true, aviso: 'El nombre del frente y el del reverso no coinciden del todo.' }
}

export function parseCredencial(
  textoFrente: string,
  textoReverso = '',
  anioActual = new Date().getFullYear(),
  extras?: ExtrasLectura,
): LecturaCredencial {
  const res: LecturaCredencial = { dudosos: [], avisos: [] }
  const dudar = (c: Campo) => { if (!res.dudosos.includes(c)) res.dudosos.push(c) }
  const todo = `${extras?.textoNombreZona ?? ''}\n${textoFrente}\n${extras?.textoPieZona ?? ''}\n${textoReverso}`
  const lineas = todo.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const lineasFrente = textoFrente.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const mrz = datosDelReversoMrz(textoReverso ? textoReverso.split(/\r?\n/) : lineas)

  const bonusMrzCurp = (c: string) => {
    let b = 0
    if (mrz.fechaNacYYMMDD && c.slice(4, 10) === mrz.fechaNacYYMMDD) b += 2
    if (mrz.sexo && c[10] === mrz.sexo) b += 1
    return b
  }
  const bonusMrzClave = (c: string) => {
    let b = 0
    if (mrz.fechaNacYYMMDD && c.slice(6, 12) === mrz.fechaNacYYMMDD) b += 2
    if (mrz.sexo && c[14] === mrz.sexo) b += 1
    return b
  }

  // Clave de elector (primero: es la fuente independiente para corregir la CURP)
  const claveC = candidatos(lineas, PLANTILLA_CLAVE, claveFechaOk, /CLAVE|ELECTOR/, bonusMrzClave)
  if (claveC.length) res.claveElector = mejor(claveC).texto

  // CURP. La clave de elector la respalda: misma fecha y sexo, y comparten la inicial del primer
  // apellido (posición 1 en ambas) y la del segundo (posición 3 de la CURP, 3 de la clave).
  const claveRef = res.claveElector && claveFechaOk(res.claveElector) ? res.claveElector : undefined
  const bonusCurp = (c: string) => {
    let b = bonusMrzCurp(c)
    if (claveRef) {
      if (c[0] === claveRef[0]) b += 1
      if (c[2] === claveRef[2]) b += 1
      if (c.slice(4, 10) === claveRef.slice(6, 12)) b += 2
      if (c[10] === claveRef[14]) b += 1
    }
    return b
  }
  const curpC = candidatos(lineas, PLANTILLA_CURP, curpFechaOk, /CURP/, bonusCurp)
  const ordenCurp = (c: Cand[]) => c.slice().sort((a, b) => b.bonus - a.bonus || a.sust - b.sust)
  const curpValidas = curpC.filter(c => curpConDigitoValido(c.texto))
  if (curpValidas.length) {
    res.curp = ordenCurp(curpValidas)[0].texto
  } else if (curpC.length) {
    // Prueba la corrección en cada candidata, de la mejor respaldada a la peor.
    let arreglada: { curp: string; aviso: string } | null = null
    for (const c of ordenCurp(curpC)) { arreglada = repararCurp(c.texto, res.claveElector); if (arreglada) break }
    if (arreglada) { res.curp = arreglada.curp; res.avisos.push(arreglada.aviso); dudar('curp') }
    else { res.curp = ordenCurp(curpC)[0].texto; dudar('curp'); res.avisos.push('El dígito verificador de la CURP no cuadra: revisa cada carácter.') }
  }

  if (res.curp) {
    const ajustada = homoclaveSegunSiglo(res.curp, todo, anioActual, mrz.fechaNacYYMMDD?.slice(0, 2))
    if (ajustada !== res.curp && (curpConDigitoValido(ajustada) || !curpConDigitoValido(res.curp))) res.curp = ajustada
  }

  // Cruce clave de elector ↔ CURP (y MRZ reverso)
  if (res.claveElector && res.curp) {
    const fClave = res.claveElector.slice(6, 12), fCurp = res.curp.slice(4, 10)
    const sClave = res.claveElector[14], sCurp = res.curp[10]
    if (fClave !== fCurp || (sClave !== sCurp && sCurp !== 'X')) {
      if (curpConDigitoValido(res.curp) && !res.dudosos.includes('curp')) {
        res.claveElector = res.claveElector.slice(0, 6) + fCurp + res.claveElector.slice(12, 14) + (sCurp === 'X' ? sClave : sCurp) + res.claveElector.slice(15)
        res.avisos.push('La clave de elector se completó con la fecha de la CURP; compárala con la credencial.')
        dudar('claveElector')
      } else { dudar('claveElector'); dudar('curp'); res.avisos.push('La clave de elector y la CURP no coinciden en fecha de nacimiento o sexo.') }
    }
  } else {
    if (res.claveElector && !res.curp) dudar('curp')
    if (res.curp && !res.claveElector) dudar('claveElector')
  }

  // Sección: junta las lecturas (de la más precisa a la más general) y la valida contra el catálogo.
  // Las lecturas dedicadas (una por línea, con distintos tratamientos de imagen) van primero, la más repetida antes.
  const lecturasDigitos = (extras?.textoSeccionDigitos ?? '').split(/\r?\n/).map(seccionDeDigitos).filter((n): n is number => n !== undefined)
  const votos = new Map<number, number>()
  for (const n of lecturasDigitos) votos.set(n, (votos.get(n) ?? 0) + 1)
  const porVotos = [...votos.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n)
  const candSec = [
    ...porVotos,
    extraerSeccion(extras?.textoPieZona ?? ''),
    extraerSeccion(todo),
    extras?.seccionGeo,
  ].filter((n): n is number => n !== undefined)
  const catalogo = extras?.seccionesValidas
  if (candSec.length) {
    const enCatalogo = catalogo?.size ? candSec.find(n => catalogo.has(n)) : undefined
    res.seccion = enCatalogo ?? candSec[0]
    if (catalogo?.size && enCatalogo === undefined) {
      dudar('seccion')
      res.avisos.push(`La sección ${res.seccion} no está en el catálogo: revísala con la credencial.`)
    } else if (enCatalogo !== undefined
      ? enCatalogo !== candSec[0]
      : candSec.length > 1 && !candSec.slice(1).includes(candSec[0])) {
      // La lectura principal no está confirmada por ninguna otra: se usa, pero hay que revisarla.
      dudar('seccion')
    }
  }

  // Vigencia
  const yVig = extraerVigencia(extras?.textoPieZona ?? '') ?? extraerVigencia(todo) ?? extras?.vigenciaGeo
  if (yVig) {
    res.vigencia = yVig
    if (yVig < anioActual || yVig > anioActual + 15) dudar('vigencia')
  }
  // Si el reverso MRZ trae año de vigencia, lo usa o valida contra el frente
  if (mrz.vigencia) {
    if (!res.vigencia) {
      res.vigencia = mrz.vigencia
      if (res.vigencia < anioActual || res.vigencia > anioActual + 15) dudar('vigencia')
    } else if (res.vigencia !== mrz.vigencia) {
      res.vigencia = mrz.vigencia
      res.dudosos = res.dudosos.filter(c => c !== 'vigencia')
      if (res.vigencia < anioActual || res.vigencia > anioActual + 15) dudar('vigencia')
    }
  }

  // Nombre: prioriza zona limpia de nombre si se extrajo, luego texto general del frente, cruzando con MRZ
  const frontZona = extras?.textoNombreZona
    ? nombreDelFrente(extras.textoNombreZona.split(/\r?\n/).map(l => l.trim()).filter(Boolean), true)
    : { lineas: 0 }
  const frontGen = nombreDelFrente(lineasFrente)
  const front = (frontZona.nombre && (!frontGen.nombre || frontZona.lineas >= frontGen.lineas)) ? frontZona : frontGen
  const rev = mrz.nombre
  if (front.nombre) {
    res.nombre = front.nombre
    if (front.lineas < 2) dudar('nombre')
    if (front.sobra) { dudar('nombre'); res.avisos.push('Había texto de más junto al nombre: revisa que esté completo.') }
    // Una "palabra" de más de 13 letras casi siempre son dos nombres pegados (el OCR perdió el espacio).
    if (front.nombre.split(/\s+/).some(p => p.length > 13)) {
      dudar('nombre')
      res.avisos.push('Parece que faltan espacios en el nombre: revísalo con la credencial.')
    }
    if (rev) {
      const rec = reconciliarNombre(front.nombre, rev)
      res.nombre = rec.nombre
      if (rec.dudoso) dudar('nombre')
      if (rec.aviso) res.avisos.push(rec.aviso)
    }
  } else if (rev) {
    res.nombre = rev; dudar('nombre')
  }

  for (const c of ['nombre', 'claveElector', 'curp', 'seccion', 'vigencia'] as Campo[]) {
    if (res[c] === undefined) dudar(c)
  }
  return res
}

export const lecturaCompleta = (l: LecturaCredencial) => l.dudosos.length === 0 && !!l.nombre && !!l.claveElector && !!l.curp && !!l.seccion && !!l.vigencia
export const lecturaVacia = (l: LecturaCredencial) => !l.nombre && !l.claveElector && !l.curp && !l.seccion && !l.vigencia
