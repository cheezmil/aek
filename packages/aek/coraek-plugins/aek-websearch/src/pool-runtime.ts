/**
 * `PoolRuntime`: the host search runtime's bridge to the encrypted key pools.
 *
 * X2 (2026-12-13): before this module the host `AggregatedSearchProvider`
 * resolved keys ONLY from the kind's single credential (a `,`-joined pool in
 * the credential store). Keys managed in the CONSOLE's key pool (the
 * per-provider `.db` files) were invisible to the runtime: an out-of-quota
 * key kept being tried forever, never got auto-disabled, and the console
 * showed no sign that anything was wrong. Now the runtime
 * - rotates the pool's USABLE keys (enabled, outside a transient cooldown)
 *   ahead of the credential's keys, deduplicated by literal;
 * - feeds every attempt outcome back into the pool: 401/403 → auto-disable
 *   `invalid`, 402/432 → auto-disable `balance`, anything else → a backoff
 *   cooldown — the same classification the search CLI applies.
 *
 * All pool bookkeeping is best-effort and never throws into the search walk:
 * a broken pool DB must degrade to credential-only rotation, not to a
 * search outage.
 *
 * @module aek-websearch/pool-runtime
 */

import { KeyPool } from './key-pool.ts'

/** One usable pool key: its real row id plus the in-memory literal. */
export interface PoolKeyRef {
  /** Real row id (the `keys` primary key, never `status()`'s 0-based form). */
  id: number
  /** The decrypted literal; lives only as long as one search walk. */
  value: string
}

/** One host attempt's outcome, as the pool understands it. */
export type PoolOutcome = 'success' | 'failure'

/**
 * Per-kind key-pool handles for the host runtime. Lazily created, shared by
 * every search and every outcome report of one host process.
 */
export class PoolRuntime {
  private readonly pools = new Map<string, KeyPool>()

  /** @param kind - provider kind. @returns that kind's pool handle. */
  private poolOf(kind: string): KeyPool {
    let pool = this.pools.get(kind)
    if (pool === undefined) {
      pool = new KeyPool(kind)
      this.pools.set(kind, pool)
    }
    return pool
  }

  /**
   * The usable keys of one provider's pool: enabled and not cooling down.
   * @param kind - provider kind.
   * @returns usable id + literal pairs; `[]` when the pool is absent or all
   *   its keys are parked — never a throw.
   */
  keysOf(kind: string): PoolKeyRef[] {
    try {
      return this.poolOf(kind).poolKeys()
    } catch {
      return []
    }
  }

  /**
   * Feed one attempt outcome back into the pool. The HTTP status decides the
   * classification, mirroring the search CLI: 401/403 are permanent
   * (`invalid` → auto-disabled), 402/432 are out-of-quota (`balance` →
   * auto-disabled), and every other status (including timeouts and no
   * status) is transient (backoff cooldown, the key stays enabled).
   *
   * @param kind - provider kind.
   * @param id - the pool row id the attempt used.
   * @param outcome - success clears transient state; failure classifies.
   * @param httpStatus - the upstream HTTP status, when the attempt reached one.
   */
  reportOutcome(kind: string, id: number, outcome: PoolOutcome, httpStatus?: number): void {
    try {
      const pool = this.poolOf(kind)
      if (outcome === 'success') {
        pool.reportSuccess(id)
        return
      }
      if (httpStatus === 401 || httpStatus === 403) {
        pool.autoDisable(id, 'invalid')
        return
      }
      if (httpStatus === 402 || httpStatus === 432) {
        pool.autoDisable(id, 'balance')
        return
      }
      pool.noteTransientFailure(id)
    } catch {
      // Pool bookkeeping is best-effort: the outcome is already recorded in
      // the provider's failure summary, and a broken pool must not take the
      // search walk down with it.
    }
  }
}
