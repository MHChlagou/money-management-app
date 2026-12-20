import type { AppState } from './types'
import { isValidAmount } from './money.js'

export const BACKUP_FORMAT = 'reserve-backup'
export const BACKUP_VERSION = 1
export const MAX_BACKUP_BYTES = 10 * 1024 * 1024

type BackupEnvelope = {
  format: typeof BACKUP_FORMAT
  backupVersion: number
  exportedAt: string
  appVersion: string
  data: unknown
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const assertSafeRecord: (value: unknown, path: string) => asserts value is Record<string, unknown> = (value, path) => {
  if (!isRecord(value)) throw new Error(`Invalid backup: ${path} must be an object`)
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'prototype' || key === 'constructor') {
      throw new Error(`Invalid backup: unsafe property in ${path}`)
    }
  }
}

export const createBackup = (state: AppState, appVersion: string): BackupEnvelope => ({
  format: BACKUP_FORMAT,
  backupVersion: BACKUP_VERSION,
  exportedAt: new Date().toISOString(),
  appVersion,
  data: state,
})

/**
 * Accepts both the new envelope and legacy v1-v3 raw AppState JSON exports.
 * Full domain migration remains the responsibility of store.migrate().
 */
const isIsoDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

const validateLedgerData = (candidate: Record<string, unknown>) => {
  if (candidate.accounts !== undefined && !Array.isArray(candidate.accounts)) throw new Error('Invalid backup: accounts must be an array')
  if (candidate.ledger !== undefined && !Array.isArray(candidate.ledger)) throw new Error('Invalid backup: ledger must be an array')
  const accounts = (candidate.accounts ?? []) as unknown[]
  const accountIds = new Set<string>()
  accounts.forEach((value, index) => {
    assertSafeRecord(value, `accounts[${index}]`)
    const account = value as Record<string, unknown>
    if (typeof account.id !== 'string' || !account.id || accountIds.has(account.id)) throw new Error('Invalid backup: account ids must be unique')
    if (typeof account.name !== 'string' || !account.name.trim()) throw new Error('Invalid backup: account name is required')
    if (!['bank', 'cash', 'savings', 'credit'].includes(String(account.type))) throw new Error('Invalid backup: invalid account type')
    if (!isValidAmount(account.openingBalance)) throw new Error('Invalid backup: invalid account opening balance')
    if (typeof account.createdAt !== 'string' || !account.createdAt) throw new Error('Invalid backup: account createdAt is required')
    accountIds.add(account.id)
  })
  const ids = new Set<string>()
  const transfers = new Map<string, { amount: number; accounts: Set<string>; count: number }>()
  ;((candidate.ledger ?? []) as unknown[]).forEach((value, index) => {
    assertSafeRecord(value, `ledger[${index}]`)
    const entry = value as Record<string, unknown>
    if (typeof entry.id !== 'string' || !entry.id || ids.has(entry.id)) throw new Error('Invalid backup: transaction ids must be unique')
    if (typeof entry.accountId !== 'string' || !accountIds.has(entry.accountId)) throw new Error('Invalid backup: transaction references an unknown account')
    if (!isIsoDate(entry.date)) throw new Error('Invalid backup: invalid transaction date')
    if (!isValidAmount(entry.amount) || entry.amount === 0) throw new Error('Invalid backup: invalid transaction amount')
    if (!['income', 'expense', 'transfer', 'adjustment'].includes(String(entry.type))) throw new Error('Invalid backup: invalid transaction type')
    if (typeof entry.description !== 'string' || !entry.description.trim()) throw new Error('Invalid backup: transaction description is required')
    if (typeof entry.createdAt !== 'string' || !entry.createdAt) throw new Error('Invalid backup: transaction createdAt is required')
    if (entry.type === 'income' && entry.amount < 0) throw new Error('Invalid backup: income must be positive')
    if (entry.type === 'expense' && entry.amount > 0) throw new Error('Invalid backup: expense must be negative')
    if (entry.type === 'transfer') {
      if (typeof entry.transferId !== 'string' || !entry.transferId) throw new Error('Invalid backup: transfer id is required')
      const pair = transfers.get(entry.transferId) ?? { amount: 0, accounts: new Set<string>(), count: 0 }
      pair.amount += entry.amount
      pair.accounts.add(entry.accountId)
      pair.count += 1
      transfers.set(entry.transferId, pair)
    }
    ids.add(entry.id)
  })
  for (const pair of transfers.values()) {
    if (pair.count !== 2 || pair.accounts.size !== 2 || Math.abs(pair.amount) > 0.0000001) {
      throw new Error('Invalid backup: transfer entries must be a balanced pair across two accounts')
    }
  }
}

const assertAmount = (value: unknown, path: string) => {
  if (!isValidAmount(value)) throw new Error(`Invalid backup: ${path} must be a valid number`)
}

const assertOptionalAmount = (value: unknown, path: string) => {
  if (value !== undefined) assertAmount(value, path)
}

const validatePots = (pots: unknown[]) => pots.forEach((pot, index) => {
  assertSafeRecord(pot, `pots[${index}]`)
  if (pot.contributions === undefined) return
  if (!Array.isArray(pot.contributions)) throw new Error(`Invalid backup: pots[${index}].contributions must be an array`)
  pot.contributions.forEach((contribution, i) => {
    const path = `pots[${index}].contributions[${i}]`
    assertSafeRecord(contribution, path)
    assertAmount(contribution.amount, `${path}.amount`)
    if (typeof contribution.date !== 'string') throw new Error(`Invalid backup: ${path}.date must be a date`)
  })
})

const validateMonthAmounts = (record: Record<string, unknown>, path: string) => {
  assertOptionalAmount(record.salary, `${path}.salary`)
  assertOptionalAmount(record.extraIncome, `${path}.extraIncome`)
  ;((record.oneOffs ?? []) as unknown[]).forEach((expense, index) => {
    assertSafeRecord(expense, `${path}.oneOffs[${index}]`)
    assertAmount(expense.amount, `${path}.oneOffs[${index}].amount`)
  })
  if (record.overrides === undefined) return
  assertSafeRecord(record.overrides, `${path}.overrides`)
  for (const [id, override] of Object.entries(record.overrides)) {
    assertSafeRecord(override, `${path}.overrides.${id}`)
    assertOptionalAmount(override.amount, `${path}.overrides.${id}.amount`)
  }
}

export const parseBackup = (input: unknown): unknown => {
  assertSafeRecord(input, 'root')
  const candidate = input.format === BACKUP_FORMAT
    ? (() => {
        if (input.backupVersion !== BACKUP_VERSION) throw new Error('Unsupported backup version')
        return input.data
      })()
    : input

  assertSafeRecord(candidate, 'data')
  if (!Array.isArray(candidate.recurring)) throw new Error('Invalid backup: recurring must be an array')
  if (!isRecord(candidate.months)) throw new Error('Invalid backup: months must be an object')
  if (candidate.categories !== undefined && !Array.isArray(candidate.categories)) throw new Error('Invalid backup: categories must be an array')
  if (candidate.pots !== undefined && !Array.isArray(candidate.pots)) throw new Error('Invalid backup: pots must be an array')
  assertOptionalAmount(candidate.defaultSalary, 'defaultSalary')
  candidate.recurring.forEach((item, index) => {
    assertSafeRecord(item, `recurring[${index}]`)
    assertAmount(item.amount, `recurring[${index}].amount`)
  })
  validatePots((candidate.pots ?? []) as unknown[])
  validateLedgerData(candidate)

  for (const [month, record] of Object.entries(candidate.months)) {
    const monthMatch = /^(\d{4})-(\d{2})$/.exec(month)
    if (!monthMatch || Number(monthMatch[2]) < 1 || Number(monthMatch[2]) > 12) throw new Error(`Invalid backup: invalid month key ${month}`)
    assertSafeRecord(record, `months.${month}`)
    if (record.oneOffs !== undefined && !Array.isArray(record.oneOffs)) throw new Error(`Invalid backup: months.${month}.oneOffs must be an array`)
    validateMonthAmounts(record, `months.${month}`)
  }
  return candidate
}

export const parseBackupText = (text: string): unknown => {
  if (new TextEncoder().encode(text).byteLength > MAX_BACKUP_BYTES) throw new Error('Backup exceeds the 10 MB import limit')
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new Error('Backup is not valid JSON') }
  return parseBackup(parsed)
}
