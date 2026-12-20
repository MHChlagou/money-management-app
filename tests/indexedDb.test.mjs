import test from 'node:test'
import assert from 'node:assert/strict'
import { createIndexedDbEnvelope, isIndexedDbEnvelope } from '../src/lib/indexedDb.js'

const state = { version: 4, currency: 'EUR', months: {}, accounts: [], ledger: [] }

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
  assert.equal(isIndexedDbEnvelope({ format: 'other', version: 1, savedAt: 'now', state }), false)
})
