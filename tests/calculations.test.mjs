import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const root = new URL('../src/lib/', import.meta.url)
const read = (name) => readFile(new URL(name, root), 'utf8')
const compile = (source) => ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const dataUrl = (source) => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`

const typesUrl = dataUrl(compile(await read('types.ts')))
const i18nUrl = dataUrl('export const categoryName = (_id, name) => name; export const t = (key) => key; export const getLocale = () => "en-GB";')
const monthsSource = compile(await read('months.ts')).replace("from './i18n'", `from '${i18nUrl}'`)
const monthsUrl = dataUrl(monthsSource)
const moneyUrl = new URL('money.js', root).href
const formatUrl = dataUrl('export const parseAmount = (value) => Number(value) || 0;')
let calcSource = compile(await read('calc.ts'))
calcSource = calcSource
  .replace("from './types'", `from '${typesUrl}'`)
  .replace("from './months'", `from '${monthsUrl}'`)
  .replace("from './i18n'", `from '${i18nUrl}'`)
  .replace("from './format'", `from '${formatUrl}'`)
  .replace("from './money.js'", `from '${moneyUrl}'`)
const { resolveLines, appliesToMonth, entriesByDay, upcomingPayments, monthSetAside, potBalance, creditProgress, nextCharge, summarize, byCategory, dailyBalance, allTransactions, budgetAllowance, budgetStatus, emergencyFundCoverage, annualBudgetStatus, monthlyEquivalent, forecast, spendingPace } = await import(dataUrl(calcSource))

const baseState = (overrides = {}) => ({
  version: 3, currency: 'EUR', savingsGoalPct: 20, defaultSalary: 3000, theme: 'dark', language: 'en',
  onboarded: true, categories: [{ id: 'home', name: 'Home', icon: '🏠', color: '#000000' }],
  recurring: [], months: {}, pots: [], accounts: [], ledger: [], ...overrides,
})
const recurring = (overrides = {}) => ({
  id: 'r1', name: 'Rent', amount: 900, kind: 'bill', categoryId: 'home',
  startMonth: '2026-01', intervalMonths: 1, active: true, ...overrides,
})

test('recurring schedules stay anchored to their first charge month', () => {
  const item = recurring({ intervalMonths: 3 })
  assert.equal(appliesToMonth(item, '2026-01'), true)
  assert.equal(appliesToMonth(item, '2026-02'), false)
  assert.equal(appliesToMonth(item, '2026-04'), true)
  assert.equal(appliesToMonth(item, '2026-07'), true)
  assert.equal(appliesToMonth({ ...item, endMonth: '2026-06' }, '2026-07'), false)
})

test('inactive, pre-start, ended and skipped recurring items are excluded', () => {
  const items = [
    recurring(),
    recurring({ id: 'paused', active: false }),
    recurring({ id: 'future', startMonth: '2026-03' }),
    recurring({ id: 'ended', endMonth: '2026-01' }),
    recurring({ id: 'skip', amount: 25 }),
  ]
  const state = baseState({ recurring: items, months: { '2026-02': { extraIncome: 0, overrides: { skip: { skipped: true } }, oneOffs: [] } } })
  assert.deepEqual(resolveLines(state, '2026-02').map((line) => [line.id, line.skipped]), [['r1', false], ['skip', true]])
})

test('calendar clamps a recurring payment day to the last day of February', () => {
  const state = baseState({ recurring: [recurring({ dayOfMonth: 31 })] })
  const entries = entriesByDay(state, '2026-02')
  assert.equal(entries.has(28), true)
  assert.equal(entries.get(28)[0].name, 'Rent')
})

test('upcoming payments cross month boundaries and include the end date', () => {
  const state = baseState({ recurring: [
    recurring({ id: 'last-day', dayOfMonth: 31 }),
    recurring({ id: 'first-day', dayOfMonth: 2 }),
  ] })
  const result = upcomingPayments(state, 4, new Date(2026, 0, 30, 12))
  assert.deepEqual(result.map((entry) => [entry.monthKey, entry.day, entry.id]), [
    ['2026-01', 31, 'last-day'],
    ['2026-02', 2, 'first-day'],
  ])
})

test('upcoming payments do not include dates beyond the requested window', () => {
  const state = baseState({ recurring: [recurring({ dayOfMonth: 9 })] })
  assert.deepEqual(upcomingPayments(state, 7, new Date(2026, 0, 1, 12)), [])
})

test('upcoming payments support windows spanning several months', () => {
  const state = baseState({ recurring: [
    recurring({ id: 'jan', dayOfMonth: 31, endMonth: '2026-01' }),
    recurring({ id: 'feb', startMonth: '2026-02', endMonth: '2026-02', dayOfMonth: 15 }),
    recurring({ id: 'mar', startMonth: '2026-03', endMonth: '2026-03', dayOfMonth: 10 }),
  ] })
  const result = upcomingPayments(state, 45, new Date(2026, 0, 30, 12))
  assert.deepEqual(result.map((entry) => [entry.monthKey, entry.day, entry.id]), [
    ['2026-01', 31, 'jan'],
    ['2026-02', 15, 'feb'],
    ['2026-03', 10, 'mar'],
  ])
})

test('upcoming payment windows normalize negative and fractional day counts', () => {
  const state = baseState({ recurring: [recurring({ dayOfMonth: 2 })] })
  assert.deepEqual(upcomingPayments(state, -5, new Date(2026, 0, 1, 12)), [])
  assert.deepEqual(upcomingPayments(state, 0.9, new Date(2026, 0, 1, 12)), [])
})

test('savings contributions calculate net monthly movement and balance', () => {
  const pot = { id: 'p1', name: 'Emergency', icon: '💰', color: '#000000', contributions: [
    { id: 'c1', date: '2026-02-02', amount: 250 },
    { id: 'c2', date: '2026-02-20', amount: -40 },
    { id: 'c3', date: '2026-01-20', amount: 100 },
  ] }
  const state = baseState({ pots: [pot] })
  assert.equal(monthSetAside(state, '2026-02'), 210)
  assert.equal(potBalance(pot), 310)
})

test('category and daily savings totals round each grouped addition in currency precision', () => {
  const state = baseState({
    recurring: [recurring({ amount: 0.1 })],
    months: { '2026-02': { salary: 10, extraIncome: 0, overrides: {}, oneOffs: [
      { id: 'e1', name: 'Small item', amount: 0.2, categoryId: 'home', date: '2026-02-05' },
    ] } },
    pots: [{ id: 'p1', name: 'Tiny savings', icon: '💰', color: '#000000', contributions: [
      { id: 'c1', date: '2026-02-05', amount: 0.1 },
      { id: 'c2', date: '2026-02-05', amount: 0.2 },
    ] }],
  })
  assert.equal(byCategory(state, '2026-02')[0].amount, 0.3)
  const day = dailyBalance(state, '2026-02').find((point) => point.day === 5)
  assert.equal(day.out, 0.5)
  assert.equal(day.balance, 9.4)
})

test('credit progress counts only scheduled instalment months through the current month', () => {
  const item = recurring({ amount: 200, intervalMonths: 3, startMonth: '2026-01', endMonth: '2026-10' })
  assert.deepEqual(creditProgress(item, '2026-05'), { total: 4, done: 2, left: 2, remaining: 400, ratio: 0.5 })
  assert.equal(creditProgress(item, '2025-12').done, 0)
  assert.equal(creditProgress(item, '2027-01').left, 0)
})

test('next charge respects paused items, anchored intervals and inclusive end month', () => {
  const item = recurring({ intervalMonths: 3, endMonth: '2026-07' })
  assert.equal(nextCharge(item, '2026-02'), '2026-04')
  assert.equal(nextCharge(item, '2026-05'), '2026-07')
  assert.equal(nextCharge(item, '2026-08'), null)
  assert.equal(nextCharge({ ...item, active: false }, '2026-01'), null)
})

test('calculates emergency fund coverage from flagged pots and essential spending', () => {
  const state = baseState({
    categories: [{ id: 'home', name: 'Home', icon: '🏠', color: '#000000', essential: true }],
    months: {
      '2026-01': { extraIncome: 0, overrides: {}, oneOffs: [{ id: 'a', name: 'Rent', amount: 1000, categoryId: 'home', date: '2026-01-10' }] },
      '2026-02': { extraIncome: 0, overrides: {}, oneOffs: [{ id: 'b', name: 'Rent', amount: 1500, categoryId: 'home', date: '2026-02-10' }] },
      '2026-03': { extraIncome: 0, overrides: {}, oneOffs: [{ id: 'c', name: 'Rent', amount: 500, categoryId: 'home', date: '2026-03-10' }] },
    },
    pots: [
      { id: 'emergency', name: 'Emergency reserve', icon: '🛟', color: '#000000', isEmergencyFund: true, contributions: [{ id: 'e1', date: '2026-03-20', amount: 6000 }] },
      { id: 'holiday', name: 'Holiday', icon: '🏖️', color: '#000000', contributions: [{ id: 'h1', date: '2026-03-20', amount: 3000 }] },
    ],
  })
  const result = emergencyFundCoverage(state, '2026-04')
  assert.equal(result.balance, 6000)
  assert.equal(result.monthlyEssentialSpend, 1000)
  assert.equal(result.coverageMonths, 6)
  assert.equal(result.lookbackMonths, 3)
})

test('returns no emergency coverage ratio when no essential spending is recorded', () => {
  const state = baseState({ pots: [{ id: 'emergency', name: 'Emergency', icon: '🛟', color: '#000000', isEmergencyFund: true, contributions: [] }] })
  assert.equal(emergencyFundCoverage(state, '2026-04').coverageMonths, null)
})

test('rolls unused category budgets forward within the year and resets in January', () => {
  const category = { id: 'home', name: 'Home', icon: '🏠', color: '#000000', budget: 100, rollover: true }
  const state = baseState({
    categories: [category],
    months: {
      '2026-01': { extraIncome: 0, overrides: {}, oneOffs: [{ id: 'jan', name: 'January spend', amount: 70, categoryId: 'home', date: '2026-01-10' }] },
      '2026-02': { extraIncome: 0, overrides: {}, oneOffs: [{ id: 'feb', name: 'February spend', amount: 120, categoryId: 'home', date: '2026-02-10' }] },
      '2026-03': { extraIncome: 0, overrides: {}, oneOffs: [{ id: 'mar', name: 'March spend', amount: 20, categoryId: 'home', date: '2026-03-10' }] },
    },
  })
  assert.equal(budgetAllowance(state, category, '2026-03'), 110)
  const status = budgetStatus(state, '2026-03')[0]
  assert.equal(status.budget, 110)
  assert.ok(Math.abs(status.share - (20 / 110)) < 0.000001)
  assert.equal(budgetAllowance(state, category, '2027-01'), 100)
})

test('budget rollover never carries a deficit and is disabled by default', () => {
  const rollover = { id: 'home', name: 'Home', icon: '🏠', color: '#000000', budget: 100, rollover: true }
  const ordinary = { ...rollover, rollover: false }
  const state = baseState({
    categories: [rollover],
    months: { '2026-01': { extraIncome: 0, overrides: {}, oneOffs: [{ id: 'jan', name: 'Overspend', amount: 150, categoryId: 'home', date: '2026-01-10' }] } },
  })
  assert.equal(budgetAllowance(state, rollover, '2026-02'), 100)
  assert.equal(budgetAllowance(state, ordinary, '2026-02'), 100)
})

test('transaction export includes ledger movements and their account names', () => {
  const state = baseState({
    accounts: [{ id: 'bank', name: 'Main bank', type: 'bank', openingBalance: 100, createdAt: '2026-01-01T00:00:00.000Z' }],
    ledger: [
      { id: 'tx1', accountId: 'bank', date: '2026-02-02', amount: 1200, type: 'income', description: 'Salary', createdAt: '2026-02-02T08:00:00.000Z' },
      { id: 'tx2', accountId: 'bank', date: '2026-02-03', amount: -45.5, type: 'expense', description: 'Groceries', categoryId: 'home', createdAt: '2026-02-03T08:00:00.000Z' },
    ],
  })
  const rows = allTransactions(state, new Date(2026, 1, 1))
  assert.deepEqual(rows.map((row) => [row.date, row.name, row.type, row.amount, row.account]), [
    ['2026-02-02', 'Salary', 'income', 1200, 'Main bank'],
    ['2026-02-03', 'Groceries', 'expense', 45.5, 'Main bank'],
  ])
})

test('monthly summary reconciles income, expenses and net savings movements', () => {
  const state = baseState({
    recurring: [recurring({ amount: 100 })],
    months: { '2026-02': { salary: 2800, extraIncome: 200, overrides: {}, oneOffs: [{ id: 'e1', name: 'Repair', amount: 50, categoryId: 'home', date: '2026-02-10' }] } },
    pots: [{ id: 'p1', name: 'Emergency', icon: '💰', color: '#000000', contributions: [{ id: 'c1', date: '2026-02-15', amount: 300 }] }],
  })
  const summary = summarize(state, '2026-02')
  assert.equal(summary.income, 3000)
  assert.equal(summary.expenses, 150)
  assert.equal(summary.kept, 2850)
  assert.equal(summary.setAside, 300)
  assert.equal(summary.remaining, 2550)
})


test('annual budget status reports year-to-date spend and full-year projection', () => {
  const category = { id: 'home', name: 'Home', icon: '🏠', color: '#000000', budget: 100 }
  const state = baseState({
    categories: [category],
    months: {
      '2026-01': { extraIncome: 0, overrides: {}, oneOffs: [{ id: 'jan', name: 'Rent', amount: 80, categoryId: 'home', date: '2026-01-10' }] },
      '2026-02': { extraIncome: 0, overrides: {}, oneOffs: [{ id: 'feb', name: 'Rent', amount: 120, categoryId: 'home', date: '2026-02-10' }] },
      '2026-03': { extraIncome: 0, overrides: {}, oneOffs: [{ id: 'mar', name: 'Rent', amount: 100, categoryId: 'home', date: '2026-03-10' }] },
    },
  })
  const result = annualBudgetStatus(state, 2026, 3)[0]
  assert.equal(result.annualBudget, 1200)
  assert.equal(result.budgetToDate, 300)
  assert.equal(result.spentToDate, 300)
  assert.equal(result.projectedAnnualSpend, 1200)
  assert.equal(result.projectedVariance, 0)
  assert.equal(result.monthsElapsed, 3)
})

test('annual budget projection keeps rollover from double-counting annual allocations and caps elapsed months', async () => {
  const category = { id: 'home', name: 'Home', icon: '🏠', color: '#000000', budget: 100, rollover: true }
  const state = baseState({
    categories: [category],
    months: { '2026-01': { extraIncome: 0, overrides: {}, oneOffs: [{ id: 'jan', name: 'Rent', amount: 50, categoryId: 'home', date: '2026-01-10' }] } },
  })
  const result = annualBudgetStatus(state, 2026, 99)[0]
  assert.equal(result.monthsElapsed, 12)
  assert.equal(result.budgetToDate, 1200)
  assert.equal(result.annualBudget, 1200)
  assert.equal(result.spentToDate, 50)
  assert.equal(result.projectedAnnualSpend, 50)
})

test('monthly-equivalent recurring costs respect zero- and three-decimal currencies', () => {
  const item = recurring({ amount: 100, intervalMonths: 3 })
  assert.equal(monthlyEquivalent(item, 'EUR'), 33.33)
  assert.equal(monthlyEquivalent(item, 'JPY'), 33)
  assert.equal(monthlyEquivalent(item, 'KWD'), 33.333)
})

test('credit progress rounds remaining installments using the selected currency precision', () => {
  const item = recurring({ amount: 10.5555, intervalMonths: 1, startMonth: '2026-01', endMonth: '2026-03' })
  assert.equal(creditProgress(item, '2026-01', 'EUR').remaining, 21.11)
  assert.equal(creditProgress(item, '2026-01', 'JPY').remaining, 21)
  assert.equal(creditProgress(item, '2026-01', 'KWD').remaining, 21.111)
})

test('forecast identifies non-monthly charges and recurring items ending in the projected month', () => {
  const state = baseState({ recurring: [
    recurring({ id: 'annual', name: 'Annual cover', amount: 120, intervalMonths: 12, startMonth: '2025-01', endMonth: '2026-01' }),
    recurring({ id: 'quarterly', name: 'Quarterly service', amount: 30, intervalMonths: 3, startMonth: '2025-10' }),
  ] })
  const result = forecast(state, '2025-12', 2)
  assert.deepEqual(result.map((month) => month.key), ['2026-01', '2026-02'])
  assert.deepEqual(result[0].ending.map((item) => item.id), ['annual'])
  assert.deepEqual(result[0].lumps.map((line) => line.id), ['annual', 'quarterly'])
  assert.deepEqual(result[1].lumps, [])
})

test('spending pace is deterministic across month boundaries and never returns negative daily allowance', () => {
  const state = baseState({
    defaultSalary: 100,
    recurring: [recurring({ amount: 150 })],
    months: { '2026-02': { salary: 100, extraIncome: 0, overrides: {}, oneOffs: [] } },
  })
  const pace = spendingPace(state, '2026-02', new Date(2026, 1, 28, 12))
  assert.equal(pace.daysLeft, 1)
  assert.equal(pace.perDay, 0)
  assert.equal(pace.isCurrent, true)
  assert.equal(pace.ahead, null)
  const future = spendingPace(state, '2026-03', new Date(2026, 1, 28, 12))
  assert.equal(future.daysLeft, 31)
  assert.equal(future.isCurrent, false)
  assert.equal(future.ahead, null)
})

test('rollover and emergency averages ignore months before tracking started', () => {
  const category = { id: 'home', name: 'Home', icon: '🏠', color: '#000000', budget: 100, rollover: true, essential: true }
  const month = (key, amount) => ({ [key]: { extraIncome: 0, overrides: {}, oneOffs: [{ id: key, name: 'Spend', amount, categoryId: 'home', date: `${key}-10` }] } })
  const state = baseState({
    categories: [category], months: { ...month('2026-11', 60), ...month('2026-12', 150) },
    pots: [{ id: 'p', name: 'Emergency', icon: '🛟', color: '#000000', isEmergencyFund: true, contributions: [{ id: 'c', date: '2026-11-01', amount: 60 }] }],
  })
  assert.equal(budgetAllowance(state, category, '2026-11'), 100)
  assert.equal(budgetAllowance(state, category, '2026-12'), 140)
  assert.equal(budgetAllowance(baseState({ categories: [category] }), category, '2026-12'), 100)
  const coverage = emergencyFundCoverage(state, '2026-12')
  assert.equal(coverage.monthlyEssentialSpend, 60)
  assert.equal(coverage.coverageMonths, 1)
})

test('annual projection starts at the first tracked month', () => {
  const category = { id: 'home', name: 'Home', icon: '🏠', color: '#000000', budget: 100 }
  const spend = (key, amount) => ({ [key]: { extraIncome: 0, overrides: {}, oneOffs: [{ id: key, name: 'Spend', amount, categoryId: 'home', date: `${key}-10` }] } })
  const state = baseState({ categories: [category], months: { ...spend('2026-11', 90), ...spend('2026-12', 150) } })
  const result = annualBudgetStatus(state, 2026, 12)[0]
  assert.deepEqual([result.monthsElapsed, result.budgetToDate, result.spentToDate], [2, 200, 240])
  assert.deepEqual([result.annualBudget, result.projectedAnnualSpend, result.projectedVariance], [1200, 1440, 240])
  const nextYear = annualBudgetStatus(state, 2027, 3)[0]
  assert.equal(nextYear.monthsElapsed, 3)

  const recurringOnly = annualBudgetStatus(baseState({ categories: [category], recurring: [recurring({ amount: 80 })] }), 2026, 6)[0]
  assert.deepEqual([recurringOnly.monthsElapsed, recurringOnly.projectedAnnualSpend], [6, 960])
})
