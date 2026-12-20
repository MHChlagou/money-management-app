import type { Account, LedgerTransaction } from './types'
import { addMoney, roundMoney, sumMoney } from './money.js'

export type LedgerErrorCode = 'account' | 'id' | 'date' | 'description' | 'amount' | 'sameAccount' | 'tooLarge' | 'noRows' | 'columns'

/** Carries a code so the UI can show the reason in the user's language. */
export class LedgerError extends Error {
  readonly code: LedgerErrorCode
  constructor(code: LedgerErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

const validDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

const requireAccount = (accounts: Account[], id: string) => {
  const account = accounts.find((item) => item.id === id)
  if (!account) throw new LedgerError('account', `Unknown account: ${id}`)
  return account
}

/** Append a signed ledger movement. Existing entries are never mutated or overwritten. */
export const appendLedgerTransaction = (
  accounts: Account[],
  ledger: LedgerTransaction[],
  transaction: LedgerTransaction,
  currency = 'EUR',
): LedgerTransaction[] => {
  requireAccount(accounts, transaction.accountId)
  if (!transaction.id || ledger.some((entry) => entry.id === transaction.id)) throw new LedgerError('id', 'Transaction id must be unique')
  if (!validDate(transaction.date)) throw new LedgerError('date', 'Transaction date must be a valid YYYY-MM-DD date')
  if (!transaction.description.trim()) throw new LedgerError('description', 'Transaction description is required')
  const amount = roundMoney(transaction.amount, currency)
  if (amount === 0) throw new LedgerError('amount', 'Transaction amount must not be zero')
  if (transaction.type === 'income' && amount < 0) throw new LedgerError('amount', 'Income must increase the account balance')
  if (transaction.type === 'expense' && amount > 0) throw new LedgerError('amount', 'Expense must decrease the account balance')
  if (transaction.type === 'transfer') throw new Error('Use createTransfer to post paired transfer entries')
  return [...ledger, { ...transaction, amount }]
}

/** Creates an atomic pair of signed transfer entries; the pair has zero net effect across accounts. */
export const createTransfer = (
  accounts: Account[],
  ledger: LedgerTransaction[],
  input: {
    fromAccountId: string
    toAccountId: string
    amount: number
    date: string
    description?: string
    createdAt: string
    transferId: string
    outgoingId: string
    incomingId: string
  },
  currency = 'EUR',
): LedgerTransaction[] => {
  requireAccount(accounts, input.fromAccountId)
  requireAccount(accounts, input.toAccountId)
  if (input.fromAccountId === input.toAccountId) throw new LedgerError('sameAccount', 'A transfer requires two different accounts')
  if (!validDate(input.date)) throw new LedgerError('date', 'Transfer date must be a valid YYYY-MM-DD date')
  if (!input.transferId || ledger.some((entry) => entry.transferId === input.transferId)) throw new LedgerError('id', 'Transfer id must be unique')
  if (!input.outgoingId || !input.incomingId || input.outgoingId === input.incomingId || ledger.some((entry) => entry.id === input.outgoingId || entry.id === input.incomingId)) {
    throw new LedgerError('id', 'Transfer transaction ids must be unique')
  }
  const amount = roundMoney(input.amount, currency)
  if (amount <= 0) throw new LedgerError('amount', 'Transfer amount must be greater than zero')
  const description = input.description?.trim() || 'Transfer'
  const common = { date: input.date, type: 'transfer' as const, description, transferId: input.transferId, createdAt: input.createdAt }
  return [
    ...ledger,
    { ...common, id: input.outgoingId, accountId: input.fromAccountId, amount: -amount },
    { ...common, id: input.incomingId, accountId: input.toAccountId, amount },
  ]
}

/** Balance is opening balance plus every signed movement posted to that account. */
export const accountBalance = (account: Account, ledger: LedgerTransaction[], currency = 'EUR') =>
  addMoney(account.openingBalance, sumMoney(ledger.filter((entry) => entry.accountId === account.id).map((entry) => entry.amount), currency), currency)

/**
 * Finds incoming rows that already exist for the same account, date, signed amount, type and normalized description.
 * Copies are counted: two identical purchases on one day are both real, so only as many as already exist are duplicates.
 */
export const findDuplicateTransactions = (
  existing: LedgerTransaction[],
  incoming: LedgerTransaction[],
  currency = 'EUR',
): LedgerTransaction[] => {
  const key = (entry: LedgerTransaction) => [
    entry.accountId, entry.date, roundMoney(entry.amount, currency).toString(),
    entry.type, entry.description.trim().toLowerCase().replace(/\s+/g, ' '),
  ].join('|')
  const unmatched = new Map<string, number>()
  existing.map(key).forEach((fingerprint) => unmatched.set(fingerprint, (unmatched.get(fingerprint) ?? 0) + 1))
  return incoming.filter((entry) => {
    const fingerprint = key(entry)
    const copies = unmatched.get(fingerprint) ?? 0
    if (copies > 0) unmatched.set(fingerprint, copies - 1)
    return copies > 0
  })
}

/** Reconciles a ledger balance to a statement by appending an explicit adjustment when needed. */
export const reconcileAccount = (
  accounts: Account[],
  ledger: LedgerTransaction[],
  input: {
    accountId: string
    statementBalance: number
    date: string
    createdAt: string
    transactionId: string
  },
  currency = 'EUR',
) => {
  const account = requireAccount(accounts, input.accountId)
  const currentBalance = accountBalance(account, ledger, currency)
  const difference = roundMoney(input.statementBalance - currentBalance, currency)
  if (difference === 0) return { ledger, currentBalance, statementBalance: roundMoney(input.statementBalance, currency), difference, adjusted: false }
  const nextLedger = appendLedgerTransaction(accounts, ledger, {
    id: input.transactionId,
    accountId: input.accountId,
    date: input.date,
    amount: difference,
    type: 'adjustment',
    description: 'Balance reconciliation',
    createdAt: input.createdAt,
  }, currency)
  return { ledger: nextLedger, currentBalance, statementBalance: roundMoney(input.statementBalance, currency), difference, adjusted: true }
}

/** Net-worth overview across all local accounts, with negative balances shown as liabilities. */
export const accountOverview = (accounts: Account[], ledger: LedgerTransaction[], currency = 'EUR') => {
  const balances = accounts.map((account) => accountBalance(account, ledger, currency))
  const assets = sumMoney(balances.filter((balance) => balance > 0), currency)
  const liabilities = sumMoney(balances.filter((balance) => balance < 0).map((balance) => Math.abs(balance)), currency)
  return { assets, liabilities, netWorth: roundMoney(assets - liabilities, currency), accountCount: accounts.length }
}


export interface NetWorthPoint {
  key: string
  assets: number
  liabilities: number
  netWorth: number
  accountCount: number
}

/**
 * Historical net worth at each month end. An account starts on its creation date,
 * or on its first movement when older history was imported, so the latest month matches the account balance.
 */
export const netWorthTrend = (
  accounts: Account[],
  ledger: LedgerTransaction[],
  endMonth: string,
  count = 6,
  currency = 'EUR',
): NetWorthPoint[] => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(endMonth) || !Number.isInteger(count) || count < 1 || count > 120) return []
  const [endYear, endMonthNumber] = endMonth.split('-').map(Number)
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(endYear, endMonthNumber - count + index, 1)
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
    const endDate = `${key}-${String(lastDay).padStart(2, '0')}`
    const balances = accounts.flatMap((account) => {
      const createdDate = account.createdAt.slice(0, 10)
      if (!validDate(createdDate)) return []
      const entries = ledger.filter((entry) => entry.accountId === account.id && entry.date <= endDate)
      if (createdDate > endDate && entries.length === 0) return []
      const movements = entries.map((entry) => entry.amount)
      return [addMoney(account.openingBalance, sumMoney(movements, currency), currency)]
    })
    const assets = sumMoney(balances.filter((balance) => balance > 0), currency)
    const liabilities = sumMoney(balances.filter((balance) => balance < 0).map((balance) => Math.abs(balance)), currency)
    return { key, assets, liabilities, netWorth: roundMoney(assets - liabilities, currency), accountCount: balances.length }
  })
}
