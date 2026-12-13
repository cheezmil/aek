/**
 * The web-search management panel (house-style motion layer, 2026-12-12).
 *
 * R1–R7 / R24 (2026-11-09) — the data rules are UNCHANGED by this rewrite:
 * - R7  a search box at the TOP filters providers and (inside an open pool)
 *       key rows, and highlights the matched text. Clearing restores all.
 * - R2  the add form is a tall <textarea>: one API key per line, imported in
 *       ONE host request.
 * - R3  an eye-all button reveals / hides every row at once.
 * - R4  every row has a copy button EVEN WHILE MASKED. It resolves the
 *       literal through the same explicit reveal channel on click and writes
 *       it straight to the clipboard — the value is never rendered.
 * - R5  deletion opens an in-app confirmation dialog naming the target;
 *       cancel performs no write at all.
 * - R1  a disabled row states WHY (`manual` / `balance` / `invalid` / `auto`).
 * - R6  deletion is a soft delete; the recycle bin supports restore and
 *       permanent purge, with the host-supplied retention window.
 * - R24 every collection here is an unordered `<ul>/<li>`; no tables, no <ol>.
 *
 * Security boundary (C4 + rule 13): the list shows masked tags only. A
 * plaintext literal is fetched ONLY when the user clicks an eye or a copy
 * button (`POST /api/aek/websearch/keys/reveal`). The agent never calls it.
 *
 * Presentation layer (2026-12-12, house-style rewrite, flat-sheet round):
 * the page speaks the skill-manager library face — a quiet glyph-tile
 * header, a beUI Card-wrapped hairline KPI band, a QUIET frosted search /
 * filter strip (no boxed card — the user's ruling) and the whole ranked
 * board as ONE bordered sheet with tier section-header rows (no per-tier
 * card boxes). Every control comes from the component library
 * (beUI `Card` / `AnimatedBadge` / `Button` / `Alert` / `Switch` /
 * `StatefulButton` / `Loader` + the house widgets `ViewHeader` / `StatCell`
 * / `StatusCell` / `FilterPill`). The DATA FLOW (useKeyPool /
 * useWebsearchRanking / useWebsearchStatus / usePref) and every i18n key
 * are untouched. The full six-tier ladder ALWAYS renders — empty tiers get
 * a quiet placeholder row, never dropped (the user's ruling).
 *
 * @module @cheezmil/aek-websearch/web/src/pages/websearch/panel
 */
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react'
import { useEffect, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import { EASE_OUT, SPRING_LAYOUT, SPRING_PANEL, SPRING_SWAP } from '../../lib/ease'
import { Icon } from '../../Icons.tsx'
import { useI18n } from '../../i18n.tsx'
import { formatDisplayPath, parsePathStyle } from '../../paths.ts'
import { cn } from '@/lib/utils'
import { Button } from '@/components/beui/button'
import { StatefulButton } from '@/components/beui/stateful-button'
import { Switch } from '@/components/beui/switch'
import { Alert, AlertContent, AlertDescription, AlertIcon, AlertTitle } from '@/components/beui/alert'
import { Loader } from '@/components/beui/loader'
import { Card, CardContent } from '@/components/beui/card'
import { Input } from '@/components/ui/input'
import { AnimatedBadge, type AnimatedBadgeStatus } from '@/components/beui/animated-badge'
import { CopyButton, FilterPill, StatCell, StatusCell, ViewHeader } from '../../ui-kit.tsx'
import { PREF_KEYS, oneOf, parseBoolean, usePref } from '../../preferences.tsx'
import { useWebsearchRanking } from '../../hooks/useWebsearchRanking.ts'
import type { FreeFilter, ProviderMeta } from '../../hooks/useWebsearchRanking.ts'
import { useKeyPool } from '../../hooks/useKeyPool.ts'
import type { DisableReason, KeyPoolEntry, KeyPoolState, RecycleEntry } from '../../hooks/useKeyPool.ts'
import type { ProviderStatus, WebsearchState } from '../../hooks/useWebsearchStatus.ts'
import type { ConsoleFactsState } from '../../useConsoleFacts.ts'

/* Console display-surface class strings. Every CONTROL comes from the beUI
   kit; only quiet display surfaces keep hand-written strings. */
const MARK = 'px-0.25 bg-amber-200 text-inherit rounded-3xs'
const FILTER_LABEL = 'shrink-0 grow-0 min-w-16 text-2xs font-medium text-muted-foreground'
const FILTER_HINT = 'text-2xs leading-[1.5] text-muted-foreground'
const NOTE = 'flex gap-3 p-3.5 border border-dashed border-input rounded-xl bg-surface-subtle text-text-secondary text-2xs leading-[1.5]'
const NOTE_ICON = 'shrink-0 grow-0 text-primary'
const CODE = 'px-1.5 py-0.5 border border-border rounded-md bg-surface-subtle font-mono text-2xs text-text-secondary break-all'
const LOADING_STATE = 'flex min-h-24 items-center justify-center gap-2 rounded-xl border border-dashed border-border text-text-muted text-xs-plus'
const EMPTY_STATE = LOADING_STATE
const COUNT_CHIP = 'inline-flex items-center p-0.5 px-2.25 rounded-full text-2xs font-semibold tabular-nums border border-border bg-surface-subtle text-text-secondary'
const CHIP_OFF = 'border-border bg-surface-subtle text-text-muted'
/** X2: amber chip marking a provider with keys auto-parked by the upstream. */
const PARKED_CHIP = 'border-amber-300 bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300'
/** beUI ghost icon, active (reveal-all on). */
const REVEAL_ALL_ON = 'border border-accent-border bg-accent-soft text-accent-ink'
const SKEL = 'aek-skeleton'
/** Tier section-header row inside the single ranked sheet (flat-sheet round). */
const TIER_HEADER = 'flex items-center gap-2 border-b border-border bg-surface-subtle/60 px-4 py-2'
const TIER_TITLE = 'm-0 text-xs font-semibold text-text'
/** Quiet placeholder row inside an empty tier (ladder stays intact). */
const TIER_EMPTY = 'px-4 py-2 text-2xs leading-[1.5] text-muted-foreground'
/**
 * One-tier hairline KPI band: a single bordered grid whose 1px gaps read as
 * dividers (the skill-manager Overview-band pattern minus the second,
 * nested border). No shadow, quiet. (m01192 round: the old box-in-a-box
 * `p-3.5 shadow-sm` wrapper looked heavy next to the tier cards.)
 */
const KPI_GRID = 'grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border/50 sm:grid-cols-4'
const RANK_CHIP = 'mr-1.5 text-2xs font-semibold text-primary tabular-nums'
const UNKNOWN_CHIP = 'shrink-0 grow-0 p-0.5 px-2 border border-border rounded-full bg-surface-subtle text-text-muted text-2xs'
const PROVIDER_LIST = 'flex flex-col gap-0 m-0 p-0'
/** Flat hairline row inside ONE tier card (no nested card borders, m01192 round). */
const PROVIDER_ROW = 'flex cursor-pointer items-center gap-3 px-4 py-2.5 transition-colors hover:bg-surface-hover'
const PROVIDER_ROW_OPEN = 'bg-surface-subtle/50'
/** The expanded key pool: a quiet tinted section under its row. */
const POOL_SECTION = 'border-t border-border/70 bg-surface-subtle/40 px-4 py-3'
/** One bordered sheet of rows — the no-ranking list AND the ranked board
    (flat-sheet round: the tiers live as section rows inside this sheet). */
const FLAT_LIST = 'overflow-hidden rounded-2xl border border-border bg-background'
/** House glyph tile (skill-manager icon language). */
const PROVIDER_TILE = 'inline-flex size-8 shrink-0 grow-0 items-center justify-center rounded-md bg-accent-soft text-accent-ink'
const PROVIDER_NAME = 'text-sm font-semibold text-text'
const PROVIDER_META = 'text-2xs text-text-muted'
const KEY_ICON_BUTTON = 'h-7 w-7'
/** beUI danger hover tone for destructive key actions. */
const KEY_DANGER_HOVER = 'hover:text-danger hover:border-danger-border hover:bg-danger-soft'
const KEY_ROW = 'flex items-center gap-3 flex-wrap p-2.5 border border-border/70 rounded-lg bg-background'
const KEY_ROW_MAIN = 'flex items-center gap-1.5 grow shrink basis-65 min-w-0'
const KEY_ROW_STATE = 'flex items-center gap-1.5 flex-wrap'
const KEY_ROW_ACTIONS = 'shrink-0 grow-0'
const KEY_EDIT_INPUT = 'w-full min-w-35 h-9 px-2.5 text-text bg-transparent border border-input rounded-lg text-xs-plus outline-none focus:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
const KEY_MASKED = 'text-text-secondary font-mono text-xs-plus'
const KEY_ACTIONS = 'flex items-center gap-1.5 m-0 p-0'
const KEY_LIST = 'mt-3 flex flex-col gap-2 m-0 p-0'
const KEY_BATCH_BAR = 'mt-2 flex items-center justify-end gap-2'
const KEY_BATCH_INPUT = 'w-full min-h-27 p-2.5 resize-y rounded-lg border border-input bg-transparent text-text font-mono text-xs-plus leading-[1.5] box-border outline-none focus:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
const KEY_BATCH_COUNT = 'text-text-muted text-xs'
const KEY_PLAIN = 'text-text font-mono text-xs-plus break-all'
const REASON_TAG = 'p-0.5 px-2 border border-danger-border rounded-full bg-danger-soft text-danger text-2xs'
const RECYCLE_HEAD = 'flex items-center gap-2'
const RECYCLE_TITLE = 'm-0 text-xs-plus font-semibold text-text'
const RECYCLE_COUNT = 'min-w-5 p-0.5 px-1.5 rounded-full bg-surface-hover text-text-secondary text-2xs text-center'
const RECYCLE_HINT = 'mb-3 text-text-muted text-2xs'
const RECYCLE_LIST = 'flex flex-col gap-2 m-0 p-0'
const RECYCLE_META = 'grow shrink flex-col gap-0.5 text-text-muted text-2xs m-0 p-0'
const MODAL_BACKDROP = 'fixed inset-0 z-60 flex items-center justify-center p-5 bg-black/40 backdrop-blur-sm'
const MODAL_CARD = 'w-105 max-w-full p-5 border border-border rounded-xl bg-card shadow-lg'
const MODAL_TITLE = 'mb-2 text-sm-plus font-bold text-text'
const MODAL_TEXT = 'mb-2 text-text-secondary text-xs-plus leading-[1.5]'
const MODAL_TARGET = 'mb-4 p-2 px-2.5 rounded-md bg-surface-subtle text-text-secondary font-mono text-xs break-all'
const MODAL_ACTIONS = 'flex justify-end gap-2'
/** beUI primary painted as the console danger colour. */
const DANGER_SOLID = 'border-danger bg-danger text-inverse hover:bg-danger/90 hover:border-danger'

/** The two legal first-level values, shared by the preference parser. */
const FREE_TIER_VALUES: readonly FreeFilter[] = ['yes', 'no']
const parseFreeTier = oneOf(FREE_TIER_VALUES)

/**
 * Parse + clamp the ranking TTL setting (hours, 1–168).
 * @param raw - untrusted host value. @returns a valid hour count, or undefined.
 */
function parseTtlHours(raw: unknown): number | undefined {
  const numeric = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(numeric)) return undefined
  return Math.min(168, Math.max(1, Math.round(numeric)))
}

/** Props for {@link WebSearchPanel}. */
export interface WebSearchPanelProps {
  /** Shared live host state. */
  state: WebsearchState
  /**
   * Q round: how many sidebar "refresh this page" clicks are pending.
   * `> 0` forces a fresh status read AND a forced ranking re-fetch.
   */
  refreshSignal: number
  /** Host facts (home dir + platform) for the path display-style setting. */
  facts: ConsoleFactsState
}

/** One pending confirmation (single soft delete, bulk delete, or permanent purge). */
type Confirmation =
  | {
    /** Which write the dialog would perform. */
    kind: 'delete' | 'purge'
    /** Row id (live key id or recycle id). */
    id: number
    /** Masked tag shown in the dialog. */
    masked: string
  }
  | {
    kind: 'deleteMany'
    /** Literals to compare against the pool; sent to the host, never rendered. */
    keys: string[]
    /** Client-masked display previews for the dialog. */
    maskedPreview: string[]
  }

/**
 * Client-side display mask (first 4 … last 4) used ONLY for the bulk-delete
 * confirmation preview. The host masks every row in its responses; this
 * helper is for showing the user's own input back to them and never touches
 * the network.
 * @param key - the literal from the batch box.
 * @returns the display tag.
 */
function maskLocal(key: string): string {
  return key.length <= 8 ? '****' : `${key.slice(0, 4)}…${key.slice(-4)}`
}

/**
 * The stat-band status: one beUI AnimatedBadge tone + text for the whole
 * panel, derived from the host state (disabled > error > flat > refresh-
 * failed > stale > loading > healthy).
 * @param state - shared host state.
 * @param ranking - the ranking hook result.
 * @param noRanking - the "不进行任何排行分类" setting.
 * @param t - translation function.
 * @returns the badge status + label key text.
 */
function panelStatus(
  state: WebsearchState,
  ranking: { error?: string; refreshFailed?: { reason: string; date?: string } },
  noRanking: boolean,
  classified: boolean,
  t: (key: string) => string,
): { status: AnimatedBadgeStatus; text: string } {
  if (state.disabled) return { status: 'neutral', text: t('websearch.status.disabled') }
  if (state.error !== undefined) return { status: 'danger', text: t('websearch.status.failed') }
  if (state.status === undefined) return { status: 'loading', text: t('websearch.status.loading') }
  if (noRanking) return { status: 'neutral', text: t('websearch.status.flat') }
  if (classified && ranking.refreshFailed !== undefined) return { status: 'danger', text: t('websearch.status.refreshFailed') }
  if (classified && ranking.error !== undefined) return { status: 'warning', text: t('websearch.status.stale') }
  return { status: 'success', text: t('websearch.status.healthy') }
}

/**
 * Render the provider list with the per-provider key accordion.
 * @param props - shared host state.
 * @returns the panel.
 */
export function WebSearchPanel({ state, refreshSignal, facts }: WebSearchPanelProps) {
  const { t, tf, locale } = useI18n()
  const { status, disabled, error, pending, refresh, toggle } = state
  const loading = status === undefined && error === undefined && !disabled

  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  // C4: only ONE provider's pool is open at a time; `undefined` = all closed.
  const [expanded, setExpanded] = useState<string | undefined>(undefined)
  const pool = useKeyPool(expanded)

  // Level 1 is mandatory and exclusive ("yes" by default); level 2 is a
  // multi-select. All three live in the host data root, never localStorage.
  const [freeTier, setFreeTier] = usePref<FreeFilter>(PREF_KEYS.websearchFreeTier, 'yes', parseFreeTier)
  const [reqPhone, setReqPhone] = usePref(PREF_KEYS.websearchPhone, false, parseBoolean)
  const [reqCard, setReqCard] = usePref(PREF_KEYS.websearchCard, false, parseBoolean)
  const [filtersOpen, setFiltersOpen] = useState(true)
  // Q round: the refresh interval is a user setting (default 24 h), and the
  // sidebar refresh icon forces a fresh read (`force=1` bypasses caches).
  const [rankingTtlHours] = usePref(PREF_KEYS.websearchRankingTtlHours, 24, parseTtlHours)
  // Y round: the "不进行任何排行分类" switch — when on, the panel shows a flat
  // provider list and the ranking hook performs NO reads at all (the host
  // cache is kept, so switching back restores the board instantly).
  const [noRanking] = usePref(PREF_KEYS.websearchNoRanking, false, parseBoolean)
  const [pathStyle] = usePref(PREF_KEYS.pathStyle, 'abbreviated', parsePathStyle)
  const ranking = useWebsearchRanking(
    { free: freeTier, phone: reqPhone, card: reqCard },
    { ttlHours: rankingTtlHours, forceSignal: refreshSignal, enabled: !noRanking },
  )

  // Sidebar-row refresh (Q round): re-read the status; the ranking part is
  // driven by the force signal above.
  useEffect(() => {
    if (refreshSignal > 0) refresh()
  }, [refreshSignal, refresh])

  // Explicitly revealed rows: id → literal. Reset whenever the accordion
  // changes target so nothing lingers across providers.
  const [revealed, setRevealed] = useState<Record<number, string>>({})
  const [allRevealed, setAllRevealed] = useState(false)
  // Multi-line add / inline-edit state (scoped to the expanded provider).
  const [newKeys, setNewKeys] = useState('')
  const [editingId, setEditingId] = useState<number | undefined>(undefined)
  const [editValue, setEditValue] = useState('')
  const [revealError, setRevealError] = useState<string | undefined>(undefined)
  const [confirmation, setConfirmation] = useState<Confirmation | undefined>(undefined)
  useEffect(() => {
    setRevealed({})
    setAllRevealed(false)
    setNewKeys('')
    setRevealError(undefined)
    setEditingId(undefined)
    setEditValue('')
    setConfirmation(undefined)
  }, [expanded])

  const providers = (status?.providers ?? []).filter((provider) => {
    if (needle.length === 0) return true
    return provider.kind.toLowerCase().includes(needle)
      || t('websearch.pool').toLowerCase().includes(needle)
      || t('common.enabled').toLowerCase().includes(needle)
      || t('common.disabled').toLowerCase().includes(needle)
  })
  /** House stat band numbers (the UNFILTERED host state, not the needle view). */
  const allProviders = status?.providers ?? []
  const totalKeys = allProviders.reduce((total, provider) => total + (provider.keyCount ?? 0), 0)
  const enabledCount = allProviders.filter(provider => provider.enabled).length
  /**
   * X2: keys auto-parked by the upstream (out-of-quota `balance`, invalid
   * `invalid`), summed across every provider — these are the "dead but never
   * told" keys the attention banner calls out. Manual parks never count here.
   */
  const balanceKeys = allProviders.reduce((total, provider) => total + (provider.balanceKeys ?? 0), 0)
  const invalidKeys = allProviders.reduce((total, provider) => total + (provider.invalidKeys ?? 0), 0)
  const parkedKeys = balanceKeys + invalidKeys
  const statusBadge = panelStatus(state, ranking, noRanking, !noRanking && ranking.snapshot !== undefined, t)

  /**
   * The draft's UNIQUE keys (first-occurrence order): duplicate lines in the
   * box collapse to one here, and the host collapses the rest against the
   * live pool, so an already-stored literal is never inserted twice.
   */
  const batchLines = newKeys.split(/\r?\n/u).map(line => line.trim()).filter(line => line.length > 0)
  const uniqueKeys = Array.from(new Set(batchLines))
  const batchCount = uniqueKeys.length

  /** Open/close one provider's accordion; switching drops any in-flight edit. */
  const toggleExpanded = (kind: string): void => {
    setExpanded(current => (current === kind ? undefined : kind))
  }

  /**
   * R2: commit every UNIQUE non-empty line in one host request; the host
   * dedupes the batch against the live pool, and the status read re-runs so
   * the provider rows' key counts move immediately after the add.
   */
  const submitBatch = (): void => {
    if (uniqueKeys.length === 0) return
    pool.addMany(uniqueKeys)
    refresh()
    setNewKeys('')
  }

  /** Commit an inline edit for one row. */
  const submitEdit = (id: number): void => {
    if (editValue.trim().length === 0) return
    pool.update(id, editValue)
    refresh()
    setEditingId(undefined)
    setEditValue('')
  }

  /** Open the bulk-delete confirmation for the current draft; the host does the comparison. */
  const askDeleteMany = (): void => {
    if (uniqueKeys.length === 0) return
    setConfirmation({ kind: 'deleteMany', keys: uniqueKeys, maskedPreview: uniqueKeys.map(maskLocal) })
  }

  /** C4: the ONLY path that fetches one literal — an explicit per-row click. */
  const toggleReveal = (id: number): void => {
    // `in` mirrors the old `revealed[id] !== undefined` check: revealed
    // values are always real strings, never explicit `undefined`.
    if (id in revealed) {
      setRevealed((current) => {
        const { [id]: _dropped, ...next } = current
        return next
      })
      setAllRevealed(false)
      return
    }
    void pool.reveal(id)
      .then((plain) => {
        if (plain !== undefined) setRevealed(current => ({ ...current, [id]: plain }))
      })
      .catch((cause: unknown) => {
        setRevealError(messageOf(cause))
      })
  }

  /** R3: one explicit click reveals every row, one click hides them again. */
  const toggleRevealAll = (): void => {
    if (allRevealed) {
      setRevealed({})
      setAllRevealed(false)
      return
    }
    void pool.revealAll()
      .then((items) => {
        if (items.length === 0) return
        setRevealed(Object.fromEntries(items.map(item => [item.id, item.plain])))
        setAllRevealed(true)
      })
      .catch((cause: unknown) => {
        setRevealError(messageOf(cause))
      })
  }

  /**
   * R4: resolve one literal for the clipboard. A revealed row already has it;
   * a masked row goes through the same explicit reveal route on click.
   * @param id - real row id.
   * @returns the literal without ever putting it in the DOM.
   */
  const resolveKey = (id: number) => async (): Promise<string | undefined> => {
    if (id in revealed) return revealed[id]
    try {
      return await pool.reveal(id)
    } catch (cause: unknown) {
      setRevealError(messageOf(cause))
      return undefined
    }
  }

  /** R5/R6: perform the confirmed write, or nothing at all on cancel. */
  const confirmWrite = (): void => {
    if (confirmation === undefined) return
    if (confirmation.kind === 'deleteMany') {
      pool.removeMany(confirmation.keys)
    } else if (confirmation.kind === 'delete') {
      pool.remove(confirmation.id)
    } else {
      pool.purge(confirmation.id)
    }
    refresh()
    setConfirmation(undefined)
  }

  // The board is 100% data-driven: tier names, order, membership and rank all
  // come from the remote file. V round: the ranking hook only ever holds a
  // CLASSIFIED snapshot (or none), so a failed / unclassified read keeps the
  // last good board on screen with a stale notice — the layout shape never
  // changes; without any snapshot, the grouped skeleton holds the shape.
  // Y round: the "不进行任何排行分类" switch — the snapshot's tier groups are
  // never rendered (flat list instead), so it does not count as classified.
  const classified = !noRanking && ranking.snapshot !== undefined
  const metaByKind = new Map<string, ProviderMeta>(
    (ranking.snapshot?.providers ?? []).map(meta => [meta.kind, meta]),
  )
  const statusByKind = new Map<string, ProviderStatus>(providers.map(provider => [provider.kind, provider]))
  const groups = classified
    ? (ranking.snapshot?.groups ?? []).map(group => ({
      ...group,
      items: group.kinds
        .map(kind => statusByKind.get(kind))
        .filter((item): item is ProviderStatus => item !== undefined),
    }))
    : []
  const visibleCount = classified
    ? groups.reduce((total, group) => total + group.items.length, 0)
    : providers.length
  const tierLabel = (label: { zh: string; en: string }): string => locale === 'en-US' ? label.en : label.zh
  const failureReason = ranking.error ?? t('websearch.filter.unknown')

  /** beUI reduced-motion gate: entrances fall back to an opacity step. */
  const reduce = useReducedMotion() ?? false

  /** Render one provider as a flat hairline row inside its tier card. */
  const renderProvider = (provider: ProviderStatus, rank?: number, meta?: ProviderMeta): ReactNode => {
    const open = expanded === provider.kind
    /** X2: keys auto-parked by the upstream for THIS provider (balance / invalid). */
    const parked = (provider.balanceKeys ?? 0) + (provider.invalidKeys ?? 0)
    /**
     * X round: clicking ANYWHERE on the row (name, chips, empty space) opens
     * the key pool — not just the chevron. Interactive children keep their
     * own behaviour: the toggle switch, the chevron and every button are
     * excluded here so a toggle click never also expands the pool.
     */
    const handleRowClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
      if ((event.target as Element).closest('button,a,input,[role="switch"]')) return
      toggleExpanded(provider.kind)
    }
    return (
      <li key={provider.kind} className="list-none border-b border-border/70 last:border-b-0">
        <div
          className={cn(PROVIDER_ROW, open && PROVIDER_ROW_OPEN)}
          onClick={handleRowClick}
        >
          <Switch
            checked={provider.enabled}
            ariaLabel={`${t('websearch.col.enabled')} ${provider.kind}`}
            disabled={pending === provider.kind}
            onCheckedChange={(next) => { toggle(provider.kind, next) }}
          />
          <span className={PROVIDER_TILE}><Icon name="search" size={15} /></span>
          <div className="grow shrink min-w-0">
            <div className={PROVIDER_NAME} title={meta?.note}>
              {/* X round: the ordinal sticks to the provider NAME instead of
                  floating between the name block and the chip cluster. */}
              {rank !== undefined
                ? <span className={RANK_CHIP}>{tf('websearch.ranking.rank', { n: rank })}</span>
                : null}
              {highlight(provider.kind, needle, MARK)}
            </div>
            <div className={PROVIDER_META}>
              {provider.hasPool ? t('websearch.pool') : t('websearch.noPool')}
            </div>
          </div>
          {meta?.freeTier === null
            ? (
              <span className={UNKNOWN_CHIP} title={meta.note || t('websearch.filter.unknownNote')}>
                {t('websearch.filter.unknown')}
              </span>
            )
            : null}
          <span className={cn(COUNT_CHIP, provider.keyCount === undefined && CHIP_OFF)}>
            {provider.keyCount === undefined
              ? (provider.hasPool ? '—' : t('websearch.noPool'))
              : String(provider.keyCount)}
          </span>
          {/* X2: an amber chip only when keys are auto-parked by the upstream. */}
          {parked > 0
            ? (
              <span className={cn(COUNT_CHIP, PARKED_CHIP)} title={tf('websearch.pool.parkedTip', { n: parked })}>
                {tf('websearch.pool.parked', { n: parked })}
              </span>
            )
            : null}
          <AnimatedBadge status={provider.enabled ? 'success' : 'neutral'} size="sm">
            {provider.enabled ? t('common.enabled') : t('common.disabled')}
          </AnimatedBadge>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => { toggleExpanded(provider.kind) }}
            aria-expanded={open}
            title={t('websearch.manageKeys')}
            aria-label={t('websearch.manageKeys')}
          >
            <motion.span
              animate={{ rotate: open ? 180 : 0 }}
              transition={SPRING_SWAP}
              className="inline-flex"
            >
              <Icon name="chevronDown" size={15} />
            </motion.span>
          </Button>
        </div>
        <AnimatePresence initial={false}>
          {open
            ? (
              <motion.div
                key="pool"
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.12, ease: EASE_OUT } }}
                transition={{ duration: 0.22, ease: EASE_OUT }}
              >
                <div className={POOL_SECTION}>
                  <KeyPoolBody
                    pool={pool}
                    providerKind={provider.kind}
                    needle={needle}
                    newKeys={newKeys}
                    onNewKeys={setNewKeys}
                    onAdd={submitBatch}
                    batchCount={batchCount}
                    editingId={editingId}
                    onEditStart={(id) => { setEditingId(id) }}
                    onEditCancel={() => { setEditingId(undefined); setEditValue('') }}
                    editValue={editValue}
                    onEditValue={setEditValue}
                    onEditSave={submitEdit}
                    revealed={revealed}
                    allRevealed={allRevealed}
                    onToggleReveal={toggleReveal}
                    onToggleRevealAll={toggleRevealAll}
                    resolveKey={resolveKey}
                    onAskDelete={(entry) => { setConfirmation({ kind: 'delete', id: entry.id, masked: entry.masked }) }}
                    onAskPurge={(entry) => { setConfirmation({ kind: 'purge', id: entry.id, masked: entry.masked }) }}
                    onAskDeleteMany={askDeleteMany}
                    onSetDisabled={(id, isDisabled) => { pool.setDisabled(id, isDisabled); refresh() }}
                    onRestore={(recycleId) => { pool.restore(recycleId); refresh() }}
                    revealError={revealError}
                    confirmation={confirmation}
                    onCancel={() => { setConfirmation(undefined) }}
                    onConfirm={confirmWrite}
                  />
                </div>
              </motion.div>
            )
            : null}
        </AnimatePresence>
      </li>
    )
  }

  /**
   * The providers-file line, Q round: the path is rendered in the user's
   * chosen display style (`~/…` · `%USERPROFILE%\…` · full) and a copy
   * button sits right after it — the copy ALWAYS carries the raw absolute
   * path, never the display form.
   */
  const providersFile = status?.providersFile
  const providersFileDisplay = providersFile !== undefined
    ? formatDisplayPath(providersFile, facts.facts?.home, facts.facts?.platform, pathStyle)
    : ''

  return (
    <div className="flex flex-col gap-4">
      {/* House header: glyph tile + title + a one-click host refresh. */}
      <ViewHeader
        icon="globe"
        title={t('websearch.title')}
        subtitle={t('websearch.subtitle')}
      >
        <Button
          variant="ghost"
          size="sm"
          onClick={() => { refresh() }}
          disabled={loading}
        >
          <Icon name="refresh" size={14} />
          {t('websearch.refresh')}
        </Button>
      </ViewHeader>

      {/* Quiet KPI band: one beUI Card wrapping the hairline grid, four
          cells — 1px gaps read as dividers (the skill-manager Overview-band
          pattern, which keeps the grid's border INSIDE the card). */}
      <Card size="compact" className="gap-0">
        <CardContent>
          <div className={KPI_GRID}>
            <StatCell label={t('websearch.stat.providers')} value={allProviders.length} />
            <StatCell label={t('websearch.stat.keys')} value={totalKeys} hot={totalKeys > 0} />
            <StatCell label={t('websearch.stat.enabled')} value={enabledCount} />
            <StatusCell label={t('websearch.stat.status')} status={statusBadge.status} text={statusBadge.text} />
          </div>
        </CardContent>
      </Card>

      {/* X2: the out-of-quota prompt — whenever any pool key was auto-parked
          by the upstream (402/432 balance, 401/403 invalid) it is called out
          here so a dead key is never silent. Persists while the condition
          holds; it clears the moment the operator re-enables / replaces them. */}
      {parkedKeys > 0
        ? (
          <Alert variant="warning">
            <AlertIcon />
            <AlertContent>
              <AlertTitle>{t('websearch.pool.attention')}</AlertTitle>
              <AlertDescription>
                {tf('websearch.pool.attentionDesc', { n: parkedKeys, balance: balanceKeys, invalid: invalidKeys })}
              </AlertDescription>
            </AlertContent>
          </Alert>
        )
        : null}

      {/* Search + pill-filter toolbar: quiet frosted chrome (NOT a boxed
          card) — a shadcn `Input` with a leading search icon and a live
          result-count chip, the level-1 pills on the second row, the
          level-2 multi-select + hints revealed by the show/hide toggle.
          The user's ruling: the boxy beUI Card around this read as heavy
          "box-in-box" chrome; this strip is borderless, tinted, sticky. */}
      <div className="aek-sticky-panel-search rounded-2xl border border-border bg-surface-subtle/60 px-3 py-2.5">
        <div className="relative">
          <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground">
            <Icon name="search" size={14} />
          </span>
          <Input
            type="search"
            value={query}
            onChange={(event) => { setQuery(event.target.value) }}
            onKeyDown={(event) => { if (event.key === 'Escape') setQuery('') }}
            placeholder={t('websearch.search')}
            aria-label={t('websearch.search')}
            className="h-9 pl-9 pr-12 bg-background text-sm"
          />
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2">
            <span className={COUNT_CHIP}>{visibleCount}</span>
          </span>
        </div>
        {classified
          ? (
            <div className="mt-2.5 flex flex-col gap-2">
              {/* Level 1 is mandatory and exclusive; level 2 is a
                  multi-select that nests under it. Both read as ONE quiet
                  row: a level-1 segmented pair, a hairline separator, then
                  the level-2 pills. The reset pill appears only when a
                  level-2 filter is actually applied. */}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
                <span className="text-2xs font-medium text-muted-foreground">{t('websearch.filter.title')}</span>
                <div className="flex items-center gap-1 rounded-full border border-border bg-surface-subtle/60 p-0.5">
                  <FilterPill label={t('websearch.filter.freeYes')} active={freeTier === 'yes'} onToggle={() => { setFreeTier('yes') }} />
                  <FilterPill label={t('websearch.filter.freeNo')} active={freeTier === 'no'} onToggle={() => { setFreeTier('no') }} />
                </div>
                <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
                <FilterPill label={t('websearch.filter.phone')} active={reqPhone} onToggle={() => { setReqPhone(current => !current) }} />
                <FilterPill label={t('websearch.filter.card')} active={reqCard} onToggle={() => { setReqCard(current => !current) }} />
                {reqPhone || reqCard
                  ? (
                    <FilterPill
                      label={t('websearch.filter.reset')}
                      active={false}
                      onToggle={() => { setReqPhone(false); setReqCard(false) }}
                    />
                  )
                  : null}
                <div className="ml-auto">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2.5 text-2xxs"
                    onClick={() => { setFiltersOpen(open => !open) }}
                    aria-expanded={filtersOpen}
                  >
                    {filtersOpen ? t('websearch.filter.hide') : t('websearch.filter.show')}
                  </Button>
                </div>
              </div>
              <AnimatePresence initial={false}>
                {filtersOpen
                  ? (
                    <motion.div
                      key="filters"
                      initial={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, transition: { duration: 0.1, ease: EASE_OUT } }}
                      transition={{ duration: 0.18, ease: EASE_OUT }}
                    >
                      {/* The hints explain the rules only when they matter:
                          the level-2 hint shows once a level-2 pill is on,
                          and the free-tier caveat once that level reads
                          "no". Both stay out of the row otherwise. */}
                      {(reqPhone || reqCard)
                        ? <p className={FILTER_HINT}>{t('websearch.filter.requiresHint')}</p>
                        : null}
                      {freeTier === 'no' ? <p className={FILTER_HINT}>{t('websearch.filter.freeNoHint')}</p> : null}
                    </motion.div>
                  )
                  : null}
              </AnimatePresence>
            </div>
          )
          : null}
      </div>

      {/* Q round: while the FIRST read of the board is in flight (or has
          FAILED and no classified snapshot exists yet), render a FIXED-SHAPE
          skeleton (same groups and row heights as the real board, with a
          shimmer sweep) so the layout is stable from the first paint. */}
      {status === undefined && !disabled
        ? <RankingSkeleton filtersOpen={filtersOpen} />
        : null}
      {status !== undefined && !classified && !noRanking
        ? <RankingSkeleton filtersOpen={filtersOpen} />
        : null}

      {/* V round: the layout shape never changes — with a classified board
          the notice sits NEXT TO the stale board; without one, it sits
          below the grouped skeleton above. */}
      <Alert
        variant="warning"
        open={status !== undefined && ranking.error !== undefined}
        className="mb-3"
      >
        <AlertIcon />
        <AlertContent>
          <AlertDescription>
            {classified
              ? tf('websearch.ranking.stale', { reason: failureReason, date: ranking.snapshot?.updatedAt ?? '—' })
              : tf('websearch.ranking.failed', { reason: failureReason })}
          </AlertDescription>
        </AlertContent>
      </Alert>

      {/* W round: freshness shows ONLY as a transient chip — no permanent
          meta line. Y round: the chip turns into an honest "更新失败"
          notice once the refresh FAILED (`refreshFailed`).
          m00015②: the chip FLOATS (fixed layer, bottom-right) — it never
          enters the document flow. */}
      {classified && ranking.snapshot?.stale === true && ranking.error === undefined
        ? (
          <div className="fixed bottom-4 right-4 z-40 inline-flex items-center gap-2 rounded-full border border-border bg-surface-subtle px-3 py-1.5 text-2xs text-muted-foreground shadow-md">
            <Loader variant="dots" size={12} speed={1.4} label={tf('websearch.ranking.updating', { date: ranking.snapshot.updatedAt || '—' })} />
            <span>{tf('websearch.ranking.updating', { date: ranking.snapshot.updatedAt || '—' })}</span>
          </div>
        )
        : null}
      <Alert
        variant="warning"
        open={classified && ranking.refreshFailed !== undefined}
        className="mb-3"
      >
        <AlertIcon />
        <AlertContent>
          <AlertDescription>
            {(() => {
              // The host reports machine tokens ("network-error", …);
              // translate them, falling back to the raw token if missing.
              const raw = ranking.refreshFailed?.reason ?? ''
              const reasonKey = `websearch.ranking.reason.${raw}`
              const reason = t(reasonKey) === reasonKey ? (raw.length > 0 ? raw : 'unknown') : t(reasonKey)
              return tf('websearch.ranking.refreshFailed', {
                reason,
                date: ranking.snapshot?.updatedAt ?? '—',
              })
            })()}
          </AlertDescription>
        </AlertContent>
      </Alert>

      <Alert variant="info" open={disabled} className="mb-3">
        <AlertIcon />
        <AlertContent>
          <AlertDescription>{t('websearch.disabled')}</AlertDescription>
        </AlertContent>
      </Alert>

      <Alert variant="destructive" open={error !== undefined} className="mb-3">
        <AlertIcon />
        <AlertContent>
          <AlertDescription>{tf('websearch.error', { message: error ?? '' })}</AlertDescription>
        </AlertContent>
      </Alert>

      {loading
        ? (
          <div className={LOADING_STATE}>
            <Loader variant="spinner" size={18} label={t('websearch.loading')} />
            {t('websearch.loading')}
          </div>
        )
        : null}

      {/* Six remote groups. Original ranks are displayed as-is, so a filter
          never renumbers the board. Flat-sheet round: EMPTY tiers are
          skipped (a 0-家 tier used to render as a dead 62px card) and the
          surviving tiers share ONE bordered sheet — a tinted section-header
          row per tier, flat hairline provider rows underneath (no more
          per-tier card boxes). */}
      {status !== undefined && classified
        ? (
          <LayoutGroup id="websearch-board">
            <motion.div
              className={FLAT_LIST}
              layout={!reduce}
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                layout: SPRING_LAYOUT,
                opacity: { duration: 0.28, ease: EASE_OUT },
                y: { duration: 0.28, ease: EASE_OUT },
              }}
            >
              {groups.map((group, at) => (
                <motion.section
                  key={group.id}
                  layout={!reduce}
                  initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    layout: SPRING_LAYOUT,
                    opacity: { duration: 0.28, ease: EASE_OUT, delay: at * 0.05 },
                    y: { duration: 0.28, ease: EASE_OUT, delay: at * 0.05 },
                  }}
                  aria-label={tierLabel(group.label)}
                >
                  <header className={TIER_HEADER}>
                    <h3 className={TIER_TITLE}>{tierLabel(group.label)}</h3>
                    <span className={cn(COUNT_CHIP, 'ml-auto')}>
                      {tf('websearch.ranking.groupCount', { n: group.items.length })}
                    </span>
                  </header>
                  {group.items.length > 0
                    ? (
                      <ul className={PROVIDER_LIST}>
                        {group.items.map(provider => renderProvider(
                          provider,
                          group.ranks[provider.kind],
                          metaByKind.get(provider.kind),
                        ))}
                      </ul>
                    )
                    : (
                      <div className={TIER_EMPTY}>{t('websearch.ranking.tierEmpty')}</div>
                    )}
                </motion.section>
              ))}
            </motion.div>
          </LayoutGroup>
        )
        : null}

      {/* Y round: the "不进行任何排行分类" switch — one flat provider list,
          no tier groups, no rank numbers, no remote metadata chips.
          m01192: the flat rows now share ONE bordered sheet. */}
      {status !== undefined && noRanking
        ? (
          <motion.div
            className={FLAT_LIST}
            layout={!reduce}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              layout: SPRING_LAYOUT,
              opacity: { duration: 0.28, ease: EASE_OUT },
              y: { duration: 0.28, ease: EASE_OUT },
            }}
          >
            <ul className={PROVIDER_LIST}>
              {providers.map(provider => renderProvider(provider))}
            </ul>
          </motion.div>
        )
        : null}

      {status !== undefined && visibleCount === 0
        ? (
          <div className={EMPTY_STATE}>
            {needle.length > 0
              ? t('websearch.noMatch')
              : classified ? t('websearch.ranking.empty') : t('websearch.empty')}
          </div>
        )
        : null}

      {status !== undefined
        ? (
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-2xs leading-[1.5] text-muted-foreground">
            <span>{t('websearch.config')}</span>
            <code className={CODE} title={providersFile}>{providersFileDisplay}</code>
            {/* Q round: copy icon right after the path; copies the RAW
                absolute path regardless of the display style. */}
            <CopyButton value={providersFile ?? ''} label={t('common.copy')} size={13} />
          </p>
        )
        : null}
    </div>
  )
}

/** The expanded key-pool body under one provider row. */
interface KeyPoolBodyProps {
  /** Live masked pool for the expanded provider. */
  pool: KeyPoolState
  /** The provider kind this body belongs to. */
  providerKind: string
  /** Lower-cased page search query. */
  needle: string
  /** Multi-line new-key draft. */
  newKeys: string
  /** Update the new-key draft. */
  onNewKeys: (value: string) => void
  /** Commit the add form. */
  onAdd: () => void
  /** How many keys the draft currently contains. */
  batchCount: number
  /** Row currently in inline-edit mode. */
  editingId: number | undefined
  /** Start inline editing a row. */
  onEditStart: (id: number) => void
  /** Cancel the inline edit. */
  onEditCancel: () => void
  /** Inline-edit draft. */
  editValue: string
  /** Update the inline-edit draft. */
  onEditValue: (value: string) => void
  /** Commit the inline edit. */
  onEditSave: (id: number) => void
  /** Explicitly revealed rows: id → literal (C4). */
  revealed: Record<number, string>
  /** Whether the eye-all state is on. */
  allRevealed: boolean
  /** Toggle one row's literal. */
  onToggleReveal: (id: number) => void
  /** Toggle every row's literal. */
  onToggleRevealAll: () => void
  /** Build a clipboard resolver for one row (never renders the literal). */
  resolveKey: (id: number) => () => Promise<string | undefined>
  /** Open the soft-delete confirmation. */
  onAskDelete: (entry: KeyPoolEntry) => void
  /** Open the permanent-purge confirmation. */
  onAskPurge: (entry: RecycleEntry) => void
  /** Open the bulk-delete confirmation for the current draft. */
  onAskDeleteMany: () => void
  /** Enable / disable one row. */
  onSetDisabled: (id: number, disabled: boolean) => void
  /** Restore one recycled row. */
  onRestore: (recycleId: number) => void
  /** Local error from an explicit reveal; `undefined` when none. */
  revealError: string | undefined
  /** The pending confirmation, if any. */
  confirmation: Confirmation | undefined
  /** Cancel the confirmation (no write). */
  onCancel: () => void
  /** Perform the confirmed write. */
  onConfirm: () => void
}

/** @param props - one expanded provider's key body. @returns the accordion content. */
function KeyPoolBody({
  pool, providerKind, needle, newKeys, onNewKeys, onAdd, batchCount, editingId, onEditStart,
  onEditCancel, editValue, onEditValue, onEditSave, revealed, allRevealed, onToggleReveal,
  onToggleRevealAll, resolveKey, onAskDelete, onAskPurge, onAskDeleteMany, onSetDisabled, onRestore,
  revealError, confirmation, onCancel, onConfirm,
}: KeyPoolBodyProps) {
  const { t, tf } = useI18n()
  const entries = (pool.entries ?? []).filter((entry) => {
    if (needle.length === 0) return true
    return entry.masked.toLowerCase().includes(needle)
      || providerKind.toLowerCase().includes(needle)
  })
  const recycle = pool.recycle.filter((entry) => {
    if (needle.length === 0) return true
    return entry.masked.toLowerCase().includes(needle)
  })

  return (
    <div className="flex flex-col">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h3 className="mb-0.5 m-0 text-sm font-semibold text-text">{t('keys.title')} · {providerKind}</h3>
          <p className="m-0 text-2xs leading-[1.5] text-muted-foreground">{t('keys.subtitle')}</p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className={cn(KEY_ICON_BUTTON, allRevealed && REVEAL_ALL_ON)}
          onClick={onToggleRevealAll}
          title={allRevealed ? t('keys.hideAll') : t('keys.showAll')}
          aria-label={allRevealed ? t('keys.hideAll') : t('keys.showAll')}
        >
          <Icon name="eyeAll" size={16} />
        </Button>
      </header>

      <Alert
        variant="destructive"
        open={pool.error !== undefined || revealError !== undefined}
        className="mt-3 mb-3"
      >
        <AlertIcon />
        <AlertContent>
          <AlertDescription>{tf('keys.error', { message: pool.error ?? revealError ?? '' })}</AlertDescription>
        </AlertContent>
      </Alert>

      <form
        onSubmit={(event) => { event.preventDefault(); onAdd() }}
        className="mt-3"
      >
        <textarea
          className={KEY_BATCH_INPUT}
          value={newKeys}
          onChange={(event) => { onNewKeys(event.target.value) }}
          placeholder={t('keys.batchPlaceholder')}
          aria-label={t('keys.batchPlaceholder')}
          autoComplete="off"
          spellCheck={false}
          rows={5}
        />
        <div className={KEY_BATCH_BAR}>
          <span className={cn(KEY_BATCH_COUNT, 'mr-auto')}>{batchCount > 0 ? tf('keys.batchCount', { n: batchCount }) : ''}</span>
          <StatefulButton
            type="submit"
            variant="primary"
            size="sm"
            state={pool.pending ? 'loading' : 'idle'}
            disabled={pool.pending || batchCount === 0}
            loadingText={t('common.loading')}
            icon={<Icon name="plus" size={14} />}
          >
            {batchCount > 1 ? t('keys.addMany') : t('keys.add')}
          </StatefulButton>
          <Button
            type="button"
            variant="primary"
            size="sm"
            className={DANGER_SOLID}
            onClick={onAskDeleteMany}
            title={t('keys.deleteManyTitle')}
            aria-label={t('keys.deleteManyTitle')}
            disabled={pool.pending || batchCount === 0}
          >
            <Icon name="trash" size={14} />
            {t('keys.delete')}
          </Button>
        </div>
      </form>

      {pool.entries === undefined
        ? (
          <div className={cn(LOADING_STATE, 'mt-3')}>
            <Loader variant="spinner" size={18} label={t('keys.loading')} />
            {t('keys.loading')}
          </div>
        )
        : null}
      {pool.entries !== undefined && entries.length === 0
        ? <div className={cn(EMPTY_STATE, 'mt-3')}>{needle.length > 0 ? t('keys.noMatch') : t('keys.empty')}</div>
        : null}

      {entries.length > 0
        ? (
          <ul className={KEY_LIST}>
            {entries.map(entry => (
              <motion.li
                key={entry.id}
                layout
                transition={{ layout: SPRING_LAYOUT }}
                className={KEY_ROW}
              >
                <div className={KEY_ROW_MAIN}>
                  {editingId === entry.id
                    ? (
                      <input
                        className={KEY_EDIT_INPUT}
                        type="password"
                        value={editValue}
                        onChange={(event) => { onEditValue(event.target.value) }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') { event.preventDefault(); onEditSave(entry.id) }
                          if (event.key === 'Escape') onEditCancel()
                        }}
                        placeholder={t('keys.editPlaceholder')}
                        aria-label={t('keys.editPlaceholder')}
                        autoComplete="off"
                        spellCheck={false}
                      />
                    )
                    : (
                      <span className={entry.id in revealed ? KEY_PLAIN : KEY_MASKED}>
                        {highlight(revealed[entry.id] ?? entry.masked, needle, MARK)}
                      </span>
                    )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className={KEY_ICON_BUTTON}
                    onClick={() => { onToggleReveal(entry.id) }}
                    title={entry.id in revealed ? t('keys.hide') : t('keys.show')}
                    aria-label={entry.id in revealed ? t('keys.hide') : t('keys.show')}
                  >
                    <Icon name={entry.id in revealed ? 'eyeOff' : 'eye'} size={14} />
                  </Button>
                  {/* R4: present whether or not the row is revealed. */}
                  <CopyButton resolve={resolveKey(entry.id)} label={t('keys.copy')} size={15} />
                </div>
                <div className={KEY_ROW_STATE}>
                  <AnimatedBadge status={entry.disabled ? 'neutral' : 'success'} size="sm">
                    {entry.disabled ? t('common.disabled') : t('common.enabled')}
                  </AnimatedBadge>
                  {entry.disabled && entry.disabledReason !== undefined
                    ? <span className={REASON_TAG}>{reasonText(entry.disabledReason, t)}</span>
                    : null}
                  {entry.failures > 0
                    ? <span className="text-2xs leading-[1.5] text-text-muted">{tf('keys.failures', { n: entry.failures })}</span>
                    : null}
                </div>
                <div className={KEY_ROW_ACTIONS}>
                  {editingId === entry.id
                    ? (
                      <ul className={KEY_ACTIONS}>
                        <li>
                          <Button
                            variant="ghost"
                            size="icon"
                            className={KEY_ICON_BUTTON}
                            onClick={() => { onEditSave(entry.id) }}
                            title={t('keys.save')}
                            aria-label={t('keys.save')}
                            disabled={editValue.trim().length === 0}
                          >
                            <Icon name="check" size={14} />
                          </Button>
                        </li>
                        <li>
                          <Button variant="ghost" size="icon" className={KEY_ICON_BUTTON} onClick={onEditCancel} title={t('keys.cancel')} aria-label={t('keys.cancel')}>
                            <Icon name="close" size={14} />
                          </Button>
                        </li>
                      </ul>
                    )
                    : (
                      <ul className={KEY_ACTIONS}>
                        <li>
                          <Button variant="ghost" size="icon" className={KEY_ICON_BUTTON} onClick={() => { onEditStart(entry.id) }} title={t('keys.edit')} aria-label={t('keys.edit')}>
                            <Icon name="edit" size={14} />
                          </Button>
                        </li>
                        <li>
                          <Switch
                            checked={!entry.disabled}
                            onCheckedChange={(next) => { onSetDisabled(entry.id, !next) }}
                            disabled={pool.pending}
                            ariaLabel={entry.disabled ? t('keys.enable') : t('keys.disable')}
                          />
                        </li>
                        <li>
                          <Button
                            variant="ghost"
                            size="icon"
                            className={cn(KEY_ICON_BUTTON, KEY_DANGER_HOVER)}
                            onClick={() => { onAskDelete(entry) }}
                            title={t('keys.delete')}
                            aria-label={t('keys.delete')}
                            disabled={pool.pending}
                          >
                            <Icon name="trash" size={14} />
                          </Button>
                        </li>
                      </ul>
                    )}
                </div>
              </motion.li>
            ))}
          </ul>
        )
        : null}

      {/* R6: recycle bin — every row is an <li>, never a table row. */}
      <div className="mt-4 border-t border-border/70 pt-4">
        <div className={RECYCLE_HEAD}>
          <h4 className={RECYCLE_TITLE}>{t('keys.recycle')}</h4>
          <span className={RECYCLE_COUNT}>{String(pool.recycle.length)}</span>
        </div>
        <p className={RECYCLE_HINT}>{t('keys.recycleHint')}</p>
        {recycle.length === 0
          ? <div className={EMPTY_STATE}>{t('keys.recycleEmpty')}</div>
          : (
            <ul className={RECYCLE_LIST}>
              {recycle.map(entry => (
                <li key={entry.id} className={KEY_ROW}>
                  <span className={cn(KEY_MASKED, 'shrink-0 grow-0')}>{highlight(entry.masked, needle, MARK)}</span>
                  <ul className={RECYCLE_META}>
                    <li>{tf('keys.deletedAt', { date: new Date(entry.deletedAt).toLocaleString() })}</li>
                    <li>{tf('keys.purgeAt', { date: new Date(entry.purgeAt).toLocaleString() })}</li>
                  </ul>
                  <ul className={KEY_ACTIONS}>
                    <li>
                      <Button
                        variant="ghost"
                        size="icon"
                        className={KEY_ICON_BUTTON}
                        onClick={() => { onRestore(entry.id) }}
                        title={t('keys.restore')}
                        aria-label={t('keys.restore')}
                        disabled={pool.pending}
                      >
                        <Icon name="restore" size={14} />
                      </Button>
                    </li>
                    <li>
                      <Button
                        variant="ghost"
                        size="icon"
                        className={cn(KEY_ICON_BUTTON, KEY_DANGER_HOVER)}
                        onClick={() => { onAskPurge(entry) }}
                        title={t('keys.purge')}
                        aria-label={t('keys.purge')}
                        disabled={pool.pending}
                      >
                        <Icon name="trash" size={14} />
                      </Button>
                    </li>
                  </ul>
                </li>
              ))}
            </ul>
          )}
      </div>

      <div className={cn(NOTE, 'mt-4')}>
        <Icon name="shield" size={18} className={NOTE_ICON} />
        <span>{t('keys.note')}</span>
      </div>

      {/* R5: in-app confirmation. beUI panel spring for the card entrance;
          cancel closes without touching the host. */}
      <AnimatePresence initial={false}>
        {confirmation !== undefined
          ? (
            <motion.div
              key="backdrop"
              className={MODAL_BACKDROP}
              role="presentation"
              onClick={onCancel}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.12, ease: EASE_OUT } }}
              transition={{ duration: 0.18, ease: EASE_OUT }}
            >
              <motion.div
                className={MODAL_CARD}
                role="dialog"
                aria-modal="true"
                aria-label={confirmation.kind === 'deleteMany' ? t('keys.deleteManyTitle') : t('keys.deleteConfirmTitle')}
                onClick={(event) => { event.stopPropagation() }}
                initial={{ scale: 0.96, y: 8, opacity: 0 }}
                animate={{ scale: 1, y: 0, opacity: 1 }}
                exit={{ scale: 0.98, y: 6, opacity: 0, transition: { duration: 0.12, ease: EASE_OUT } }}
                transition={SPRING_PANEL}
              >
                <h4 className={MODAL_TITLE}>
                  {confirmation.kind === 'deleteMany' ? t('keys.deleteManyTitle') : t('keys.deleteConfirmTitle')}
                </h4>
                <p className={MODAL_TEXT}>
                  {confirmation.kind === 'delete'
                    ? tf('keys.deleteConfirmText', { days: pool.retentionDays })
                    : confirmation.kind === 'deleteMany'
                      ? tf('keys.deleteManyText', { days: pool.retentionDays })
                      : t('keys.purgeConfirm')}
                </p>
                {confirmation.kind === 'deleteMany'
                  ? (
                    <>
                      {confirmation.maskedPreview.slice(0, 5).map((masked, index) => (
                        <p key={index} className={MODAL_TARGET}>{masked}</p>
                      ))}
                      {confirmation.keys.length > 5
                        ? <p className={MODAL_TARGET}>{tf('keys.deleteManyMore', { n: confirmation.keys.length - 5 })}</p>
                        : null}
                    </>
                  )
                  : <p className={MODAL_TARGET}>{tf('keys.deleteTarget', { masked: confirmation.masked })}</p>}
                <div className={MODAL_ACTIONS}>
                  <Button variant="secondary" size="sm" onClick={onCancel}>{t('keys.deleteConfirmCancel')}</Button>
                  <Button variant="primary" size="sm" className={DANGER_SOLID} onClick={onConfirm}>{t('keys.deleteConfirmOk')}</Button>
                </div>
              </motion.div>
            </motion.div>
          )
          : null}
      </AnimatePresence>
    </div>
  )
}

/**
 * Fixed-shape skeleton of the ranking board (house-style shapes).
 *
 * It renders the SAME block sequence the real board will have — the
 * toolbar card, then tier cards with a typical row shape — using fixed
 * heights that match the real CSS. The first paint already occupies the
 * final layout, so when the data lands there is no jump, only a
 * shimmer→content cross-fade. The shimmer is a pure CSS gradient sweep
 * (`@keyframes aek-shimmer` in globals.css).
 * @param props.filtersOpen - mirror of the filter box state.
 * @returns the skeleton board.
 */
function RankingSkeleton({ filtersOpen }: { filtersOpen: boolean }): ReactNode {
  // A typical remote board has six tiers; this shape approximates it. The
  // skeleton mirrors the live layout: one frosted search+filter strip on top
  // (borderless, matching the toolbar), then ONE bordered flat sheet holding
  // every tier (tinted header row + hairline rows) — no per-tier boxes.
  const shapes = [4, 3, 3, 3, 2, 2]
  return (
    <div className="flex flex-col gap-4" aria-hidden="true">
      <div className="rounded-2xl border border-border bg-surface-subtle/60 px-3 py-2.5">
        <div className={cn(SKEL, 'h-9')} />
        {filtersOpen
          ? (
            <div className="flex flex-col gap-2 px-0.5 py-3">
              <div className={cn(SKEL, 'h-6 w-44 rounded-md')} />
              <div className={cn(SKEL, 'h-6 w-64 rounded-md')} />
            </div>
          )
          : null}
      </div>
      <div className={FLAT_LIST}>
        {shapes.map((rows, at) => (
          <div key={at}>
            <div className={TIER_HEADER}>
              <div className={cn(SKEL, 'h-3.5 w-16 rounded-md')} />
              <div className={cn(SKEL, 'ml-auto h-3.5 w-8 rounded-full')} />
            </div>
            {Array.from({ length: rows }, (_, row) => (
              <div key={row} className={cn(SKEL, 'h-12')} />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * @param reason - host-recorded disable reason.
 * @param t - translation function.
 * @returns the human-readable reason.
 */
function reasonText(reason: DisableReason, t: (key: string) => string): string {
  switch (reason) {
    case 'manual': return t('keys.reason.manual')
    case 'balance': return t('keys.reason.balance')
    case 'invalid': return t('keys.reason.invalid')
    default: return t('keys.reason.auto')
  }
}

/**
 * Highlight the matched part of a label without ever dangerously injecting
 * markup. Plain keys are masked by default; only an explicit reveal passes a
 * literal here, and it is rendered as text nodes.
 * @param text - label to render.
 * @param needle - lower-cased search query.
 * @param markClass - CSS class for the <mark> (`undefined` is fine under
 *   noUncheckedIndexedAccess).
 * @returns text or highlighted text nodes.
 */
function highlight(text: string, needle: string, markClass: string | undefined): ReactNode {
  if (needle.length === 0) return text
  const index = text.toLowerCase().indexOf(needle)
  if (index < 0) return text
  return (
    <>
      {text.slice(0, index)}
      <mark className={markClass}>{text.slice(index, index + needle.length)}</mark>
      {text.slice(index + needle.length)}
    </>
  )
}

/** @param cause - unknown thrown value. @returns a displayable message. */
function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
