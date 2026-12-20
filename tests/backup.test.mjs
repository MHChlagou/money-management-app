import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

// Compile the type-only TypeScript backup module in memory so tests exercise the real implementation.
const source = await readFile(new URL('../src/lib/backup.ts', import.meta.url), 'utf8')
const javascript = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const encoded = Buffer.from(javascript).toString('base64')
const { createBackup, parseBackup, parseBackupText, BACKUP_VERSION } = await import(`data:text/javascript;base64,${encoded}`)

const validState = {
  version: 3,
  recurring: [],
  months: { '2026-12': { extraIncome: 0, overrides: {}, oneOffs: [] } },
  categories: [],
  pots: [],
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
