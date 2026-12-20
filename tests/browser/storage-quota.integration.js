import { mirrorStateToIndexedDB, readIndexedDbSnapshot } from '../../src/lib/indexedDb.js'

const output = document.querySelector('#result')
const databaseName = 'reserve-quota-integration'
const chunkSize = 64 * 1024
const maxChunks = 128

const deleteDatabase = () => new Promise((resolve, reject) => {
  const request = indexedDB.deleteDatabase(databaseName)
  request.onsuccess = () => resolve()
  request.onerror = () => reject(request.error)
  request.onblocked = () => reject(new Error('Quota test database deletion was blocked'))
})

const openDatabase = () => new Promise((resolve, reject) => {
  const request = indexedDB.open(databaseName, 1)
  request.onupgradeneeded = () => request.result.createObjectStore('chunks')
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})

const writeChunk = (db, index) => new Promise((resolve, reject) => {
  const transaction = db.transaction('chunks', 'readwrite')
  transaction.objectStore('chunks').put(new Uint8Array(chunkSize), `chunk-${index}`)
  transaction.oncomplete = () => resolve(true)
  transaction.onabort = () => {
    const error = transaction.error || new Error('IndexedDB write transaction aborted')
    if (error.name === 'QuotaExceededError') resolve(false)
    else reject(error)
  }
  transaction.onerror = () => {
    // The transaction's abort event reports the final quota error.
  }
})

const run = async () => {
  if (!navigator.storage?.estimate) throw new Error('StorageManager.estimate() is unavailable')
  await deleteDatabase()
  const estimate = await navigator.storage.estimate()
  if (!Number.isFinite(estimate.quota) || estimate.quota <= 0) {
    throw new Error(`Browser did not expose a valid storage quota: ${JSON.stringify(estimate)}`)
  }

  const db = await openDatabase()
  let written = 0
  let quotaErrorObserved = false
  try {
    for (let index = 0; index < maxChunks; index += 1) {
      const saved = await writeChunk(db, index)
      if (!saved) {
        quotaErrorObserved = true
        break
      }
      written += 1
    }
  } finally {
    db.close()
  }

  if (!quotaErrorObserved) {
    throw new Error(`Quota override did not trigger QuotaExceededError after ${written} chunks (${written * chunkSize} bytes)`)
  }

  await deleteDatabase()
  const appState = {
    version: 4,
    currency: 'EUR',
    recurring: [],
    months: {},
    categories: [],
    pots: [],
    accounts: [],
    ledger: [],
  }
  const mirrored = await mirrorStateToIndexedDB(appState, indexedDB)
  if (mirrored !== false) {
    await new Promise((resolve) => {
      const request = indexedDB.deleteDatabase('monthly-money')
      request.onsuccess = resolve
      request.onerror = resolve
      request.onblocked = resolve
    })
    throw new Error('Application mirror unexpectedly succeeded despite the enforced quota')
  }
  if (await readIndexedDbSnapshot(indexedDB) !== null) {
    throw new Error('Failed mirror left a snapshot that could be offered for recovery')
  }
  const persisted = await navigator.storage.persisted().catch(() => false)
  return { quota: estimate.quota, usage: estimate.usage || 0, written, bytesBeforeFailure: written * chunkSize, persisted, mirrorGraceful: true }
}

run().then((result) => {
  output.dataset.status = 'passed'
  output.textContent = `PASS: native IndexedDB raised QuotaExceededError after ${result.bytesBeforeFailure} bytes; quota=${result.quota}, usage=${result.usage}, persistent=${result.persisted}, appMirrorGraceful=${result.mirrorGraceful}`
}).catch((error) => {
  output.dataset.status = 'failed'
  output.textContent = `FAIL: ${error?.stack || error}`
})
