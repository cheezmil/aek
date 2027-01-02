/**
 * Key-pool CRUD for the Web Search page.
 *
 * The encrypted pool lives on the host; this hook only ever sends a literal
 * on a create/update request and only ever receives masked tags back — except
 * for explicit, user-initiated operations (C4 / R3 / R4): `reveal(id)`,
 * `revealAll()` and the copy button fetch plaintext on purpose. No plaintext
 * is stored in React state by this hook, and error messages never echo the
 * submitted value.
 *
 * R6: deletion is a soft delete. The same snapshot also carries the recycle
 * bin and the host-owned retention window, so the UI never hardcodes 7 days.
 *
 * @module @cheezmil/aek-home/src/client/useKeyPool
 */
import { useCallback, useEffect, useState } from 'react'

/** The host route serving masked key rows. */
export const KEYS_API = '/api/aek/websearch/keys'

/** The host route for explicit plaintext reveals (C4, R3, R4). */
export const KEYS_REVEAL_API = `${KEYS_API}/reveal`

/** The host route for restore / permanent purge (R6). */
export const KEYS_RECYCLE_API = `${KEYS_API}/recycle`

/** Why a key is disabled (R1). */
export type DisableReason = 'manual' | 'balance' | 'invalid' | 'auto'

/** One masked key row. */
export interface KeyPoolEntry {
  /** Real row id in the encrypted pool. */
  id: number
  /** Masked display tag. */
  masked: string
  /** Whether the key is disabled. */
  disabled: boolean
  /** Recorded failure count. */
  failures: number
  /** Why it is disabled; absent while enabled. */
  disabledReason?: DisableReason
}

/** One masked row in the recycle bin. */
export interface RecycleEntry {
  /** Row id inside the recycle bin. */
  id: number
  /** Masked display tag. */
  masked: string
  /** The id it had before deletion. */
  originId: number
  /** Epoch ms of the soft delete. */
  deletedAt: number
  /** Epoch ms of the automatic purge. */
  purgeAt: number
  /** Reason carried over at deletion time. */
  disabledReason: DisableReason
}

/** A key-pool response. */
interface KeyPoolSnapshot {
  /** Provider kind. */
  kind: string
  /** Masked live rows. */
  entries: KeyPoolEntry[]
  /** Masked recycled rows. */
  recycle: RecycleEntry[]
  /** Host-owned retention window in days. */
  retentionDays: number
}

/** Live key-pool state and actions. */
interface KeyPoolState {
  /** Rows, `undefined` while loading or when no provider is selected. */
  entries: KeyPoolEntry[] | undefined
  /** Soft-deleted rows. */
  recycle: RecycleEntry[]
  /** Retention window from the host preference. */
  retentionDays: number
  /** Last error message. */
  error: string | undefined
  /** Whether a write is in flight. */
  pending: boolean
  /** Re-read the pool. */
  refresh: () => void
  /** Append one key. */
  add: (key: string) => void
  /** Append several newline-separated keys in one request. */
  addMany: (keys: string[]) => void
  /** Replace one key's literal. */
  update: (id: number, key: string) => void
  /** Soft-delete one key into the recycle bin. */
  remove: (id: number) => void
  /**
   * Bulk soft-delete: the host compares the literals against the pool and
   * moves every matching row into the recycle bin; unmatched literals are
   * ignored (one request, one transaction).
   */
  removeMany: (keys: string[]) => void
  /** Enable or disable one key (records the manual reason). */
  setDisabled: (id: number, disabled: boolean) => void
  /** Restore one recycled key. */
  restore: (recycleId: number) => void
  /** Permanently delete one recycled key. */
  purge: (recycleId: number) => void
  /**
   * Explicitly reveal ONE row's plaintext literal (C4). Only called when the
   * user clicks "show" or "copy" on that exact row; the result is a one-shot
   * value, never cached by this hook.
   * @param id - real row id.
   * @returns the literal, or `undefined` when the host has no such row.
   */
  reveal: (id: number) => Promise<string | undefined>
  /**
   * R3: explicit "reveal all" from the eye-all button. Same security boundary.
   * @returns id + literal for every live row.
   */
  revealAll: () => Promise<Array<{ id: number; plain: string }>>
}

/** @param cause - unknown thrown value. @returns a displayable message. */
function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
