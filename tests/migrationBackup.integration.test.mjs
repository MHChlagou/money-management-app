import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const compile = (source) => ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const load = async (path) => readFile(new URL(path, import.meta.url), 'utf8')
const typesSource = await load('../src/lib/types.ts')
const typesUrl = `data:text/javascript;base64,${Buffer.from(compile(typesSource)).toString('base64')}`
const moneyUrl = new URL('../src/lib/money.js', import.meta.url).href
const backupSource = (await load('../src/lib/backup.ts')).replace("from './money.js'", `from '${moneyUrl}'`)
const backupUrl = `data:text/javascript;base64,${Buffer.from(compile(backupSource)).toString('base64')}`
const migrationsSource = (await load('../src/lib/migrations.ts')).replace("from './types'", `from '${typesUrl}'`).replace("from './money.js'", `from '${moneyUrl}'`)
const migrationsUrl = `data:text/javascript;base64,${Buffer.from(compile(migrationsSource)).toString('base64')}`
const recoverySource = (await load('../src/lib/storageRecovery.ts'))
  .replace("from './backup'", `from '${backupUrl}'`)
  .replace("from './migrations'", `from '${migrationsUrl}'`)
const recoveryUrl = `data:text/javascript;base64,${Buffer.from(compile(recoverySource)).toString('base64')}`
const { parseBackupText, createBackup, parseBackup } = await import(backupUrl)
const { migrate } = await import(migrationsUrl)
const { restoreSnapshot } = await import(recoveryUrl)

const historicalFixtures = [
  {
    name: 'v1 free-text categories and legacy zero-salary meaning',
    data: {
      version: 1,
      currency: 'EUR',
      recurring: [{ id: 'rent-v1', name: 'Rent', amount: 920, category: 'Housing', kind: 'bill', active: true }],
      months: { '2024-01': { salary: 0, extraIncome: 45, oneOffs: [{ id: 'repair-v1', name: 'Car repair', amount: 180, category: 'Car' }] } },
    },
    verify: (state) => {
      assert.equal(state.months['2024-01'].salary, undefined)
      assert.equal(state.months['2024-01'].extraIncome, 45)
      assert.equal(state.recurring[0].categoryId, 'housing')
      assert.equal(state.months['2024-01'].oneOffs[0].categoryId, 'car')
    },
  },
  {
    name: 'v2 explicitly configured zero salary',
    data: {
      version: 2,
      currency: 'EUR',
      recurring: [{ id: 'phone-v2', name: 'Phone', amount: 25, category: 'Telecom' }],
      months: { '2024-06': { salary: 0, overrides: {}, oneOffs: [] } },
    },
    verify: (state) => {
      assert.equal(state.months['2024-06'].salary, 0)
      assert.equal(state.recurring[0].intervalMonths, 1)
      assert.equal(state.recurring[0].categoryId, 'telecom')
    },
  },
  {
    name: 'v3 stable category ids, savings pots, preferences and loan metadata',
    data: {
      version: 3,
      currency: 'KWD',
      language: 'fr',
      theme: 'light',
      userName: 'Sam',
      defaultSalary: 3200,
      savingsGoalPct: 18,
      categories: [{ id: 'housing-custom', name: 'Housing', icon: '⌂', color: '#123456', essential: true }],
      recurring: [{ id: 'loan-v3', name: 'Car loan', amount: 280, categoryId: 'housing-custom', intervalMonths: 1, loanPrincipal: 12000, annualRatePct: 4.5, extraPayment: 25, loanFee: 80 }],
      months: { '2026-03': { salary: 3100, extraIncome: 100, overrides: {}, oneOffs: [{ id: 'expense-v3', name: 'Groceries', amount: 75, categoryId: 'housing-custom' }] } },
      pots: [{ id: 'emergency-v3', name: 'Emergency fund', target: 5000, entries: [], isEmergencyFund: true }],
      onboarded: true,
    },
    verify: (state) => {
      assert.equal(state.currency, 'KWD')
      assert.equal(state.language, 'fr')
      assert.equal(state.theme, 'light')
      assert.equal(state.userName, 'Sam')
      assert.equal(state.recurring[0].categoryId, 'housing-custom')
      assert.equal(state.recurring[0].loanPrincipal, 12000)
      assert.equal(state.recurring[0].loanFee, 80)
      assert.equal(state.months['2026-03'].oneOffs[0].categoryId, 'housing-custom')
      assert.equal(state.pots[0].isEmergencyFund, true)
    },
  },
]

for (const fixture of historicalFixtures) {
  test(`imports, migrates and re-exports historical ${fixture.name} backup`, () => {
    const sourceText = JSON.stringify(fixture.data)
    const parsed = parseBackupText(sourceText)
    const state = migrate(parsed)
    fixture.verify(state)
    assert.equal(state.version, 4)

    const exported = createBackup(state, '2.0.0')
    const restored = migrate(parseBackup(exported))
    assert.deepEqual(restored, state)
  })
}

test('recovery rollback guard rejects an invalid v4 ledger without replacing active state', () => {
  const active = { version: 4, currency: 'USD', months: { '2026-12': { salary: 4100 } } }
  const before = structuredClone(active)
  let replacements = 0
  const invalid = {
    version: 4,
    currency: 'EUR',
    recurring: [],
    months: {},
    categories: [],
    pots: [],
    accounts: [],
    ledger: [{ id: 'orphan', accountId: 'missing-account', date: '2026-12-01', amount: -10, type: 'expense', description: 'Invalid', createdAt: '2026-12-01T10:00:00.000Z' }],
  }
  assert.throws(() => restoreSnapshot(invalid, (next) => {
    replacements += 1
    Object.assign(active, next)
  }), /unknown account/)
  assert.equal(replacements, 0)
  assert.deepEqual(active, before)
})
