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

export const isIndexedDbEnvelope = (value) =>
  Boolean(value && typeof value === 'object' &&
    value.format === 'monthly-money-indexeddb' &&
    value.version === 1 &&
    typeof value.savedAt === 'string' &&
    value.state && typeof value.state === 'object' &&
    value.state.version === 4)

const openDatabase = (factory) => new Promise((resolve, reject) => {
  const request = factory.open(DATABASE_NAME, DATABASE_VERSION)
  request.onupgradeneeded = () => {
    const db = request.result
    if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME)
  }
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'))
  request.onblocked = () => reject(new Error('IndexedDB upgrade is blocked by another tab'))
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

// Attach transaction listeners immediately: a transaction may complete in the same
// task as its final request, before an await continuation gets a chance to run.
const transactionDone = (transaction, label) => new Promise((resolve, reject) => {
  transaction.oncomplete = resolve
  transaction.onabort = () => reject(transaction.error ?? new Error(`IndexedDB ${label} aborted`))
  transaction.onerror = () => reject(transaction.error ?? new Error(`IndexedDB ${label} failed`))
})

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
