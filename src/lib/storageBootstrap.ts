import type { AppState } from './types'

export type LocalStateLoad = {
  state: AppState
  shouldMirror: boolean
  source: 'stored' | 'empty' | 'invalid'
}

/**
 * Load localStorage safely and indicate whether its contents are trustworthy enough
 * to seed the IndexedDB shadow copy. Empty or unreadable storage must never overwrite
 * an older recovery snapshot.
 */
export const loadLocalState = (
  getStorage: () => Pick<Storage, 'getItem'>,
  key: string,
  migrateState: (value: unknown) => AppState,
  createEmpty: () => AppState,
): LocalStateLoad => {
  try {
    const raw = getStorage().getItem(key)
    if (raw === null) return { state: createEmpty(), shouldMirror: false, source: 'empty' }
    return { state: migrateState(JSON.parse(raw)), shouldMirror: true, source: 'stored' }
  } catch {
    return { state: createEmpty(), shouldMirror: false, source: 'invalid' }
  }
}
