import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const typesSource = await readFile(new URL('../src/lib/types.ts', import.meta.url), 'utf8')
const migrationsSource = await readFile(new URL('../src/lib/migrations.ts', import.meta.url), 'utf8')
const compile = (source) => ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const typesUrl = `data:text/javascript;base64,${Buffer.from(compile(typesSource)).toString('base64')}`
const moneyUrl = new URL('../src/lib/money.js', import.meta.url).href
const migrationsJavascript = compile(migrationsSource).replace("from './money.js'", `from '${moneyUrl}'`).replace("from './types'", `from '${typesUrl}'`)
const migrationsUrl = `data:text/javascript;base64,${Buffer.from(migrationsJavascript).toString('base64')}`
const { migrate } = await import(migrationsUrl)

test('migrates v1 free-text categories and legacy salary semantics', () => {
  const state = migrate({ version: 1, recurring: [{ id: 'r1', name: 'Rent', amount: 900, category: 'Home costs' }], months: { '2024-01': { salary: 0, oneOffs: [{ id: 'e1', name: 'Repair', amount: 50, category: 'Car' }] } } })
  assert.equal(state.version, 4)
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
  assert.equal(state.version, 4)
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
  assert.equal(state.version, 4)
  assert.equal(state.onboarded, false)
  assert.equal(state.currency, 'EUR')
})

test('upgrades v3 data with empty accounts and ledger without changing legacy budgets', () => {
  const state = migrate({
    version: 3,
    currency: 'EUR',
    defaultSalary: 2400,
    recurring: [{ id: 'rent', name: 'Rent', amount: 800, kind: 'bill', categoryId: 'housing', startMonth: '2026-01', intervalMonths: 1, active: true }],
    months: { '2026-02': { salary: 2300, extraIncome: 50, overrides: {}, oneOffs: [] } },
    pots: [],
  })
  assert.equal(state.version, 4)
  assert.deepEqual(state.accounts, [])
  assert.deepEqual(state.ledger, [])
  assert.equal(state.defaultSalary, 2400)
  assert.equal(state.months['2026-02'].salary, 2300)
  assert.equal(state.recurring[0].amount, 800)
})

test('preserves v4 accounts and ledger records during migration', () => {
  const account = { id: 'bank-1', name: 'Main bank', type: 'bank', openingBalance: 1200, createdAt: '2026-01-01T00:00:00.000Z' }
  const transaction = { id: 'tx-1', accountId: 'bank-1', date: '2026-02-01', amount: 100, type: 'income', description: 'Salary', createdAt: '2026-02-01T08:00:00.000Z' }
  const state = migrate({ version: 4, accounts: [account], ledger: [transaction] })
  assert.deepEqual(state.accounts, [account])
  assert.deepEqual(state.ledger, [transaction])
  assert.equal(state.version, 4)
})


test('migration does not mutate its input when inferring legacy categories', () => {
  const legacy = {
    version: 3,
    categories: [{ id: 'existing', name: 'Existing', icon: '✨', color: '#123456' }],
    recurring: [{ id: 'r1', name: 'Rent', amount: 800, category: 'Housing' }],
    months: {},
  }
  const before = structuredClone(legacy)
  const state = migrate(legacy)
  assert.deepEqual(legacy, before)
  assert.ok(state.categories.some((category) => category.name === 'Housing'))
  assert.equal(state.recurring[0].categoryId, 'housing')
})

test('migrating an already migrated v4 state is idempotent', () => {
  const original = {
    version: 3,
    currency: 'KWD',
    categories: [{ id: 'food', name: 'Food', icon: '🍎', color: '#16a34a', essential: true }],
    recurring: [{ id: 'loan', name: 'Loan', amount: 250, categoryId: 'food', intervalMonths: 1, loanPrincipal: 5000, loanFee: 75 }],
    months: { '2026-03': { salary: 3200, extraIncome: 25, overrides: {}, oneOffs: [] } },
    pots: [],
  }
  const once = migrate(original)
  const twice = migrate(once)
  assert.deepEqual(twice, once)
})

test('repairs unreadable stored amounts instead of passing them to the calculations', () => {
  const state = migrate({
    version: 3, defaultSalary: 1e20,
    recurring: [{ id: 'r', name: 'Rent', amount: null, categoryId: 'housing' }],
    months: { '2026-11': { salary: 1000, overrides: { r: { amount: null, skipped: false } }, oneOffs: [{ id: 'e', name: 'Shop', amount: '12', categoryId: 'other' }] } },
    pots: [{ id: 'p', name: 'Pot' }],
  })
  assert.equal(state.defaultSalary, 0)
  assert.equal(state.recurring[0].amount, 0)
  assert.equal(state.recurring[0].startMonth, '2026-11')
  assert.equal(state.months['2026-11'].overrides.r.amount, undefined)
  assert.deepEqual([state.months['2026-11'].oneOffs[0].amount, state.months['2026-11'].oneOffs[0].date], [0, '2026-11-01'])
  assert.deepEqual(state.pots[0].contributions, [])
})
