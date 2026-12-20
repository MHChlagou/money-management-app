import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/storageBootstrap.ts', import.meta.url), 'utf8')
const javascript = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const moduleUrl = `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`
const { loadLocalState } = await import(moduleUrl)

const empty = () => ({ version: 4, currency: 'EUR', recurring: [], months: {}, categories: [], pots: [], accounts: [], ledger: [] })
const migrate = (value) => ({ ...empty(), ...value, version: 4 })
const storage = (value) => ({ getItem: () => value })

test('mirrors only a successfully loaded existing localStorage state', () => {
  const result = loadLocalState(() => storage(JSON.stringify({ version: 3, currency: 'USD' })), 'app', migrate, empty)
  assert.equal(result.source, 'stored')
  assert.equal(result.shouldMirror, true)
  assert.equal(result.state.currency, 'USD')
})

test('does not seed IndexedDB from a fresh empty installation', () => {
  const result = loadLocalState(() => storage(null), 'app', migrate, empty)
  assert.equal(result.source, 'empty')
  assert.equal(result.shouldMirror, false)
  assert.equal(result.state.version, 4)
})

test('does not overwrite a recovery snapshot when localStorage contains invalid JSON', () => {
  const result = loadLocalState(() => storage('{broken'), 'app', migrate, empty)
  assert.equal(result.source, 'invalid')
  assert.equal(result.shouldMirror, false)
})

test('does not overwrite a recovery snapshot when storage access or migration fails', () => {
  const inaccessible = loadLocalState(() => { throw new Error('storage blocked') }, 'app', migrate, empty)
  const migrationFailed = loadLocalState(() => storage('{}'), 'app', () => { throw new Error('invalid state') }, empty)
  assert.equal(inaccessible.source, 'invalid')
  assert.equal(inaccessible.shouldMirror, false)
  assert.equal(migrationFailed.source, 'invalid')
  assert.equal(migrationFailed.shouldMirror, false)
})


test('does not mirror migrated state when domain validation rejects its structure', () => {
  const valid = loadLocalState(
    () => storage(JSON.stringify({ version: 3, currency: 'USD' })),
    'app',
    migrate,
    empty,
    (state) => {
      if (!Array.isArray(state.recurring)) throw new Error('recurring must be an array')
      if (!state.months || Array.isArray(state.months)) throw new Error('months must be an object')
      return state
    },
  )
  const invalid = loadLocalState(
    () => storage(JSON.stringify({ version: 3, currency: 'USD' })),
    'app',
    migrate,
    empty,
    () => { throw new Error('domain validation failed') },
  )
  assert.equal(valid.source, 'stored')
  assert.equal(valid.shouldMirror, true)
  assert.equal(invalid.source, 'invalid')
  assert.equal(invalid.shouldMirror, false)
  assert.equal(invalid.state.version, 4)
})
