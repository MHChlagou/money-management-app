import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const compile = (source) => ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const load = async (path) => readFile(new URL(path, import.meta.url), 'utf8')
const typesSource = await load('../src/lib/types.ts')
const typesUrl = `data:text/javascript;base64,${Buffer.from(compile(typesSource)).toString('base64')}`
const backupSource = await load('../src/lib/backup.ts')
const backupUrl = `data:text/javascript;base64,${Buffer.from(compile(backupSource)).toString('base64')}`
const migrationsSource = (await load('../src/lib/migrations.ts')).replace("from './types'", `from '${typesUrl}'`)
const migrationsUrl = `data:text/javascript;base64,${Buffer.from(compile(migrationsSource)).toString('base64')}`
const recoverySource = (await load('../src/lib/storageRecovery.ts'))
  .replace("from './backup'", `from '${backupUrl}'`)
  .replace("from './migrations'", `from '${migrationsUrl}'`)
const recoveryUrl = `data:text/javascript;base64,${Buffer.from(compile(recoverySource)).toString('base64')}`
const { prepareRecoveryState } = await import(recoveryUrl)

const validState = {
  version: 4,
  currency: 'EUR',
  recurring: [],
  months: { '2026-12': { salary: 2500, extraIncome: 0, overrides: {}, oneOffs: [] } },
  categories: [],
  pots: [],
  accounts: [],
  ledger: [],
  onboarded: false,
}

test('prepares a validated snapshot for recovery without mutating its source', () => {
  const before = structuredClone(validState)
  const recovered = prepareRecoveryState(validState)
  assert.deepEqual(validState, before)
  assert.equal(recovered.version, 4)
  assert.equal(recovered.onboarded, true)
  assert.equal(recovered.months['2026-12'].salary, 2500)
})

test('rejects malformed recovery snapshots before they can replace active state', () => {
  assert.throws(() => prepareRecoveryState({ ...validState, months: [] }), /months must be an object/)
  assert.throws(() => prepareRecoveryState({ ...validState, recurring: {} }), /recurring must be an array/)
  assert.throws(() => prepareRecoveryState({ ...validState, ledger: [{ id: 'bad' }] }), /unknown account/)
})
