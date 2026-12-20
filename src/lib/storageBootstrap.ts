import type { AppState } from './types'

export type LocalStateLoad = {
  state: AppState
  shouldMirror: boolean
  source: 'stored' | 'empty' | 'invalid'
}

/** True when a snapshot holds something the user entered, so it is worth offering for recovery. */
export const hasRecoverableData = (state: AppState): boolean =>
  state.defaultSalary > 0 || state.recurring.length > 0 || Object.keys(state.months).length > 0 ||
  [state.pots, state.accounts, state.ledger].some((list) => (list?.length ?? 0) > 0)

/**
 * Load localStorage safely and indicate whether its contents are trustworthy enough
 * to seed the IndexedDB shadow copy. Empty, unreadable, or invalid storage must never
 * overwrite an older recovery snapshot.
 */
export const loadLocalState = (
  getStorage: () => Pick<Storage, 'getItem'>,
  key: string,
  migrateState: (value: unknown) => AppState,
  createEmpty: () => AppState,
  validateState: (state: AppState) => AppState = (state) => state,
): LocalStateLoad => {
  try {
    const raw = getStorage().getItem(key)
    if (raw === null) return { state: createEmpty(), shouldMirror: false, source: 'empty' }
    const migrated = migrateState(JSON.parse(raw))
    return { state: validateState(migrated), shouldMirror: true, source: 'stored' }
  } catch {
    return { state: createEmpty(), shouldMirror: false, source: 'invalid' }
  }
}
