import { mirrorStateToIndexedDB, readIndexedDbSnapshot } from '../../src/lib/indexedDb.js'
import { saveLocalState } from '../../src/lib/storageCapabilities.ts'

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
  localStorage.setItem('reserve-quota-sentinel', 'last-known-good')
  const fillValue = 'x'.repeat(32 * 1024)
  let localStorageQuotaObserved = false
  let localStorageChunks = 0
  try {
    for (let index = 0; index < 256; index += 1) {
      localStorage.setItem(`reserve-quota-fill-${index}`, fillValue)
      localStorageChunks += 1
    }
  } catch (error) {
    if (error.name !== 'QuotaExceededError') throw error
    localStorageQuotaObserved = true
  }

  if (!localStorageQuotaObserved) {
    throw new Error(`Native localStorage did not raise QuotaExceededError after ${localStorageChunks} chunks`)
  }
  const saveResult = saveLocalState(() => localStorage, 'reserve-quota-new-snapshot', { version: 4, payload: 'x'.repeat(128 * 1024) })
  if (saveResult !== false) throw new Error('Application localStorage helper reported success after native quota exhaustion')
  if (localStorage.getItem('reserve-quota-sentinel') !== 'last-known-good') {
    throw new Error('The previous valid localStorage snapshot was lost after a quota failure')
  }

  for (let index = 0; index < localStorageChunks; index += 1) {
    localStorage.removeItem(`reserve-quota-fill-${index}`)
  }
  localStorage.removeItem('reserve-quota-sentinel')

  const persisted = await navigator.storage.persisted().catch(() => false)
  return { quota: estimate.quota, usage: estimate.usage || 0, written, bytesBeforeFailure: written * chunkSize, persisted, mirrorGraceful: true, localStorageQuotaObserved, localStorageSaveGraceful: true }
}

run().then((result) => {
  output.dataset.status = 'passed'
  output.textContent = `PASS: native IndexedDB raised QuotaExceededError after ${result.bytesBeforeFailure} bytes; quota=${result.quota}, usage=${result.usage}, persistent=${result.persisted}, appMirrorGraceful=${result.mirrorGraceful}, localStorageQuota=${result.localStorageQuotaObserved}, localStorageSaveGraceful=${result.localStorageSaveGraceful}`
}).catch((error) => {
  output.dataset.status = 'failed'
  output.textContent = `FAIL: ${error?.stack || error}`
})
