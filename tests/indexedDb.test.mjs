import test from 'node:test'
import assert from 'node:assert/strict'
import { createIndexedDbEnvelope, isIndexedDbEnvelope, mirrorStateToIndexedDB } from '../src/lib/indexedDb.js'

const state = { version: 4, currency: 'EUR', recurring: [], months: {}, categories: [], pots: [], accounts: [], ledger: [] }

test('creates a versioned IndexedDB envelope without mutating the app state', () => {
  const envelope = createIndexedDbEnvelope(state, '2026-12-20T12:00:00.000Z')
  assert.deepEqual(envelope, {
    format: 'monthly-money-indexeddb',
    version: 1,
    savedAt: '2026-12-20T12:00:00.000Z',
    state,
  })
  assert.equal(state.version, 4)
})

test('accepts only supported IndexedDB envelopes with v4 state', () => {
  assert.equal(isIndexedDbEnvelope(createIndexedDbEnvelope(state)), true)
  assert.equal(isIndexedDbEnvelope(null), false)
  assert.equal(isIndexedDbEnvelope({ ...createIndexedDbEnvelope(state), version: 2 }), false)
  assert.equal(isIndexedDbEnvelope({ ...createIndexedDbEnvelope(state), state: { version: 3 } }), false)
  assert.equal(isIndexedDbEnvelope({ ...createIndexedDbEnvelope(state), state: { ...state, recurring: {} } }), false)
  assert.equal(isIndexedDbEnvelope({ ...createIndexedDbEnvelope(state), state: { ...state, months: [] } }), false)
  assert.equal(isIndexedDbEnvelope({ ...createIndexedDbEnvelope(state), state: { ...state, ledger: {} } }), false)
  assert.equal(isIndexedDbEnvelope({ ...createIndexedDbEnvelope(state), savedAt: 'not-a-date' }), false)
  assert.equal(isIndexedDbEnvelope({ format: 'other', version: 1, savedAt: 'now', state }), false)
})

class FakeRequest {
  result
  error
  onsuccess = null
  onerror = null

  succeed(value) {
    this.result = value
    queueMicrotask(() => this.onsuccess?.())
  }
}

class FakeTransaction {
  error
  oncomplete = null
  onabort = null
  onerror = null

  constructor(records, failWrite = false) {
    this.records = records
    this.failWrite = failWrite
  }

  objectStore() {
    return {
      put: (value, key) => {
        const request = new FakeRequest()
        queueMicrotask(() => {
          if (this.failWrite) {
            this.error = this.failWrite instanceof Error ? this.failWrite : new Error('simulated interrupted write')
            this.onabort?.()
            return
          }
          this.records.set(key, structuredClone(value))
          request.result = key
          request.onsuccess?.()
          // Deliberately dispatch completion before promise continuations run.
          this.oncomplete?.()
        })
        return request
      },
      get: (key) => {
        const request = new FakeRequest()
        queueMicrotask(() => {
          request.result = structuredClone(this.records.get(key))
          request.onsuccess?.()
          this.oncomplete?.()
        })
        return request
      },
    }
  }
}

const fakeIndexedDb = ({ failWrite = false, blocked = false } = {}) => {
  const records = new Map()
  const db = {
    closed: false,
    objectStoreNames: { contains: () => true },
    transaction: () => new FakeTransaction(records, failWrite),
    close() { this.closed = true },
  }
  return {
    open() {
      const request = new FakeRequest()
      request.result = db
      queueMicrotask(() => {
        if (blocked) {
          request.onblocked?.()
          queueMicrotask(() => request.onsuccess?.())
        } else request.onsuccess?.()
      })
      return request
    },
    records,
    db,
  }
}

test('mirrors and verifies a snapshot even when transaction completion precedes await continuation', async () => {
  const factory = fakeIndexedDb()
  assert.equal(await mirrorStateToIndexedDB(state, factory), true)
  const stored = factory.records.get('app-state')
  assert.equal(isIndexedDbEnvelope(stored), true)
  assert.deepEqual(stored.state, state)
})

test('does not attempt IndexedDB persistence for unsupported state or missing factory', async () => {
  assert.equal(await mirrorStateToIndexedDB(state, null), false)
  assert.equal(await mirrorStateToIndexedDB({ ...state, version: 3 }, fakeIndexedDb()), false)
})

test('reads an existing valid snapshot for explicit recovery', async () => {
  const { readIndexedDbSnapshot } = await import('../src/lib/indexedDb.js')
  const factory = fakeIndexedDb()
  assert.equal(await mirrorStateToIndexedDB(state, factory), true)
  const snapshot = await readIndexedDbSnapshot(factory)
  assert.equal(snapshot?.format, 'monthly-money-indexeddb')
  assert.deepEqual(snapshot?.state, state)
})

test('returns no recovery snapshot when IndexedDB is unavailable or the stored value is invalid', async () => {
  const { readIndexedDbSnapshot } = await import('../src/lib/indexedDb.js')
  assert.equal(await readIndexedDbSnapshot(null), null)
  const factory = fakeIndexedDb()
  factory.records.set('app-state', { format: 'wrong', version: 1, savedAt: 'now', state })
  assert.equal(await readIndexedDbSnapshot(factory), null)
})

test('does not report success when the IndexedDB write transaction is interrupted', async () => {
  const factory = fakeIndexedDb({ failWrite: true })
  assert.equal(await mirrorStateToIndexedDB(state, factory), false)
  assert.equal(factory.records.has('app-state'), false)
})


test('closes a late IndexedDB connection after a blocked upgrade request', async () => {
  const factory = fakeIndexedDb({ blocked: true })
  assert.equal(await mirrorStateToIndexedDB(state, factory), false)
  assert.equal(factory.db.closed, true)
})

test('registers a version-change handler to release the database for future upgrades', async () => {
  const factory = fakeIndexedDb()
  assert.equal(await mirrorStateToIndexedDB(state, factory), true)
  assert.equal(typeof factory.db.onversionchange, 'function')
})

test('treats IndexedDB quota exhaustion as a recoverable mirror failure', async () => {
  const quotaError = new DOMException('Storage quota exceeded', 'QuotaExceededError')
  const factory = fakeIndexedDb({ failWrite: quotaError })
  assert.equal(await mirrorStateToIndexedDB(state, factory), false)
  assert.equal(factory.records.has('app-state'), false)
  assert.equal(factory.db.closed, true)
})
