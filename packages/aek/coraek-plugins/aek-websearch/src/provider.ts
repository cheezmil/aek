/**
 * `AggregatedSearchProvider`: one `WebSearchProvider` whose backend is a
 * prioritized queue of upstream entries. Per request it walks enabled entries
 * in configured order; within an entry it first walks the provider's encrypted
 * KEY POOL (usable rows: enabled, outside a transient cooldown) and then the
 * keys parsed from the kind's single credential (a `,`-joined pool, deduped
 * against the pool's literals); the first attempt that returns wins and every
 * failure is recorded, so an all-failed call can report each attempt. Pool
 * outcomes feed back into the pool (401/403 → auto-disable `invalid`,
 * 402/432 → auto-disable `balance`, anything else → backoff cooldown), so an
 * out-of-quota key gets parked instead of being retried forever. Caller
 * cancellation stops the walk immediately; the per-attempt timeout bounds one
 * hung upstream.
 *
 * @module aek-websearch/provider
 */

import { WebError } from '@deepseek-ai/dsh-web'
import type { WebSearchProvider, WebSearchRequest, WebSearchResult } from '@deepseek-ai/dsh-web'
import { ADAPTERS } from './adapters/index.ts'
import { DEFAULT_KEY_REF } from './config.ts'
import { keyRefLabel, parseApiKeys } from './keys.ts'
import type { AggregatedSearchConfig, AttemptFailure, QueueEntry } from './types.ts'

/** Stable id this provider registers under. */
export const AGGREGATED_PROVIDER_ID = 'aggregated'

/** One resolved key of an entry: the literal plus its display reference. */
interface ResolvedKey {
  /** Display reference for logs and failures: `REF`, or `REF#N` in a multi-key pool. */
  ref: string
  /** The secret literal; never logged and never put in an {@link AttemptFailure}. */
  value: string | undefined
  /**
   * X2: set when this key came from the provider's encrypted KEY POOL (not
   * the credential); its real row id, so the attempt's outcome can be fed
   * back into the pool (auto-disable / cooldown / success reset).
   */
  poolId?: number
}

/** The minimal logger face the provider needs (cordis loggers satisfy it). */
export interface ProviderLogger {
  /** Routine attempt outcomes. */
  info: (format: string, ...args: unknown[]) => void
  /** Failed attempts worth operator attention. */
  warn: (format: string, ...args: unknown[]) => void
}

/** Options the plugin's `apply` supplies; both thunks are read per request. */
export interface AggregatedSearchProviderOptions {
  /** The currently authoritative resolved config. */
  config: () => AggregatedSearchConfig
  /** Resolve one credential reference; `undefined` when no layer supplies it. */
  resolveKey: (ref: string) => Promise<string | undefined>
  /**
   * X2: optional bridge to the provider's encrypted KEY POOL. Absent means
   * credential-only rotation (the pre-X2 behaviour). When present, the pool's
   * usable keys are attempted first and every outcome is fed back.
   */
  pool?: {
    /** Usable pool keys for one provider kind (enabled, not cooling down). */
    keysOf: (kind: string) => Array<{ id: number; value: string }>
    /** Feed one attempt's outcome back into the pool (never throws). */
    reportOutcome: (kind: string, id: number, outcome: 'success' | 'failure', httpStatus?: number) => void
  }
  /** Logger for attempt outcomes; secrets never reach it. */
  logger: ProviderLogger
}

/**
 * The queue-backed search provider registered as `ctx.web`'s `aggregated`
 * provider. Config is projected per request, so a committed settings change
 * reaches the next search with no re-registration.
 */
export class AggregatedSearchProvider implements WebSearchProvider {
  readonly id = AGGREGATED_PROVIDER_ID

  /**
   * Rotation cursors keyed by entry signature (kind + endpoint): the
   * resolved-key index the next request for that entry starts at. A signature
   * change (edited endpoint) intentionally resets the rotation.
   */
  private readonly cursors = new Map<string, number>()

  constructor(private readonly options: AggregatedSearchProviderOptions) {}

  /** Cheap local check: at least one enabled entry is configured. */
  available(): boolean {
    return this.options.config().providers.some(entry => entry.enabled)
  }

  /**
   * Run one search through the queue: entries in order, keys in rotation
   * order per entry, first success returned.
   *
   * @param request - the query and optional result limit.
   * @param signal - caller cancellation; aborts the walk immediately.
   * @returns the first successful attempt's normalized result.
   * @throws WebError `WEB_ABORTED` when the caller cancelled, `WEB_PROVIDER_UNAVAILABLE`
   *   when no enabled entry exists, `WEB_PROVIDER_ERROR` with the per-attempt
   *   summary when every attempt failed.
   */
  async search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
    const { providers, attemptTimeoutMs } = this.options.config()
    const entries = providers.filter(entry => entry.enabled)
    if (entries.length === 0) {
      throw new WebError(
        'aggregated search queue is empty: enable or add a provider in Settings → Plugins → Plugin configuration',
        'WEB_PROVIDER_UNAVAILABLE',
      )
    }
    const failures: AttemptFailure[] = []
    for (let position = 0; position < entries.length; position++) {
      const entry = entries[position] as QueueEntry
      const adapter = ADAPTERS[entry.kind]
      // X2: usable pool keys first (rotation + auto-disable semantics), then
      // the credential's keys (deduped against the pool's literals).
      const poolKeys = this.options.pool?.keysOf(entry.kind) ?? []
      const poolLiterals = new Set(poolKeys.map(key => key.value))
      const credentialKeys = await this.resolveCredentialKeys(entry, position, failures, poolLiterals)
      const attempts: ResolvedKey[] = [
        ...poolKeys.map(key => ({ ref: `pool#${key.id}`, value: key.value, poolId: key.id })),
        ...credentialKeys,
      ]
      if (attempts.length === 0) {
        if (adapter.anonymousOk) {
          // An entry with no keys still gets one anonymous attempt when the
          // upstream allows it, mirroring AnySearch semantics.
          attempts.push({ ref: 'anonymous', value: undefined })
        } else {
          failures.push({
            position,
            kind: entry.kind,
            keyRef: 'none',
            reason: 'no usable API key (pool empty or all keys parked, credential empty or unresolved, and the API requires a key)',
          })
          continue
        }
      }
      const ordered = rotation(attempts, this.cursorOf(entry))
      for (const key of ordered) {
        if (signal?.aborted === true) throw callerAborted()
        const outcome = await this.attempt(entry, position, key, adapter, request, signal, attemptTimeoutMs)
        if (outcome === undefined) throw callerAborted()
        if (outcome.ok) {
          if (key.poolId !== undefined) {
            this.options.pool?.reportOutcome(entry.kind, key.poolId, 'success')
          }
          this.advanceCursor(entry, ordered.length)
          this.options.logger.info(
            'aggregated search: query served by %s via %s (position %d)',
            entry.kind, key.ref, position + 1,
          )
          return outcome.result
        }
        if (key.poolId !== undefined) {
          this.options.pool?.reportOutcome(
            entry.kind,
            key.poolId,
            'failure',
            httpStatusOf(outcome.failure.reason),
          )
        }
        failures.push(outcome.failure)
      }
    }
    const summary = failures.map(failure => describeFailure(failure)).join('; ')
    throw new WebError(
      `aggregated search: all ${String(failures.length)} attempts failed — ${summary}`,
      'WEB_PROVIDER_ERROR',
    )
  }

  /**
   * Resolve an entry's CREDENTIAL key pool: read the kind's single fixed
   * credential and split its `,`-joined value into key literals. A
   * missing/empty credential is not recorded here — the caller records the
   * all-out failure only when the credential AND the pool both resolve to
   * nothing (the entry may still proceed anonymously when the adapter
   * allows it). Literals the encrypted pool already carries are dropped:
   * they are attempted through the pool row instead.
   */
  private async resolveCredentialKeys(
    entry: QueueEntry,
    position: number,
    failures: AttemptFailure[],
    poolLiterals: ReadonlySet<string>,
  ): Promise<ResolvedKey[]> {
    const ref = DEFAULT_KEY_REF[entry.kind]
    let value: string | undefined
    try {
      value = await this.options.resolveKey(ref)
    } catch (error: unknown) {
      failures.push({
        position,
        kind: entry.kind,
        keyRef: ref,
        reason: `credential resolution failed: ${String(error instanceof Error ? error.message : error)}`,
      })
      return []
    }
    const literals = (value === undefined ? [] : parseApiKeys(value))
      .filter(literal => !poolLiterals.has(literal))
    if (literals.length === 0) {
      this.options.logger.info('aggregated search: credential %s resolved to nothing usable', ref)
    }
    return literals.map((literal, index) => ({ ref: keyRefLabel(ref, index, literals.length), value: literal }))
  }

  /**
   * Run one attempt under its own timeout budget. A caller abort propagates
   * (the walk stops — `undefined`); every other failure is returned for
   * recording.
   */
  private async attempt(
    entry: QueueEntry,
    position: number,
    key: ResolvedKey,
    adapter: (typeof ADAPTERS)[QueueEntry['kind']],
    request: WebSearchRequest,
    signal: AbortSignal | undefined,
    attemptTimeoutMs: number,
  ): Promise<
    | { ok: true; result: WebSearchResult }
    | { ok: false; failure: AttemptFailure }
    | undefined
  > {
    const timeout = new AbortController()
    const timer = setTimeout(() => {
      timeout.abort(new DOMException('aggregated search attempt timed out', 'TimeoutError'))
    }, attemptTimeoutMs)
    const attemptSignal = signal === undefined ? timeout.signal : AbortSignal.any([signal, timeout.signal])
    const baseURL = entry.baseURL ?? adapter.defaultBaseURL
    const startedAt = Date.now()
    try {
      const result = await adapter.search(request.query, request.maxResults, key.value, baseURL, attemptSignal)
      return { ok: true, result }
    } catch (error: unknown) {
      if (signal?.aborted === true) return undefined
      const reason = timeout.signal.aborted
        ? `attempt timed out after ${String(attemptTimeoutMs)} ms`
        : error instanceof WebError ? error.message : String(error)
      this.options.logger.warn(
        'aggregated search: %s attempt via %s failed in %d ms: %s',
        entry.kind, key.ref, Date.now() - startedAt, reason,
      )
      return {
        ok: false,
        failure: { position, kind: entry.kind, keyRef: key.ref, reason },
      }
    } finally {
      clearTimeout(timer)
    }
  }

  /** The rotation-start cursor stored for one entry signature. */
  private cursorOf(entry: QueueEntry): number {
    return this.cursors.get(signatureOf(entry)) ?? 0
  }

  /** Advance one entry's rotation cursor by one request. */
  private advanceCursor(entry: QueueEntry, length: number): void {
    if (length <= 1) return
    const signature = signatureOf(entry)
    this.cursors.set(signature, (((this.cursors.get(signature) ?? 0) + 1) % length))
  }
}

/**
 * Reorder one key list so it starts at `cursor` and wraps once — the
 * round-robin attempt order for one entry.
 *
 * @param keys - the resolved keys in stored order.
 * @param cursor - the rotation start index.
 * @returns the keys in attempt order.
 */
export function rotation<T>(items: readonly T[], cursor: number): T[] {
  if (items.length <= 1) return [...items]
  const start = ((cursor % items.length) + items.length) % items.length
  return [...items.slice(start), ...items.slice(0, start)]
}

/** The stable identity of one queue entry: kind and endpoint. */
function signatureOf(entry: QueueEntry): string {
  return [entry.kind, entry.baseURL ?? ''].join('|')
}

/** One failure as the summary renders it. */
function describeFailure(failure: AttemptFailure): string {
  return `[${String(failure.position + 1)}] ${failure.kind}/${failure.keyRef}: ${failure.reason}`
}

/**
 * X2: recover the upstream HTTP status embedded in a failed attempt's reason.
 * The shared `jsonRequest` puts it in the WebError message as `HTTP <n>`;
 * timeouts and network failures carry no status, so they classify as
 * transient (backoff) on the pool side.
 * @param reason - the failure reason text (already secret-free).
 * @returns the HTTP status, or `undefined` when the attempt never reached one.
 */
function httpStatusOf(reason: string): number | undefined {
  const match = /\bHTTP (\d{3})\b/.exec(reason)
  return match === null ? undefined : Number(match[1])
}

/** The `WEB_ABORTED` error for caller cancellation. */
function callerAborted(): WebError {
  return new WebError('aggregated search aborted', 'WEB_ABORTED')
}
