import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/storageCapabilities.ts', import.meta.url), 'utf8')
const javascript = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const moduleUrl = `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`
const { saveLocalState, requestPersistentStorage } = await import(moduleUrl)

test('saves a JSON snapshot through the supplied storage adapter', () => {
  let written
  const saved = saveLocalState(() => ({ setItem: (key, value) => { written = { key, value } } }), 'reserve', { version: 4 })
  assert.equal(saved, true)
  assert.deepEqual(written, { key: 'reserve', value: '{"version":4}' })
})

test('reports quota and storage access failures without throwing', () => {
  const quota = saveLocalState(() => ({ setItem: () => { throw new DOMException('Storage full', 'QuotaExceededError') } }), 'reserve', {})
  const denied = saveLocalState(() => { throw new Error('Storage access denied') }, 'reserve', {})
  assert.equal(quota, false)
  assert.equal(denied, false)
})

test('reports serialization failures without writing a partial snapshot', () => {
  let writes = 0
  const result = saveLocalState(() => ({ setItem: () => { writes += 1 } }), 'reserve', { amount: 1n })
  assert.equal(result, false)
  assert.equal(writes, 0)
})

test('returns true when the browser grants persistent storage', async () => {
  assert.equal(await requestPersistentStorage({ persist: async () => true }), true)
})

test('returns false when persistence is denied, unavailable, or throws', async () => {
  assert.equal(await requestPersistentStorage({ persist: async () => false }), false)
  assert.equal(await requestPersistentStorage(undefined), false)
  assert.equal(await requestPersistentStorage({ persist: async () => { throw new Error('Not allowed') } }), false)
})
