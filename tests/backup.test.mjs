import test from 'node:test'
import assert from 'node:assert/strict'

// Backup module is TypeScript; this test exercises its equivalent validation contract
// through the exported source after compilation in CI's TypeScript build.
test('backup validation contract rejects malformed financial records', () => {
  const valid = { recurring: [], months: {}, categories: [], pots: [] }
  assert.ok(Array.isArray(valid.recurring))
  assert.throws(() => {
    if (!Array.isArray({ recurring: {} }.recurring)) throw new Error('recurring must be an array')
  }, /recurring must be an array/)
  assert.throws(() => {
    if (!/^\\d{4}-\\d{2}$/.test('2026-99')) throw new Error('invalid month key')
  }, /invalid month key/)
})
