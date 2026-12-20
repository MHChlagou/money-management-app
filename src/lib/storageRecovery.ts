import { parseBackup } from './backup'
import { migrate } from './migrations'
import type { AppState } from './types'

/**
 * Validate and prepare a recovery snapshot without changing the active store.
 */
export const prepareRecoveryState = (snapshotState: unknown): AppState => ({
  ...migrate(parseBackup(snapshotState)),
  onboarded: true,
})

/**
 * Commit a prepared snapshot only after all parsing and migration checks pass.
 * The active store callback is never invoked for malformed recovery data.
 */
export const restoreSnapshot = (
  snapshotState: unknown,
  replace: (state: AppState) => void,
): AppState => {
  const recovered = prepareRecoveryState(snapshotState)
  replace(recovered)
  return recovered
}
