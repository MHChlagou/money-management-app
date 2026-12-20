import { mirrorStateToIndexedDB, readIndexedDbSnapshot } from '../../src/lib/indexedDb.js'

const output = document.querySelector('#result')
const databaseName = 'monthly-money'
const state = {
  version: 4,
  currency: 'EUR',
  recurring: [],
  months: { '2026-12': { salary: 3200, extraIncome: 0, overrides: {}, oneOffs: [] } },
  categories: [],
  pots: [],
  accounts: [],
  ledger: [],
  onboarded: true,
}

const run = async () => {
  if (!('indexedDB' in window)) throw new Error('Native IndexedDB is unavailable')
  const removed = await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(databaseName)
    request.onsuccess = () => resolve(true)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Database deletion was blocked'))
  })
  if (!removed) throw new Error('Could not reset the integration database')

  const saved = await mirrorStateToIndexedDB(state, indexedDB)
  if (!saved) throw new Error('Native IndexedDB write/read verification failed')

  const snapshot = await readIndexedDbSnapshot(indexedDB)
  if (!snapshot) throw new Error('Native IndexedDB snapshot could not be read')
  if (JSON.stringify(snapshot.state) !== JSON.stringify(state)) throw new Error('Snapshot differs from the original state')

  // A second independent read forces a fresh database connection, as on a later app startup.
  const secondRead = await readIndexedDbSnapshot(indexedDB)
  if (!secondRead || secondRead.state.months['2026-12'].salary !== 3200) {
    throw new Error('Snapshot did not survive a fresh database connection')
  }

  const cleared = await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(databaseName)
    request.onsuccess = () => resolve(true)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Database cleanup was blocked'))
  })
  if (!cleared || await readIndexedDbSnapshot(indexedDB) !== null) {
    throw new Error('Deleted database unexpectedly returned a recovery snapshot')
  }
}

run().then(() => {
  output.dataset.status = 'passed'
  output.textContent = 'PASS: native IndexedDB upgrade, write, verification, fresh-connection read, and deletion recovery'
}).catch((error) => {
  output.dataset.status = 'failed'
  output.textContent = `FAIL: ${error?.stack || error}`
})
