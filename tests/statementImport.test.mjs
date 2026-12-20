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
const { decodeStatement, parseStatementCsv } = await import(dataUrl(importSource))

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

test('skips rows already in the ledger but keeps identical purchases from one statement', () => {
  const existing = [{ id: 'existing', accountId: 'bank', date: '2026-02-01', amount: -10, type: 'expense', description: 'Coffee shop', createdAt: options.createdAt }]
  const csv = 'date,description,amount\n2026-02-01," COFFEE   SHOP ",-10\n2026-02-02,Lunch,-8\n2026-02-02,Lunch,-8'
  const result = parseStatementCsv(csv, 'bank', existing, options)
  assert.equal(result.duplicates.length, 1)
  assert.deepEqual(result.transactions.map((entry) => entry.description), ['Lunch', 'Lunch'])
  const again = parseStatementCsv(csv, 'bank', [...existing, ...result.transactions], options)
  assert.equal(again.transactions.length, 0)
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

test('reads thousands separators, typographic minus signs and trailing signs', () => {
  const amount = (raw, currency = 'EUR') => parseStatementCsv(`Date;Description;Montant\n05/12/2026;Row;${raw}`, 'bank', [], { ...options, currency }).transactions[0]?.amount
  assert.equal(amount('1,234,567'), 1234567)
  assert.equal(amount('1.234.567,89'), 1234567.89)
  assert.equal(amount('1 234,56'), 1234.56)
  assert.equal(amount('3,000'), 3000)
  assert.equal(amount('\u221245,00'), -45)
  assert.equal(amount('45,00-'), -45)
  assert.equal(amount('(45,00)'), -45)
  assert.equal(amount('12,500', 'TND'), 12.5)
  assert.equal(amount('1 234,500', 'TND'), 1234.5)
})

test('accepts a debit column that is already negative', () => {
  const result = parseStatementCsv('Date;Libelle;Debit;Credit\n05/12/2026;Shop;-45,00;\n06/12/2026;Refund;;10,00', 'bank', [], options)
  assert.deepEqual(result.transactions.map((entry) => entry.amount), [-45, 10])
})

test('decodes Windows-1252 statements with accented headers', () => {
  const bytes = Uint8Array.from(Buffer.from('Date;Libellé;Montant\n05/12/2026;Café;-2,50', 'latin1'))
  const result = parseStatementCsv(decodeStatement(bytes.buffer), 'bank', [], options)
  assert.deepEqual(result.transactions.map((entry) => [entry.description, entry.amount]), [['Café', -2.5]])
})
