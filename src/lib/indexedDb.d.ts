import type { AppState } from './types'

export interface IndexedDbEnvelope {
  format: 'monthly-money-indexeddb'
  version: 1
  savedAt: string
  state: AppState
}

export function createIndexedDbEnvelope(state: AppState, savedAt?: string): IndexedDbEnvelope
export function isIndexedDbEnvelope(value: unknown): value is IndexedDbEnvelope
export function mirrorStateToIndexedDB(state: AppState, factory?: IDBFactory): Promise<boolean>

export function readIndexedDbSnapshot(factory?: IDBFactory): Promise<IndexedDbEnvelope | null>
