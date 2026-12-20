const DATABASE_NAME = 'monthly-money'
const DATABASE_VERSION = 1
const STORE_NAME = 'snapshots'
const SNAPSHOT_KEY = 'app-state'

export const createIndexedDbEnvelope = (state, savedAt = new Date().toISOString()) => ({
  format: 'monthly-money-indexeddb',
  version: 1,
  savedAt,
  state,
})

const isRecord = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const isIsoTimestamp = (value) => typeof value === 'string' &&
  !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value

export const isIndexedDbEnvelope = (value) => {
  if (!isRecord(value) ||
      value.format !== 'monthly-money-indexeddb' ||
      value.version !== 1 ||
      !isIsoTimestamp(value.savedAt) ||
      !isRecord(value.state) ||
      value.state.version !== 4 ||
      !Array.isArray(value.state.recurring) ||
      !isRecord(value.state.months)) return false
  for (const key of ['categories', 'pots', 'accounts', 'ledger']) {
    if (value.state[key] !== undefined && !Array.isArray(value.state[key])) return false
  }
  return true
}

const openDatabase = (factory) => new Promise((resolve, reject) => {
  const request = factory.open(DATABASE_NAME, DATABASE_VERSION)
  let settled = false
  request.onupgradeneeded = () => {
    const db = request.result
    if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME)
  }
  request.onsuccess = () => {
    const db = request.result
    // A blocked request can later succeed after another tab closes. Do not leak that connection.
    if (settled) {
      db.close()
      return
    }
    settled = true
    db.onversionchange = () => db.close()
    resolve(db)
  }
  request.onerror = () => {
    if (settled) return
    settled = true
    reject(request.error ?? new Error('IndexedDB open failed'))
  }
  request.onblocked = () => {
    if (settled) return
    settled = true
    reject(new Error('IndexedDB upgrade is blocked by another tab'))
  }
})

const requestResult = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
})

const transactionDone = (transaction, label) => new Promise((resolve, reject) => {
  transaction.oncomplete = resolve
  transaction.onabort = () => reject(transaction.error ?? new Error(`IndexedDB ${label} aborted`))
  transaction.onerror = () => reject(transaction.error ?? new Error(`IndexedDB ${label} failed`))
})

/** Read the verified snapshot without changing the active application state. */
export const readIndexedDbSnapshot = async (factory = globalThis.indexedDB) => {
  if (!factory) return null
  let db
  try {
    db = await openDatabase(factory)
    const tx = db.transaction(STORE_NAME, 'readonly')
    const done = transactionDone(tx, 'snapshot read')
    const request = tx.objectStore(STORE_NAME).get(SNAPSHOT_KEY)
    const [value] = await Promise.all([requestResult(request), done])
    return isIndexedDbEnvelope(value) ? value : null
  } catch {
    return null
  } finally {
    db?.close()
  }
}

/**
 * Shadow-copy the canonical localStorage state to IndexedDB and verify the stored value.
 * localStorage remains authoritative until a separate, explicitly tested cutover.
 */
export const mirrorStateToIndexedDB = async (state, factory = globalThis.indexedDB) => {
  if (!factory || !state || state.version !== 4) return false
  let db
  try {
    db = await openDatabase(factory)
    const envelope = createIndexedDbEnvelope(state)
    const writeTx = db.transaction(STORE_NAME, 'readwrite')
    const writeDone = transactionDone(writeTx, 'write')
    const write = writeTx.objectStore(STORE_NAME).put(envelope, SNAPSHOT_KEY)
    await Promise.all([requestResult(write), writeDone])

    const readTx = db.transaction(STORE_NAME, 'readonly')
    const readDone = transactionDone(readTx, 'verification')
    const read = readTx.objectStore(STORE_NAME).get(SNAPSHOT_KEY)
    const [stored] = await Promise.all([requestResult(read), readDone])
    return isIndexedDbEnvelope(stored) && JSON.stringify(stored.state) === JSON.stringify(state)
  } catch {
    return false
  } finally {
    db?.close()
  }
}
