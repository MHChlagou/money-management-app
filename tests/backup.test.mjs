import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

// Compile the type-only TypeScript backup module in memory so tests exercise the real implementation.
const source = await readFile(new URL('../src/lib/backup.ts', import.meta.url), 'utf8')
const moneyUrl = new URL('../src/lib/money.js', import.meta.url).href
const javascript = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
  .replace("from './money.js'", `from '${moneyUrl}'`)
const encoded = Buffer.from(javascript).toString('base64')
const { createBackup, parseBackup, parseBackupText, BACKUP_VERSION } = await import(`data:text/javascript;base64,${encoded}`)

const validState = {
  version: 4,
  recurring: [],
  months: { '2026-12': { extraIncome: 0, overrides: {}, oneOffs: [] } },
  categories: [],
  pots: [],
  accounts: [],
  ledger: [],
}

test('creates and parses a versioned backup envelope', () => {
  const backup = createBackup(validState, '2.0.0')
  assert.equal(backup.backupVersion, BACKUP_VERSION)
  assert.deepEqual(parseBackup(backup), validState)
})

test('continues to accept legacy raw AppState backups', () => {
  assert.deepEqual(parseBackup(validState), validState)
  assert.deepEqual(parseBackupText(JSON.stringify(validState)), validState)
})

test('rejects unsupported backup versions and malformed financial collections', () => {
  assert.throws(() => parseBackup({ format: 'reserve-backup', backupVersion: 999, data: validState }), /Unsupported backup version/)
  assert.throws(() => parseBackup({ ...validState, recurring: {} }), /recurring must be an array/)
  assert.throws(() => parseBackup({ ...validState, months: [] }), /months must be an object/)
  assert.throws(() => parseBackup({ ...validState, months: { '2026-99': { oneOffs: [] } } }), /invalid month key/)
})

test('rejects unsafe object keys and oversized imports', () => {
  const unsafe = JSON.parse('{"recurring":[],"months":{},"__proto__":{"polluted":true}}')
  assert.throws(() => parseBackup(unsafe), /unsafe property/)
  assert.throws(() => parseBackupText(' '.repeat(10 * 1024 * 1024 + 1)), /10 MB/)
})

test('reports invalid JSON clearly', () => {
  assert.throws(() => parseBackupText('{invalid'), /not valid JSON/)
})

test('validates account references and balanced transfer pairs in v4 backups', () => {
  const accountA = { id: 'bank', name: 'Bank', type: 'bank', openingBalance: 500, createdAt: '2026-01-01T00:00:00.000Z' }
  const accountB = { id: 'cash', name: 'Cash', type: 'cash', openingBalance: 20, createdAt: '2026-01-01T00:00:00.000Z' }
  const common = { date: '2026-02-01', type: 'transfer', description: 'Move money', transferId: 'move-1', createdAt: '2026-02-01T10:00:00.000Z' }
  const state = {
    ...validState, accounts: [accountA, accountB],
    ledger: [
      { ...common, id: 'out', accountId: 'bank', amount: -50 },
      { ...common, id: 'in', accountId: 'cash', amount: 50 },
    ],
  }
  assert.deepEqual(parseBackup(state), state)
  assert.throws(() => parseBackup({ ...state, ledger: [{ ...state.ledger[0], accountId: 'missing' }] }), /unknown account/)
  assert.throws(() => parseBackup({ ...state, ledger: [state.ledger[0]] }), /balanced pair/)
  assert.throws(() => parseBackup({ ...state, ledger: [state.ledger[0], { ...state.ledger[1], amount: 49 }] }), /balanced pair/)
})

test('rejects malformed account and ledger records in backups', () => {
  const account = { id: 'bank', name: 'Bank', type: 'bank', openingBalance: 10, createdAt: '2026-01-01T00:00:00.000Z' }
  assert.throws(() => parseBackup({ ...validState, accounts: {} }), /accounts must be an array/)
  assert.throws(() => parseBackup({ ...validState, accounts: [{ ...account, type: 'unknown' }] }), /invalid account type/)
  assert.throws(() => parseBackup({ ...validState, accounts: [account, account] }), /account ids must be unique/)
  assert.throws(() => parseBackup({ ...validState, accounts: [account], ledger: [{ id: 'bad', accountId: 'bank', date: '2026-02-30', amount: -1, type: 'expense', description: 'bad', createdAt: 'now' }] }), /invalid transaction date/)
})

test('rejects unreadable amounts and names the record', () => {
  const item = { id: 'r', name: 'Rent', categoryId: 'home' }
  for (const amount of [null, '900', undefined, 1e20]) {
    assert.throws(() => parseBackup({ ...validState, recurring: [{ ...item, amount }] }), /recurring\[0\]\.amount/)
  }
  const month = (record) => ({ ...validState, months: { '2026-12': record } })
  assert.throws(() => parseBackup(month({ oneOffs: [{ ...item, amount: null }] })), /oneOffs\[0\]\.amount/)
  assert.throws(() => parseBackup(month({ overrides: { r: { amount: null } } })), /overrides\.r\.amount/)
  assert.throws(() => parseBackup({ ...validState, pots: [{ id: 'p', contributions: [{ id: 'c', date: '2026-12-01', amount: null }] }] }), /contributions\[0\]\.amount/)
})
