import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const typesSource = await readFile(new URL('../src/lib/types.ts', import.meta.url), 'utf8')
const migrationsSource = await readFile(new URL('../src/lib/migrations.ts', import.meta.url), 'utf8')
const compile = (source) => ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const typesUrl = `data:text/javascript;base64,${Buffer.from(compile(typesSource)).toString('base64')}`
const migrationsJavascript = compile(migrationsSource).replace("from './types'", `from '${typesUrl}'`)
const migrationsUrl = `data:text/javascript;base64,${Buffer.from(migrationsJavascript).toString('base64')}`
const { migrate } = await import(migrationsUrl)

test('migrates v1 free-text categories and legacy salary semantics', () => {
  const state = migrate({ version: 1, recurring: [{ id: 'r1', name: 'Rent', amount: 900, category: 'Home costs' }], months: { '2024-01': { salary: 0, oneOffs: [{ id: 'e1', name: 'Repair', amount: 50, category: 'Car' }] } } })
  assert.equal(state.version, 3)
  assert.equal(state.recurring[0].categoryId, 'home-costs')
  assert.equal(state.recurring[0].intervalMonths, 1)
  assert.equal(state.months['2024-01'].salary, undefined)
  assert.equal(state.months['2024-01'].oneOffs[0].categoryId, 'car')
  assert.ok(state.categories.some((category) => category.name === 'Home costs'))
  assert.ok(state.categories.some((category) => category.name === 'Car'))
})

test('migrates v2 and preserves an explicitly configured zero salary', () => {
  const state = migrate({ version: 2, months: { '2024-02': { salary: 0 } } })
  assert.equal(state.months['2024-02'].salary, 0)
  assert.equal(state.version, 3)
})

test('normalizes incomplete legacy records and supplies defaults', () => {
  const state = migrate({ version: 3, recurring: [{ id: 'r2', name: 'Phone', amount: 20 }], months: { '2024-03': {} } })
  assert.equal(state.recurring[0].categoryId, 'other')
  assert.equal(state.recurring[0].intervalMonths, 1)
  assert.deepEqual(state.months['2024-03'].overrides, {})
  assert.deepEqual(state.months['2024-03'].oneOffs, [])
  assert.equal(state.months['2024-03'].extraIncome, 0)
  assert.equal(state.onboarded, true)
})

test('preserves current v3 category ids and settings', () => {
  const state = migrate({ version: 3, currency: 'USD', language: 'fr', theme: 'light', userName: 'Alex', categories: [{ id: 'custom', name: 'Custom', icon: '✨', color: '#123456' }], recurring: [{ id: 'r3', name: 'Cloud', amount: 12, categoryId: 'custom', intervalMonths: 3 }], months: {}, pots: [] })
  assert.equal(state.currency, 'USD')
  assert.equal(state.language, 'fr')
  assert.equal(state.theme, 'light')
  assert.equal(state.userName, 'Alex')
  assert.equal(state.recurring[0].categoryId, 'custom')
  assert.equal(state.recurring[0].intervalMonths, 3)
})

test('treats an unversioned object as legacy and defaults a fresh install to not onboarded', () => {
  const state = migrate({})
  assert.equal(state.version, 3)
  assert.equal(state.onboarded, false)
  assert.equal(state.currency, 'EUR')
})
