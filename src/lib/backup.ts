import type { AppState } from './types'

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

  for (const [month, record] of Object.entries(candidate.months)) {
    const monthMatch = /^(\d{4})-(\d{2})$/.exec(month)
    if (!monthMatch || Number(monthMatch[2]) < 1 || Number(monthMatch[2]) > 12) throw new Error(`Invalid backup: invalid month key ${month}`)
    assertSafeRecord(record, `months.${month}`)
    if (record.oneOffs !== undefined && !Array.isArray(record.oneOffs)) throw new Error(`Invalid backup: months.${month}.oneOffs must be an array`)
  }
  return candidate
}

export const parseBackupText = (text: string): unknown => {
  if (new TextEncoder().encode(text).byteLength > MAX_BACKUP_BYTES) throw new Error('Backup exceeds the 10 MB import limit')
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new Error('Backup is not valid JSON') }
  return parseBackup(parsed)
}
