// Cola offline persistente en IndexedDB cifrada con AES-256-GCM (Web Crypto).
// La llave CryptoKey se guarda como no-extraíble dentro de IndexedDB y nunca se
// almacena PII en localStorage ni en texto plano.
import type { Asistente, Workspace } from '../types'

export type AsistentePendiente = Omit<Asistente, 'id' | 'registradoEn'> & {
  opId: string
  capturadoEn: string
}

interface RegistroCifrado {
  id: string
  eventoId: string
  workspace: Workspace
  iv: Uint8Array
  ciphertext: ArrayBuffer
  creadoEn: string
}

const DB_NAME = 'vot_offline_db'
const DB_VERSION = 1
const STORE_KEYS = 'keystore'
const STORE_COLA = 'cola'
const KEY_ID = 'aes_offline_v1'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_KEYS)) db.createObjectStore(STORE_KEYS)
      if (!db.objectStoreNames.contains(STORE_COLA)) {
        const cola = db.createObjectStore(STORE_COLA, { keyPath: 'id' })
        cola.createIndex('workspace', 'workspace', { unique: false })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('No se pudo abrir IndexedDB.'))
  })
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function idbTxDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

async function getOrCreateKey(db: IDBDatabase): Promise<CryptoKey> {
  const tx = db.transaction(STORE_KEYS, 'readonly')
  const existing = await idbReq<CryptoKey | undefined>(tx.objectStore(STORE_KEYS).get(KEY_ID))
  if (existing) return existing

  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const wtx = db.transaction(STORE_KEYS, 'readwrite')
  wtx.objectStore(STORE_KEYS).put(key, KEY_ID)
  await idbTxDone(wtx)
  return key
}

export async function encolarOffline(workspace: Workspace, item: AsistentePendiente): Promise<void> {
  const db = await openDb()
  try {
    const key = await getOrCreateKey(db)
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const encoded = new TextEncoder().encode(JSON.stringify(item))
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded)
    const rec: RegistroCifrado = {
      id: item.opId,
      eventoId: item.eventoId,
      workspace,
      iv,
      ciphertext,
      creadoEn: item.capturadoEn,
    }
    const tx = db.transaction(STORE_COLA, 'readwrite')
    tx.objectStore(STORE_COLA).put(rec)
    await idbTxDone(tx)
  } finally {
    db.close()
  }
}

export async function listarOffline(workspace: Workspace): Promise<AsistentePendiente[]> {
  const db = await openDb()
  try {
    const tx = db.transaction(STORE_COLA, 'readonly')
    const idx = tx.objectStore(STORE_COLA).index('workspace')
    const rows = await idbReq<RegistroCifrado[]>(idx.getAll(workspace))
    if (rows.length === 0) return []
    const key = await getOrCreateKey(db)
    const out: AsistentePendiente[] = []
    for (const r of rows) {
      try {
        const iv = new Uint8Array(r.iv)
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, r.ciphertext)
        out.push(JSON.parse(new TextDecoder().decode(plain)) as AsistentePendiente)
      } catch {
        /* registro con llave antigua o corrupto: se omite */
      }
    }
    return out.sort((a, b) => a.capturadoEn.localeCompare(b.capturadoEn))
  } finally {
    db.close()
  }
}

export async function contarOffline(workspace: Workspace): Promise<number> {
  const db = await openDb()
  try {
    const tx = db.transaction(STORE_COLA, 'readonly')
    const idx = tx.objectStore(STORE_COLA).index('workspace')
    return await idbReq<number>(idx.count(workspace))
  } finally {
    db.close()
  }
}

export async function eliminarOffline(opIds: string[]): Promise<void> {
  if (opIds.length === 0) return
  const db = await openDb()
  try {
    const tx = db.transaction(STORE_COLA, 'readwrite')
    const store = tx.objectStore(STORE_COLA)
    for (const id of opIds) store.delete(id)
    await idbTxDone(tx)
  } finally {
    db.close()
  }
}

export async function limpiarColaOffline(): Promise<void> {
  try {
    const db = await openDb()
    try {
      const tx = db.transaction([STORE_COLA, STORE_KEYS], 'readwrite')
      tx.objectStore(STORE_COLA).clear()
      tx.objectStore(STORE_KEYS).clear()
      await idbTxDone(tx)
    } finally {
      db.close()
    }
  } catch {
    /* IndexedDB no disponible */
  }
}
