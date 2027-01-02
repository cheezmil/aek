/**
 * Browser reader for the remote Web Search ranking.
 *
 * This module mirrors the host's JSON shape; it deliberately does NOT import
 * from `@cheezmil/aek-websearch` (a client bundle must not value-import host
 * modules). It contains no tier names, no provider-to-tier mapping and no
 * ranks — all of that arrives from `/api/aek/websearch/ranking`, whose data
 * comes from the GitHub-hosted file. When the host reports
 * `classified: false`, the panel keeps the last classified board on screen
 * (stale) instead of collapsing the layout.
 *
 * Q round (2026-11-12): the board is INTERVAL-driven, not visit-driven. A
 * module-level cache renders the last snapshot instantly on panel remount
 * (no re-request, no layout shift, no skeleton flash), a background timer
 * re-reads only after the configured TTL (default 24 h, the Web Search
 * plugin setting), and the sidebar refresh button forces a fresh read via
 * `force=1`.
 *
 * V round (2026-11-13): the cache only ever stores CLASSIFIED snapshots. A
 * failed or unclassified read never clobbers the last good board — the
 * panel keeps its grouped shape, shows a stale notice, and self-heals the
 * moment a read succeeds again (background sweep or manual force).
 *
 * Y round (2026-11-14): a FAILED refresh is reported honestly — the host's
 * `refreshFailed` marker (retry backoff, never "in progress") surfaces as a
 * distinct notice, the sweep retries failed boards on the backoff clock, and
 * `enabled: false` (the "不进行任何排行分类" setting) disables every read.
 *
 * @module @cheezmil/aek-home/src/client/useWebsearchRanking
 */
import { useCallback, useEffect, useState } from 'react'

/** The host route that serves the remote ranking. */
export const RANKING_API = '/api/aek/websearch/ranking'

/** The mandatory, exclusive first-level choice. */
export type FreeFilter = 'yes' | 'no'

/** The filter sent to the host. */
export interface RankingFilter {
  /** `yes` = has a free tier; `no` = everything else, including unverified. */
  free: FreeFilter
  /** Second-level multi-select (OR semantics on the host). */
  phone: boolean
  /** Second-level multi-select (OR semantics on the host). */
  card: boolean
}

/** One bilingual group label, straight from the remote data file. */
export interface TierLabel { zh: string; en: string }

/** One of the six groups. */
export interface RankingGroup {
  id: string
  position: number
  label: TierLabel
  catchAll: boolean
  kinds: string[]
  /** Original in-tier rank per kind (filtering never renumbers the board). */
  ranks: Record<string, number>
}

/** One provider's remote metadata. `null` means "not verified". */
export interface ProviderMeta {
  kind: string
  tier?: string
  rank?: number
  freeTier: boolean | null
  phone: boolean | null
  card: boolean | null
  note: string
  verifiedAt: string | null
  source: string | null
}

/** The host snapshot. `classified: false` means "do not group anything". */
export interface RankingSnapshot {
  ok: boolean
  classified: boolean
  reason: string
  message: string
  url: string
  fetchedAt: string
  updatedAt: string
  filter: RankingFilter
  groups: RankingGroup[]
  /** ALL provider metadata, including rows hidden by the filter. */
  providers: ProviderMeta[]
  totalVisible: number
  /**
   * W round: true when the host served this board from its (or the
   * on-disk) cache because the TTL has passed, and a background refresh is
   * in flight. The board is shown INSTANTLY — the chip in the panel is the
   * only freshness hint; no blocking wait on the panel's first paint.
   */
  stale?: boolean
  /**
   * Y round: the visible board is the last successful one, but the most
   * recent refresh attempt failed and the host's retry backoff has not
   * elapsed. The panel shows an honest "refresh failed" notice instead of a
   * permanent "updating in the background" chip.
   */
  refreshFailed?: { reason: string; message: string; at: string }
}

/** Live ranking state exposed to the Web Search panel. */
interface RankingState {
  /**
   * The last CLASSIFIED snapshot for this filter, or `undefined` when no
   * read has ever succeeded. Failed / unclassified reads never replace it
   * (V round), so the visible board keeps its grouped shape.
   */
  snapshot: RankingSnapshot | undefined
  /** True while a read is in flight. */
  loading: boolean
  /**
   * The reason the latest read failed or reported no classification
   * (transport error OR host-side `classified: false`). `undefined` while
   * the visible board is fresh.
   */
  error: string | undefined
  /**
   * Y round: set while the visible (classified) board is served from cache
   * after a FAILED refresh attempt inside the host's retry backoff. The
   * panel renders the last good board PLUS this honest notice; the background
   * sweep re-attempts after {@link RANKING_REFRESH_BACKOFF_MS}.
   */
  refreshFailed: RankingSnapshot['refreshFailed']
  /** Force a fresh read. */
  refresh: () => void
}

/** Options controlling one read of the ranking board. */
interface RankingReadOptions {
  /** Refresh interval in hours (the Web Search plugin setting, default 24). */
  ttlHours?: number | undefined
  /** Manual refresh: bypass the host cache entirely. */
  force?: boolean | undefined
  /**
   * The external force signal (the sidebar refresh button, or the panel's
   * own refresh). `> 0` forces a fresh read on that tick.
   */
  forceSignal?: number | undefined
  /**
   * Y round: `false` disables the ranking entirely (the Web Search setting
   * "不进行任何排行分类"): no request on mount, no background sweep, no
   * forced reads. Flipping back to `true` restores the module cache
   * instantly.
   */
  enabled?: boolean | undefined
}

/** @param filter - the filter to send. @param options - TTL / force. @returns the request URL. */
function rankingQuery(filter: RankingFilter, options: RankingReadOptions = {}): string {
  const query = new URLSearchParams({ free: filter.free })
  if (filter.phone) query.set('phone', '1')
  if (filter.card) query.set('card', '1')
  if (options.ttlHours !== undefined) query.set('ttl', String(options.ttlHours))
  if (options.force === true) query.set('force', '1')
  return `${RANKING_API}?${query.toString()}`
}

/**
 * Module-level ranking cache (Q round): switching away from the Web Search
 * page remounts the panel, and every remount used to re-request the board —
 * which, after the host's 5-minute TTL, re-fetched GitHub every visit. The
 * board is interval-driven now: the cached snapshot renders instantly on
 * remount, and a background timer re-reads only once the TTL passes.
 */
interface CacheEntry {
  snapshot: RankingSnapshot
  /** When THIS client read succeeded (ms), not the host fetch time. */
  readAtMs: number
  /** Y round: a classified board whose refresh just failed (host backoff). */
  refreshFailed?: RankingSnapshot['refreshFailed']
}
const rankingCache = new Map<string, CacheEntry>()
/** Key: the same filter values two mounts share. */
function cacheKey(filter: RankingFilter): string {
  return `${filter.free}:${filter.phone ? 1 : 0}:${filter.card ? 1 : 0}`
}
/** The interval a background re-read is allowed to idle before it runs. */
const STALENESS_CHECK_MS = 60_000

/** @param cause - unknown thrown value. @returns a displayable message. */
function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

/** Default refresh interval in hours (the Web Search plugin setting default). */
export const RANKING_TTL_DEFAULT_HOURS = 24

/** B round: in-flight prefetch keys (dedupe overlapping warm-up reads). */
const prefetching = new Set<string>()

/**
 * Y round: mirrors the host's `RANKING_REFRESH_BACKOFF_MS` — after a refresh
 * attempt FAILED, both sides retry at most once per this window. The sweep
 * uses it to decide when a `refreshFailed` board gets another silent forced
 * read, so a dead network self-heals while the panel is open.
 */
export const RANKING_REFRESH_BACKOFF_MS = 30 * 60 * 1000
