type WritableStorage = Pick<Storage, 'setItem'>
type PersistentStorage = Pick<StorageManager, 'persist'>

/** Persist a complete state snapshot; quota and serialization failures are reported without throwing. */
export const saveLocalState = (
  getStorage: () => WritableStorage,
  key: string,
  state: unknown,
): boolean => {
  try {
    getStorage().setItem(key, JSON.stringify(state))
    return true
  } catch {
    return false
  }
}

/** Best-effort request: browsers may deny persistence or not implement the Storage API. */
export const requestPersistentStorage = async (
  storage: PersistentStorage | undefined = typeof navigator !== 'undefined' ? navigator.storage : undefined,
): Promise<boolean> => {
  if (!storage?.persist) return false
  try {
    return await storage.persist()
  } catch {
    return false
  }
}
