import { useSyncExternalStore } from 'react'
import { emptyMonth, emptyState, type AppState, type MonthRecord, type OneOffExpense } from './types'
import { migrate } from './migrations'
import { parseBackup } from './backup'
import { loadLocalState } from './storageBootstrap'
import { mirrorStateToIndexedDB } from './indexedDb.js'
export { migrate } from './migrations'

/**
 * A tiny external store persisted to localStorage.
 * Every update replaces the state object immutably, then writes it through to disk,
 * so a reload (or the app being killed on a phone) never loses data.
 */
const STORAGE_KEY = 'monthly-money:v1'

export type StorageStatus = 'saved' | 'error' | 'recovery'
let storageStatus: StorageStatus = 'saved'
const storageStatusListeners = new Set<() => void>()
const setStorageStatus = (next: StorageStatus) => {
  if (storageStatus === next) return
  storageStatus = next
  storageStatusListeners.forEach((listener) => listener())
}


const loaded = loadLocalState(() => localStorage, STORAGE_KEY, migrate, emptyState, (next) => {
  // Treat structurally invalid persisted data as a recovery case, never as a snapshot source.
  parseBackup(next)
  return next
})
let recoveryPending = loaded.source === 'invalid'
if (recoveryPending) storageStatus = 'recovery'
let state: AppState = loaded.state
let indexedDbQueue: Promise<unknown> = Promise.resolve()
const mirrorToIndexedDb = (snapshot: AppState) => {
  // Preserve write order so a slow earlier snapshot cannot overwrite a newer one.
  indexedDbQueue = indexedDbQueue
    .then(() => mirrorStateToIndexedDB(snapshot))
    .catch(() => false)
}
if (loaded.shouldMirror) mirrorToIndexedDb(state)

const listeners = new Set<() => void>()

const persist = () => {
  if (recoveryPending) {
    // Keep the older IndexedDB snapshot intact until the user explicitly restores,
    // imports, or resets the dataset through replaceState().
    setStorageStatus('recovery')
    return
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    setStorageStatus('saved')
    mirrorToIndexedDb(state)
  } catch (err) {
    console.error('Could not persist state', err)
    setStorageStatus('error')
  }
}

export const getState = () => state

export const setState = (updater: (prev: AppState) => AppState) => {
  state = updater(state)
  persist()
  listeners.forEach((l) => l())
}

export const replaceState = (next: AppState) => {
  recoveryPending = false
  setState(() => next)
}

/** Applies `fn` to one month's record, creating the record if the month has none yet. */
export const updateMonth = (key: string, fn: (m: MonthRecord) => MonthRecord) =>
  setState((s) => ({ ...s, months: { ...s.months, [key]: fn(s.months[key] ?? emptyMonth()) } }))

/** Adds a one-off expense, or replaces the one with the same id. The month comes from the expense's date. */
export const saveOneOff = (e: OneOffExpense, previousMonthKey?: string) => {
  const key = e.date.slice(0, 7)
  setState((s) => {
    const months = { ...s.months }
    // An edit can move the expense to another month; drop it from where it was first.
    if (previousMonthKey && previousMonthKey !== key && months[previousMonthKey]) {
      months[previousMonthKey] = { ...months[previousMonthKey], oneOffs: months[previousMonthKey].oneOffs.filter((x) => x.id !== e.id) }
    }
    const m = months[key] ?? emptyMonth()
    const exists = m.oneOffs.some((x) => x.id === e.id)
    months[key] = { ...m, oneOffs: exists ? m.oneOffs.map((x) => (x.id === e.id ? e : x)) : [...m.oneOffs, e] }
    return { ...s, months }
  })
}

export const deleteOneOff = (e: OneOffExpense) =>
  updateMonth(e.date.slice(0, 7), (m) => ({ ...m, oneOffs: m.oneOffs.filter((x) => x.id !== e.id) }))

const subscribeStorageStatus = (listener: () => void) => {
  storageStatusListeners.add(listener)
  return () => storageStatusListeners.delete(listener)
}

export const getStorageStatus = () => storageStatus
export const useStorageStatus = () => useSyncExternalStore(subscribeStorageStatus, getStorageStatus, getStorageStatus)

// A storage event fires in every other same-origin tab, never in the tab that made the write.
// Last successful write wins; incoming data is migrated before it reaches React subscribers.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY || event.newValue === null) return
    try {
      state = migrate(JSON.parse(event.newValue))
      setStorageStatus('saved')
      mirrorToIndexedDb(state)
      listeners.forEach((listener) => listener())
    } catch (err) {
      console.error('Could not apply storage update from another tab', err)
    }
  })
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useAppState = () => useSyncExternalStore(subscribe, getState, getState)

/** Ask the browser to keep this origin's storage from being evicted under storage pressure. */
export const requestPersistentStorage = async () => {
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    try { await navigator.storage.persist() } catch { /* best effort */ }
  }
}
