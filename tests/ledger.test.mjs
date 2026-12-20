import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/ledger.ts', import.meta.url), 'utf8')
const compile = (value) => ts.transpile(value, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const moneyUrl = new URL('../src/lib/money.js', import.meta.url).href
const javascript = compile(source).replace("from './money.js'", `from '${moneyUrl}'`)
const moduleUrl = `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`
const { appendLedgerTransaction, createTransfer, accountBalance, reconcileAccount, findDuplicateTransactions, accountOverview, netWorthTrend } = await import(moduleUrl)

const accounts = [
  { id: 'bank', name: 'Main bank', type: 'bank', openingBalance: 1000, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'cash', name: 'Cash', type: 'cash', openingBalance: 100, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'card', name: 'Credit card', type: 'credit', openingBalance: -250, createdAt: '2026-01-01T00:00:00.000Z' },
]
const tx = (overrides = {}) => ({
  id: 'tx-1', accountId: 'bank', date: '2026-02-01', amount: 250,
  type: 'income', description: 'Salary', createdAt: '2026-02-01T08:00:00.000Z', ...overrides,
})
const transfer = (overrides = {}) => ({
  fromAccountId: 'bank', toAccountId: 'cash', amount: 25.5, date: '2026-02-05',
  description: 'ATM withdrawal', createdAt: '2026-02-05T12:00:00.000Z',
  transferId: 'transfer-1', outgoingId: 'transfer-out', incomingId: 'transfer-in', ...overrides,
})

test('appends income and expense entries without mutating existing ledger records', () => {
  const initial = [tx({ id: 'existing' })]
  const next = appendLedgerTransaction(accounts, initial, tx({ id: 'new-income' }))
  assert.equal(initial.length, 1)
  assert.equal(next.length, 2)
  const expense = appendLedgerTransaction(accounts, next, tx({ id: 'expense', amount: -12.34, type: 'expense' }))
  assert.equal(expense[2].amount, -12.34)
})

test('rejects invalid accounts, duplicate ids, invalid dates and incorrect signs', () => {
  assert.throws(() => appendLedgerTransaction(accounts, [], tx({ accountId: 'missing' })), /Unknown account/)
  assert.throws(() => appendLedgerTransaction(accounts, [tx()], tx()), /unique/)
  assert.throws(() => appendLedgerTransaction(accounts, [], tx({ date: '2026-02-30' })), /valid/)
  assert.throws(() => appendLedgerTransaction(accounts, [], tx({ amount: -1 })), /Income/)
  assert.throws(() => appendLedgerTransaction(accounts, [], tx({ type: 'expense', amount: 1 })), /Expense/)
  assert.throws(() => appendLedgerTransaction(accounts, [], tx({ type: 'transfer' })), /createTransfer/)
})

test('posts transfers as two linked opposite entries with zero cross-account net effect', () => {
  const result = createTransfer(accounts, [], transfer())
  assert.equal(result.length, 2)
  assert.deepEqual(result.map((entry) => [entry.accountId, entry.amount, entry.transferId]), [
    ['bank', -25.5, 'transfer-1'],
    ['cash', 25.5, 'transfer-1'],
  ])
  assert.equal(result.reduce((sum, entry) => sum + entry.amount, 0), 0)
  assert.equal(accountBalance(accounts[0], result), 974.5)
  assert.equal(accountBalance(accounts[1], result), 125.5)
})

test('rounds transfer values at the selected currency precision', () => {
  const result = createTransfer(accounts, [], transfer({ amount: 0.1 + 0.2 }))
  assert.equal(result[0].amount, -0.3)
  assert.equal(result[1].amount, 0.3)
})

test('rejects invalid or ambiguous transfers before adding either side', () => {
  assert.throws(() => createTransfer(accounts, [], transfer({ toAccountId: 'bank' })), /different accounts/)
  assert.throws(() => createTransfer(accounts, [], transfer({ toAccountId: 'missing' })), /Unknown account/)
  assert.throws(() => createTransfer(accounts, [], transfer({ amount: 0 })), /greater than zero/)
  assert.throws(() => createTransfer(accounts, [], transfer({ date: '2026-13-01' })), /valid/)
  assert.throws(() => createTransfer(accounts, [], transfer({ outgoingId: 'same', incomingId: 'same' })), /unique/)
  const posted = createTransfer(accounts, [], transfer())
  assert.throws(() => createTransfer(accounts, posted, transfer()), /Transfer id must be unique/)
})

test('calculates balances for asset and liability accounts using signed movements', () => {
  const ledger = [
    tx({ id: 'salary', amount: 3000 }),
    tx({ id: 'rent', amount: -900, type: 'expense' }),
    tx({ id: 'card-payment', accountId: 'card', amount: 200, type: 'income' }),
  ]
  assert.equal(accountBalance(accounts[0], ledger), 3100)
  assert.equal(accountBalance(accounts[2], ledger), -50)
})

test('reconciles an account by appending an explicit adjustment entry', () => {
  const initial = [tx({ id: 'salary', amount: 1000 })]
  const result = reconcileAccount(accounts, initial, {
    accountId: 'bank', statementBalance: 990, date: '2026-02-28',
    createdAt: '2026-02-28T18:00:00.000Z', transactionId: 'adjustment-1',
  })
  assert.equal(result.currentBalance, 2000)
  assert.equal(result.difference, -1010)
  assert.equal(result.adjusted, true)
  assert.equal(result.ledger.length, 2)
  assert.equal(result.ledger[1].type, 'adjustment')
  assert.equal(accountBalance(accounts[0], result.ledger), 990)
  assert.equal(initial.length, 1)
})

test('does not append a zero-value reconciliation adjustment', () => {
  const initial = [tx({ id: 'salary', amount: 1000 })]
  const result = reconcileAccount(accounts, initial, {
    accountId: 'bank', statementBalance: 2000, date: '2026-02-28',
    createdAt: '2026-02-28T18:00:00.000Z', transactionId: 'unused',
  })
  assert.equal(result.adjusted, false)
  assert.equal(result.difference, 0)
  assert.equal(result.ledger, initial)
})

test('detects imported duplicates despite harmless description spacing and casing', () => {
  const existing = [tx({ id: 'old', amount: -12.3, type: 'expense', description: 'Coffee shop' })]
  const incoming = [
    tx({ id: 'new-1', amount: -12.3, type: 'expense', description: '  COFFEE   SHOP ' }),
    tx({ id: 'new-2', amount: -8, type: 'expense', description: 'Lunch' }),
    tx({ id: 'new-3', amount: -8, type: 'expense', description: 'Lunch' }),
  ]
  assert.deepEqual(findDuplicateTransactions(existing, incoming).map((entry) => entry.id), ['new-1'])
  assert.deepEqual(findDuplicateTransactions([...existing, incoming[1]], incoming).map((entry) => entry.id), ['new-1', 'new-2'])
})

test('calculates total assets, liabilities and net worth across accounts', () => {
  const overview = accountOverview(accounts, [
    tx({ id: 'bank-income', amount: 500 }),
    tx({ id: 'cash-expense', accountId: 'cash', amount: -30, type: 'expense' }),
  ])
  assert.equal(overview.assets, 1570)
  assert.equal(overview.liabilities, 250)
  assert.equal(overview.netWorth, 1320)
  assert.equal(overview.accountCount, 3)
})


test('calculates month-end net worth history using account creation dates and signed ledger movements', () => {
  const historicalAccounts = [
    { id: 'bank', name: 'Main bank', type: 'bank', openingBalance: 1000, createdAt: '2026-01-01T10:00:00.000Z' },
    { id: 'card', name: 'Credit card', type: 'credit', openingBalance: -100, createdAt: '2026-02-15T10:00:00.000Z' },
  ]
  const history = netWorthTrend(historicalAccounts, [
    tx({ id: 'feb-income', date: '2026-02-10', amount: 500 }),
    tx({ id: 'mar-expense', date: '2026-03-31', amount: -200, type: 'expense' }),
    tx({ id: 'april-income', date: '2026-04-01', amount: 900 }),
    tx({ id: 'card-expense', accountId: 'card', date: '2026-02-20', amount: -30, type: 'expense' }),
  ], '2026-03', 3)
  assert.deepEqual(history.map(({ key, assets, liabilities, netWorth, accountCount }) => ({ key, assets, liabilities, netWorth, accountCount })), [
    { key: '2026-01', assets: 1000, liabilities: 0, netWorth: 1000, accountCount: 1 },
    { key: '2026-02', assets: 1500, liabilities: 130, netWorth: 1370, accountCount: 2 },
    { key: '2026-03', assets: 1300, liabilities: 130, netWorth: 1170, accountCount: 2 },
  ])
})

test('net worth history is deterministic for zero- and three-decimal currencies and rejects invalid ranges', () => {
  const account = { ...accounts[0], openingBalance: 100.555, createdAt: '2026-01-01T00:00:00.000Z' }
  assert.equal(netWorthTrend([account], [], '2026-01', 1, 'JPY')[0].netWorth, 101)
  assert.equal(netWorthTrend([account], [], '2026-01', 1, 'KWD')[0].netWorth, 100.555)
  assert.deepEqual(netWorthTrend([account], [], '2026-13', 6), [])
  assert.deepEqual(netWorthTrend([account], [], '2026-01', 0), [])
})

test('net worth history includes movements imported from before the account was created', () => {
  const account = { ...accounts[0], createdAt: '2026-12-20T10:00:00.000Z' }
  const ledger = [tx({ id: 'salary', date: '2026-11-05', amount: 500 }), tx({ id: 'shop', date: '2026-12-06', amount: -200, type: 'expense' })]
  const history = netWorthTrend([account], ledger, '2026-12', 3)
  assert.deepEqual(history.map((point) => [point.netWorth, point.accountCount]), [[0, 0], [1500, 1], [1300, 1]])
  assert.equal(history[2].netWorth, accountOverview([account], ledger).netWorth)
})

test('ledger errors carry a code the interface can translate', () => {
  assert.throws(() => createTransfer(accounts, [], transfer({ toAccountId: 'bank' })), { code: 'sameAccount' })
  assert.throws(() => appendLedgerTransaction(accounts, [], tx({ amount: 0 })), { code: 'amount' })
})
