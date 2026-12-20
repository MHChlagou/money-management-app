import { parseBackup } from './backup'
import { migrate } from './migrations'
import type { AppState } from './types'

/**
 * Validate and prepare a recovery snapshot without changing the active store.
 * The caller must obtain explicit user confirmation before passing this state to replaceState().
 */
export const prepareRecoveryState = (snapshotState: unknown): AppState => ({
  ...migrate(parseBackup(snapshotState)),
  onboarded: true,
})
