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
const A_DIGITO: Record<string, string> = { O: '0', Q: '0', D: '0', I: '1', L: '1', '|': '1', '!': '1', Z: '2', S: '5', G: '6', T: '7', B: '8' }
const A_LETRA: Record<string, string> = { '0': 'O', '1': 'I', '2': 'Z', '5': 'S', '6': 'G', '8': 'B' }
// Alternativas de una sola letra para intentar corregir un dígito verificador que no cuadra.
const ALTERNAS: Record<string, string> = { O: '0', '0': 'O', I: '1', '1': 'I', S: '5', '5': 'S', B: '8', '8': 'B', Z: '2', '2': 'Z', G: '6', '6': 'G', D: '0', Q: '0' }

type Tipo = 'd' | 'l' | 's' | 'a'
const PLANTILLA_CLAVE: Tipo[] = [...'llllll', ...'dddddddd', 's', ...'ddd'] as Tipo[]
const PLANTILLA_CURP: Tipo[] = [...'llll', ...'dddddd', 's', ...'ll', ...'lll', 'a', 'd'] as Tipo[]

function forzar(ch: string, t: Tipo): string | null {
  switch (t) {
    case 'd': return /[0-9]/.test(ch) ? ch : (A_DIGITO[ch] ?? null)
    case 'l': return /[A-ZÑ]/.test(ch) ? ch : (A_LETRA[ch] ?? null)
    case 's': return ch === 'H' || ch === 'M' || ch === 'X' ? ch : null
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

function candidatos(lineas: string[], plantilla: Tipo[], ok: (t: string) => boolean, etiqueta: RegExp): Cand[] {
  const out: Cand[] = []
  for (let idx = 0; idx < lineas.length; idx++) {
    const linea = lineas[idx]
    const compacta = norm(linea).replace(/[^0-9A-Z|!]/g, '').replace(/Ñ/g, 'N')
    const prevNorm = idx > 0 ? norm(lineas[idx - 1]) : ''
    const bonus = etiqueta.test(norm(linea)) || etiqueta.test(prevNorm) ? 1 : 0
    for (let i = 0; i + 18 <= compacta.length; i++) {
      const aj = ajustar(compacta.slice(i, i + 18), plantilla)
      if (aj && ok(aj.texto)) out.push({ ...aj, bonus })
    }
  }
  return out
}

const mejor = (c: Cand[]) => c.slice().sort((a, b) => a.sust - b.sust || b.bonus - a.bonus)[0]

/** Intenta arreglar UNA sola confusión de caracteres para que el dígito verificador cuadre. */
function repararCurp(curp: string): string | null {
  const hallazgos = new Set<string>()
  for (let i = 0; i < 17; i++) {
    const alt = ALTERNAS[curp[i]]
    if (!alt) continue
    const prueba = curp.slice(0, i) + alt + curp.slice(i + 1)
    const aj = ajustar(prueba, PLANTILLA_CURP)
    if (aj && aj.sust === 0 && curpFechaOk(prueba) && curpConDigitoValido(prueba)) hallazgos.add(prueba)
  }
  const recalculado = curp.slice(0, 17) + digitoVerificadorCurp(curp.slice(0, 17))
  if (recalculado !== curp && curpFechaOk(recalculado)) hallazgos.add(recalculado)
  return hallazgos.size === 1 ? [...hallazgos][0] : null
}

const digitosDe = (s: string) => s.split('').map(c => (/[0-9]/.test(c) ? c : (A_DIGITO[c] ?? ''))).join('')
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

function limpiaNombre(l: string): string {
  return l
    .replace(/\bSEXO\b.*$/i, '')
    .replace(/\bFECHA\s*(?:DE\s*)?NAC(?:IMIENTO)?\b.*$/i, '')
    .replace(/\b\d{2}\s*[\/.\-]\s*\d{2}\s*[\/.\-]\s*\d{2,4}\b.*$/g, '')
    .replace(/\bEDAD\b.*$/i, '')
    .replace(/[^A-ZÁÉÍÓÚÜÑa-záéíóúüñ' .-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
}

const RUIDO_NOMBRE = /^(?:H|M|SEXO|EDAD|FECHA|DE|NACIMIENTO|DOMICILIO|INE|MEXICO|CLAVE|ELECTOR|CURP)$/

function nombreDelFrente(lineas: string[]): { nombre?: string; lineas: number } {
  const iNom = lineas.findIndex(l => /^\W*(?:N[O0]M[BR][RE]E?|HOMBRE)\b/.test(norm(l)))
  if (iNom < 0) return { lineas: 0 }
  let iDom = lineas.findIndex((l, i) => i > iNom && /DOMICILIO|^\W*CALLE\b|^\W*C\.?\s?\d|\bCOL\b|\bCLAVE\b|\bCURP\b/.test(norm(l)))
  if (iDom < 0 || iDom > iNom + 6) iDom = iNom + 5
  const primera = lineas[iNom].replace(/^\W*(?:N[O0]M[BR][RE]E?|HOMBRE)\b/i, '')
  const crudas = [primera, ...lineas.slice(iNom + 1, iDom)]
  const limpias = crudas
    .map(limpiaNombre)
    .filter(l => l.length >= 2 && !/\d/.test(l) && !RUIDO_NOMBRE.test(l))
    .slice(0, 3)
  if (limpias.length === 0) return { lineas: 0 }
  if (limpias.length === 1) return { nombre: limpias[0], lineas: 1 }
  const nombres = limpias[limpias.length - 1]
  const apellidos = limpias.slice(0, -1).join(' ')
  return { nombre: `${nombres} ${apellidos}`.trim(), lineas: limpias.length }
}

interface DatosMrz {
  nombre?: string
  fechaNacYYMMDD?: string
  sexo?: 'H' | 'M'
  vigencia?: number
}

/**
 * Extrae datos de la zona de lectura mecánica (MRZ) del reverso de la INE (ICAO TD1):
 * - Línea 2: <YYMMDD nac><d><H|M><YYMMDD vig><d>MEX...
 * - Línea 3: APELLIDO1<APELLIDO2<<NOMBRE(S)<<<
 */
function datosDelReversoMrz(lineas: string[]): DatosMrz {
  const out: DatosMrz = {}
  for (const l of lineas) {
    const c = norm(l).replace(/\s+/g, '').replace(/[«‹〈]/g, '<')

    // Línea 2 MRZ (contiene fecha nac + sexo + fecha vencimiento + MEX)
    const m2 = c.match(/([0-9OQDILZSGTB]{6})([0-9OQDILZSGTB<])([HMX01])([0-9OQDILZSGTB]{6})([0-9OQDILZSGTB<])MEX/)
    if (m2) {
      const fnac = digitosDe(m2[1])
      const fvig = digitosDe(m2[4])
      const sex = m2[3] === 'H' || m2[3] === 'M' ? m2[3] : undefined
      if (fnac.length === 6 && fechaOk(fnac.slice(0, 2), fnac.slice(2, 4), fnac.slice(4, 6))) {
        out.fechaNacYYMMDD = fnac
      }
      if (sex) out.sexo = sex
      if (fvig.length === 6 && fechaOk(fvig.slice(0, 2), fvig.slice(2, 4), fvig.slice(4, 6))) {
        const y = 2000 + Number(fvig.slice(0, 2))
        if (y >= 2015 && y <= 2099) out.vigencia = y
      }
    }

    // Línea 3 MRZ (APELLIDO1<APELLIDO2<<NOMBRES)
    const m3 = c.match(/([A-Z0-9]{2,}(?:<[A-Z0-9]{2,}){0,2})<<([A-Z0-9]{2,}(?:<[A-Z0-9]{2,})*)/)
    if (m3 && !c.startsWith('IDMEX')) {
      const apellidos = letrasDe(m3[1]).replace(/</g, ' ').trim()
      const nombres = letrasDe(m3[2]).replace(/</g, ' ').trim()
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

export function parseCredencial(textoFrente: string, textoReverso = '', anioActual = new Date().getFullYear()): LecturaCredencial {
  const res: LecturaCredencial = { dudosos: [], avisos: [] }
  const dudar = (c: Campo) => { if (!res.dudosos.includes(c)) res.dudosos.push(c) }
  const todo = `${textoFrente}\n${textoReverso}`
  const lineas = todo.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const lineasFrente = textoFrente.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const mrz = datosDelReversoMrz(textoReverso ? textoReverso.split(/\r?\n/) : lineas)

  // CURP
  const curpC = candidatos(lineas, PLANTILLA_CURP, curpFechaOk, /CURP/)
  const curpValidas = curpC.filter(c => curpConDigitoValido(c.texto))
  if (curpValidas.length) {
    res.curp = mejor(curpValidas).texto
  } else if (curpC.length) {
    const base = mejor(curpC).texto
    const arreglada = repararCurp(base)
    if (arreglada) { res.curp = arreglada; res.avisos.push('La CURP se corrigió automáticamente; compárala con la credencial.'); dudar('curp') }
    else { res.curp = base; dudar('curp'); res.avisos.push('El dígito verificador de la CURP no cuadra: revisa cada carácter.') }
  }

  if (res.curp) {
    const ajustada = homoclaveSegunSiglo(res.curp, todo, anioActual, mrz.fechaNacYYMMDD?.slice(0, 2))
    if (ajustada !== res.curp && (curpConDigitoValido(ajustada) || !curpConDigitoValido(res.curp))) res.curp = ajustada
  }

  // Clave de elector
  const claveC = candidatos(lineas, PLANTILLA_CLAVE, claveFechaOk, /CLAVE|ELECTOR/)
  if (claveC.length) res.claveElector = mejor(claveC).texto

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

  // Sección (acepta espacios, dos puntos o salto de línea entre SECCIÓN y los dígitos)
  const t = norm(todo)
  const mSec = t.match(/SECC[I1L!|]?[O0Q]N[\s:.\-]{0,12}([0-9OQDILZSGTB|!]{3,4})(?![0-9A-Z])/)
  if (mSec) {
    const n = Number(digitosDe(mSec[1]))
    if (n >= 1 && n <= 9999) res.seccion = n
  }

  // Vigencia: soporta "VIGENCIA 2023-2033" (toma el 2.º año) y "VIGENCIA\n2030"
  const mVigRango = t.match(/VIGENCIA[\s:.\-]{0,16}([0-9OQDILZSGTB|!]{4})\s*[-–/]\s*([0-9OQDILZSGTB|!]{4})(?![0-9])/)
  const mVigSimple = t.match(/VIGENCIA[\s:.\-]{0,16}([0-9OQDILZSGTB|!]{4})(?![0-9])/)
  const rawVig = mVigRango ? mVigRango[2] : mVigSimple ? mVigSimple[1] : undefined
  if (rawVig) {
    const y = Number(digitosDe(rawVig))
    if (y >= 2000 && y <= 2099) {
      res.vigencia = y
      if (y < anioActual || y > anioActual + 15) dudar('vigencia')
    }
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

  // Nombre
  const front = nombreDelFrente(lineasFrente)
  const rev = mrz.nombre
  if (front.nombre) {
    res.nombre = front.nombre
    if (front.lineas < 2) dudar('nombre')
    if (rev) {
      const a = letras(front.nombre), b = letras(rev)
      if (distancia(a, b) > Math.max(2, Math.floor(b.length * 0.2))) { dudar('nombre'); res.avisos.push('El nombre del frente y el del reverso no coinciden del todo.') }
      else if (a !== b) { res.nombre = rev; res.avisos.push('Se usó el nombre del reverso (más legible por su tipo de letra).') }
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
