import type { AppState } from './types'

export type LocalStateLoad = {
  state: AppState
  shouldMirror: boolean
  source: 'stored' | 'empty' | 'invalid'
}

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
