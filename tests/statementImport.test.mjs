import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const root = new URL('../src/lib/', import.meta.url)
const read = (name) => readFile(new URL(name, root), 'utf8')
const compile = (source) => ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const dataUrl = (source) => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
const moneyUrl = new URL('money.js', root).href
let ledgerSource = compile(await read('ledger.ts')).replace("from './money.js'", `from '${moneyUrl}'`)
const ledgerUrl = dataUrl(ledgerSource)
let importSource = compile(await read('statementImport.ts'))
  .replace("from './ledger.js'", `from '${ledgerUrl}'`)
  .replace("from './money.js'", `from '${moneyUrl}'`)
const { parseStatementCsv } = await import(dataUrl(importSource))

const options = { currency: 'EUR', createdAt: '2026-03-01T10:00:00.000Z', idFactory: (i) => `import-${i}` }

test('parses French semicolon CSV, BOM, day-first dates and localized amounts', () => {
  const csv = '\uFEFFDate;Libellé;Montant\n01/02/2026;"Courses; marché";-45,50\n02/02/2026;Salaire;1.234,56'
  const result = parseStatementCsv(csv, 'bank', [], options)
  assert.equal(result.totalRows, 2)
  assert.equal(result.invalid.length, 0)
  assert.deepEqual(result.transactions.map((entry) => [entry.date, entry.description, entry.amount, entry.type]), [
    ['2026-02-01', 'Courses; marché', -45.5, 'expense'],
    ['2026-02-02', 'Salaire', 1234.56, 'income'],
  ])
})

test('parses separate debit and credit columns', () => {
  const csv = 'Date,Description,Debit,Credit\n2026-02-03,Groceries,28.90,\n2026-02-04,Refund,,12.50'
  const result = parseStatementCsv(csv, 'bank', [], options)
  assert.deepEqual(result.transactions.map((entry) => entry.amount), [-28.9, 12.5])
})

test('detects existing and repeated incoming rows before import', () => {
  const existing = [{ id: 'existing', accountId: 'bank', date: '2026-02-01', amount: -10, type: 'expense', description: 'Coffee shop', createdAt: options.createdAt }]
  const csv = 'date,description,amount\n2026-02-01," COFFEE   SHOP ",-10\n2026-02-02,Lunch,-8\n2026-02-02,Lunch,-8'
  const result = parseStatementCsv(csv, 'bank', existing, options)
  assert.equal(result.duplicates.length, 2)
  assert.deepEqual(result.transactions.map((entry) => entry.description), ['Lunch'])
})

test('reports invalid rows while retaining valid statement movements', () => {
  const csv = 'date,description,amount\n2026-02-30,Impossible,-2\n2026-02-02,,-3\n2026-02-03,Zero,0\n2026-02-04,Valid,-4'
  const result = parseStatementCsv(csv, 'bank', [], options)
  assert.equal(result.transactions.length, 1)
  assert.deepEqual(result.invalid.map((issue) => issue.reason), ['Invalid date', 'Missing description', 'Invalid or zero amount'])
  assert.deepEqual(result.invalid.map((issue) => issue.row), [2, 3, 4])
})

test('rejects unsupported CSV layouts and oversized files', () => {
  assert.throws(() => parseStatementCsv('name,value\nfoo,1', 'bank', [], options), /needs date, description and amount/)
  assert.throws(() => parseStatementCsv('x'.repeat(5 * 1024 * 1024 + 1), 'bank', [], options), /5 MB/)
})
