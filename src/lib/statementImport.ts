import type { LedgerTransaction } from './types'
import { findDuplicateTransactions, LedgerError } from './ledger.js'
import { fractionDigits, isValidAmount, roundMoney } from './money.js'

export type StatementIssueReason = 'Invalid date' | 'Missing description' | 'Invalid or zero amount'

export interface StatementImportIssue {
  row: number
  reason: StatementIssueReason
}

export interface StatementImportResult {
  transactions: LedgerTransaction[]
  duplicates: LedgerTransaction[]
  invalid: StatementImportIssue[]
  totalRows: number
}

const normalizeHeader = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')

const parseRows = (text: string, delimiter: string): string[][] => {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++ }
      else quoted = !quoted
    } else if (char === delimiter && !quoted) {
      row.push(field); field = ''
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i++
      row.push(field); rows.push(row); row = []; field = ''
    } else field += char
  }
  row.push(field)
  if (row.some((cell) => cell.trim())) rows.push(row)
  return rows
}

const detectDelimiter = (line: string) => {
  const counts = [',', ';', '\t'].map((delimiter) => {
    let quoted = false, count = 0
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"') quoted = !quoted
      else if (line[i] === delimiter && !quoted) count++
    }
    return count
  })
  return [',', ';', '\t'][counts.indexOf(Math.max(...counts))]
}

/** French banks often export Windows-1252, where accented headers are not valid UTF-8. */
export const decodeStatement = (bytes: ArrayBuffer): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

const parseAmount = (raw: string, currency: string): number => {
  let value = raw.replace(/[\u2010-\u2015\u2212\ufe63\uff0d]/g, '-').replace(/[^\d.,()-]/g, '')
  const negative = (value.startsWith('(') && value.endsWith(')')) || value.endsWith('-')
  value = value.replace(/[()]|-$/g, '')
  const dots = value.lastIndexOf('.'), commas = value.lastIndexOf(',')
  const separators = (value.match(/[.,]/g) ?? []).length
  if (separators === 1) {
    const index = Math.max(dots, commas)
    const after = value.length - index - 1
    // Three digits after a lone separator are thousands, except in currencies with three decimals (TND).
    value = after === 3 && fractionDigits(currency) !== 3 ? value.replace(/[.,]/, '') : value.replace(/[.,]/, '.')
  } else if (separators > 1 && /^-?\d{1,3}(?:(?:,\d{3})+|(?:\.\d{3})+)$/.test(value)) {
    value = value.replace(/[.,]/g, '')
  } else if (separators > 1) {
    const index = Math.max(dots, commas)
    value = value.slice(0, index).replace(/[.,]/g, '') + '.' + value.slice(index + 1)
  }
  const amount = Number(value)
  if (!isValidAmount(amount)) return Number.NaN
  return negative ? -Math.abs(amount) : amount
}

const parseDate = (raw: string): string | null => {
  const value = raw.trim()
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) {
    match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value)
    if (!match) return null
    const [, day, month, year] = match
    match = [value, year, month.padStart(2, '0'), day.padStart(2, '0')] as unknown as RegExpExecArray
  }
  const date = `${match[1]}-${match[2]}-${match[3]}`
  const parsed = new Date(`${date}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null
}

const findColumn = (headers: string[], aliases: string[]) => headers.findIndex((header) => aliases.includes(header))

/** Parses common comma/semicolon bank CSV exports without uploading statement data anywhere. */
export const parseStatementCsv = (
  text: string,
  accountId: string,
  existing: LedgerTransaction[],
  options: { currency?: string; createdAt?: string; idFactory?: (index: number) => string } = {},
): StatementImportResult => {
  if (new TextEncoder().encode(text).byteLength > 5 * 1024 * 1024) throw new LedgerError('tooLarge', 'Statement CSV exceeds the 5 MB import limit')
  const firstLine = text.split(/\r?\n/, 1)[0] ?? ''
  const rows = parseRows(text.replace(/^\uFEFF/, ''), detectDelimiter(firstLine))
  if (rows.length < 2) throw new LedgerError('noRows', 'Statement CSV must contain a header and at least one row')
  const headers = rows[0].map(normalizeHeader)
  const dateColumn = findColumn(headers, ['date', 'transactiondate', 'bookingdate', 'valuedate', 'dateoperation'])
  const descriptionColumn = findColumn(headers, ['description', 'label', 'libelle', 'operation', 'details', 'name'])
  const amountColumn = findColumn(headers, ['amount', 'montant', 'value', 'total'])
  const debitColumn = findColumn(headers, ['debit', 'withdrawal', 'debitamount'])
  const creditColumn = findColumn(headers, ['credit', 'deposit', 'creditamount'])
  if (dateColumn < 0 || descriptionColumn < 0 || (amountColumn < 0 && (debitColumn < 0 || creditColumn < 0))) {
    throw new LedgerError('columns', 'CSV needs date, description and amount columns, or separate debit and credit columns')
  }

  const currency = options.currency ?? 'EUR'
  const invalid: StatementImportIssue[] = []
  const parsed: LedgerTransaction[] = []
  const createdAt = options.createdAt ?? new Date().toISOString()
  const idFactory = options.idFactory ?? ((index) => `statement-${Date.now().toString(36)}-${index}`)
  let totalRows = 0
  rows.slice(1).forEach((row, index) => {
    if (!row.some((cell) => cell.trim())) return
    totalRows++
    const rowNumber = index + 2
    const date = parseDate(row[dateColumn] ?? '')
    const description = (row[descriptionColumn] ?? '').trim()
    let amount = Number.NaN
    if (amountColumn >= 0) amount = parseAmount(row[amountColumn] ?? '', currency)
    else {
      // Some banks already sign the debit column; either way it is money out.
      const debit = Math.abs(parseAmount(row[debitColumn] ?? '0', currency))
      const credit = parseAmount(row[creditColumn] ?? '0', currency)
      if (Number.isFinite(debit) && Number.isFinite(credit) && credit >= 0 && !(debit > 0 && credit > 0)) amount = credit > 0 ? credit : -debit
    }
    if (!date) { invalid.push({ row: rowNumber, reason: 'Invalid date' }); return }
    if (!description) { invalid.push({ row: rowNumber, reason: 'Missing description' }); return }
    if (!Number.isFinite(amount) || amount === 0) { invalid.push({ row: rowNumber, reason: 'Invalid or zero amount' }); return }
    const rounded = roundMoney(amount, currency)
    parsed.push({
      id: idFactory(index), accountId, date, amount: rounded,
      type: rounded > 0 ? 'income' : 'expense', description, createdAt,
    })
  })
  const duplicates = findDuplicateTransactions(existing, parsed, currency)
  const duplicateIds = new Set(duplicates.map((entry) => entry.id))
  return { transactions: parsed.filter((entry) => !duplicateIds.has(entry.id)), duplicates, invalid, totalRows }
}
