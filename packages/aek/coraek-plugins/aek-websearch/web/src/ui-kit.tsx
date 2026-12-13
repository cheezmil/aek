/**
 * The shared building blocks for the web-search SPA.
 *
 * A subset of the host console's ui-kit (apps/aek-web/src/ui-kit.tsx) — only
 * the three components the panel and settings pages use: `CopyButton`,
 * `Spinner` and `PanelSearch`. The class strings are the host's literal
 * Tailwind utilities, so the SPA renders pixel-identical inside the iframe.
 *
 * @module @cheezmil/aek-websearch/web/src/ui-kit
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Icon, type IconName } from './Icons.tsx'
import { useI18n } from './i18n.tsx'
import { cn } from '@/lib/utils'
import { Button } from '@/components/beui/button'
import { NumberTicker } from '@/components/beui/number-ticker'
import { AnimatedBadge, type AnimatedBadgeStatus } from '@/components/beui/animated-badge'

/* Host-parity class strings (verbatim from apps/aek-web/src/ui-kit.tsx). */
const ICON_BUTTON = 'inline-flex items-center justify-center size-8.5 p-0 text-text-secondary bg-card border border-border rounded-sm cursor-pointer transition-[color,border-color,background-color] duration-150 ease-aek hover:text-primary hover:border-accent-border hover:bg-accent-soft disabled:opacity-50 disabled:cursor-not-allowed'
const SPINNER_WRAP = 'inline-flex items-center justify-center size-4.5'
const SPINNER_RING = 'block w-3.5 h-3.5 border-2 border-input border-t-primary rounded-full'
const PANEL_SEARCH_WRAP = 'flex items-center gap-2 mb-5 pb-4 border-b border-border'
const NAV_SEARCH_WRAP = 'relative flex items-center gap-2 h-9 mb-4 px-2 border border-border rounded-sm bg-surface-subtle transition-[border-color,background-color] duration-150 ease-aek focus-within:border-accent-border focus-within:bg-card'
const NAV_SEARCH_ICON = 'inline-flex shrink-0 text-text-muted'
const NAV_SEARCH_INPUT = 'min-w-0 h-full p-0 text-text bg-transparent border-0 outline-none text-xs-plus placeholder:text-text-muted'
const NAV_SEARCH_CLEAR = 'absolute top-0.5 left-0.5 size-5 p-0 text-text-muted bg-transparent border-0 rounded-2xs cursor-pointer hover:text-text hover:bg-surface-hover'

/** Props for {@link CopyButton}. */
export interface CopyButtonProps {
  /** Text placed on the clipboard. Ignored when `resolve` is given. */
  value?: string
  /**
   * R4: resolve the literal ONLY when the user clicks copy. Used for masked
   * key rows — the plaintext is fetched through the reveal channel on demand
   * and never rendered, so the copy icon can exist without exposing the key.
   */
  resolve?: () => Promise<string | undefined>
  /** Accessible label (i18n already resolved by the caller). */
  label: string
  /** Icon size. */
  size?: number
  /** Extra class names. */
  className?: string | undefined
}

/**
 * Copy one value to the clipboard. The icon flips to a check for a moment so
 * the user sees the action succeeded without a toast / alert.
 * @param props - value / resolver, label and optional size / class.
 * @returns the button.
 */
export function CopyButton({ value, resolve, label, size = 14, className }: CopyButtonProps) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => { setCopied(false) }, 1400)
    return () => { clearTimeout(timer) }
  }, [copied])
  return (
    <button
      type="button"
      className={cn(ICON_BUTTON, className)}
      title={label}
      aria-label={label}
      onClick={() => {
        void (async () => {
          const text = resolve !== undefined ? await resolve() : value
          if (text === undefined || text.length === 0) return
          await navigator.clipboard.writeText(text)
          setCopied(true)
        })().catch(() => { /* clipboard or reveal may be blocked */ })
      }}
    >
      <Icon name={copied ? 'check' : 'copy'} size={size} />
    </button>
  )
}

/**
 * A rotating spinner. Used for every refresh / load so the page never shows
 * a bare "loading…" line of text.
 * @param props.label - optional accessible label.
 * @returns the spinner element.
 */
export function Spinner({ label }: { label?: string }) {
  const { t } = useI18n()
  return (
    <span className={SPINNER_WRAP} role="status" aria-label={label ?? t('common.loading')}>
      <span className={cn(SPINNER_RING, 'animate-spin')} />
    </span>
  )
}

/** Props for {@link PanelSearch}. */
export interface PanelSearchProps {
  /** Current query. */
  value: string
  /** Update the query. */
  onChange: (next: string) => void
  /** Input placeholder (already translated). */
  placeholder: string
  /** A bare search row for use INSIDE a card (no wrap margin / bottom border). */
  plain?: boolean
}

/**
 * The search box at the TOP of a content panel. It filters the PAGE content,
 * not the sidebar navigation.
 * @param props - query, setter, placeholder and the plain flag.
 * @returns the search field.
 */
export function PanelSearch({ value, onChange, placeholder, plain }: PanelSearchProps) {
  const { t } = useI18n()
  return (
    <div className={cn(PANEL_SEARCH_WRAP, plain === true && 'mb-0 pb-0 border-b-0')}>
      <div className={cn(NAV_SEARCH_WRAP, 'flex-1 m-0', plain === true && 'h-8 bg-background')}>
        <span className={NAV_SEARCH_ICON}><Icon name="search" size={16} /></span>
        <input
          className={cn(NAV_SEARCH_INPUT, 'flex-1 max-w-none')}
          type="search"
          value={value}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(event) => { onChange(event.target.value) }}
          onKeyDown={(event) => { if (event.key === 'Escape') onChange('') }}
        />
        {value.length > 0
          ? (
            <button
              type="button"
              className={NAV_SEARCH_CLEAR}
              onClick={() => { onChange('') }}
              title={t('nav.clear')}
              aria-label={t('nav.clear')}
            >
              <Icon name="close" size={14} />
            </button>
          )
          : null}
      </div>
    </div>
  )
}

/* ---------------------------------------------------------------------------
 * House-style widgets (mirror aek-skill-manager's LibraryView composition so
 * the web-search page reads as the console's house language: a quiet header,
 * a hairline KPI band, and pill filters). Data flows are owned by the pages;
 * these are presentational.
 * ------------------------------------------------------------------------- */

/** Props for {@link ViewHeader}. */
export interface ViewHeaderProps {
  /** Optional house glyph tile in place of a back button. */
  icon?: IconName
  /** Page title. */
  title: string
  /** Optional second line under the title. */
  subtitle?: ReactNode
  /** Present = a drill-through page: the back button is the exit. */
  onBack?: () => void
  /** Right-aligned actions. */
  children?: ReactNode
}

/**
 * The house page header: a glyph tile (or a back button on drill-through
 * pages), a semibold title, an optional subtitle line and right-aligned
 * actions. Matches the console's protagonist scale (20px title).
 * @param props - header pieces.
 * @returns the header row.
 */
export function ViewHeader({ icon, title, subtitle, onBack, children }: ViewHeaderProps) {
  const { t } = useI18n()
  return (
    <div className="flex items-center gap-3">
      {onBack !== undefined && (
        <button
          type="button"
          onClick={onBack}
          aria-label={t('websearch.back')}
          className="flex h-7 w-7 flex-none items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:bg-secondary hover:text-text"
        >
          <Icon name="arrowLeft" size={14} />
        </button>
      )}
      {icon !== undefined && (
        <span className="flex h-8 w-8 flex-none items-center justify-center rounded-md bg-accent-soft text-accent-ink">
          <Icon name={icon} size={15} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <h2 className="m-0 truncate text-xl font-semibold tracking-tight text-text">{title}</h2>
        {subtitle !== undefined && (
          <div className="mt-1 truncate text-xs text-muted-foreground">{subtitle}</div>
        )}
      </div>
      {children !== undefined && <div className="flex flex-none items-center gap-2">{children}</div>}
    </div>
  )
}

/** Props for {@link StatCell}. */
export interface StatCellProps {
  /** The small label over the value. */
  label: string
  /** The KPI value. */
  value: number
  /** Tint the value with the brand accent (the one number that shouts). */
  hot?: boolean
}

/**
 * One cell of the quiet stat band: a small tracking-wide label over a
 * tabular KPI that counts up via the beUI `NumberTicker`. No box, no icon —
 * the hairline grid around the band does the separating.
 * @param props - label, value and the hot flag.
 * @returns the cell.
 */
export function StatCell({ label, value, hot = false }: StatCellProps) {
  return (
    <div className="flex flex-col gap-1.5 bg-background px-4 py-3">
      <span className="text-2xs font-medium tracking-wide text-muted-foreground">{label}</span>
      <NumberTicker value={value} className={cn('text-2xl font-semibold tabular-nums', hot ? 'text-primary' : 'text-text')} />
    </div>
  )
}

/** Props for {@link StatusCell}. */
export interface StatusCellProps {
  /** The small label over the badge. */
  label: string
  /** The beUI badge tone. */
  status: AnimatedBadgeStatus
  /** The badge text. */
  text: string
}

/**
 * The stat-band status cell: a beUI `AnimatedBadge` (icon + label roll on
 * state change) in the value slot.
 * @param props - label, tone and text.
 * @returns the cell.
 */
export function StatusCell({ label, status, text }: StatusCellProps) {
  return (
    <div className="flex flex-col gap-1.5 bg-background px-4 py-3">
      <span className="text-2xs font-medium tracking-wide text-muted-foreground">{label}</span>
      <div className="flex items-center">
        <AnimatedBadge status={status} size="sm">{text}</AnimatedBadge>
      </div>
    </div>
  )
}

/** Props for {@link FilterPill}. */
export interface FilterPillProps {
  /** The pill label. */
  label: string
  /** Optional trailing count. */
  count?: number
  /** Whether the filter is active. */
  active: boolean
  /** Toggle the filter. */
  onToggle: () => void
}

/**
 * One filter pill — the beUI Button (press-spring + the library's rounded
 * shape) wearing the house pill metrics. Inactive pills mute their text.
 * @param props - label, optional count, active state and toggle.
 * @returns the pill.
 */
export function FilterPill({ label, count, active, onToggle }: FilterPillProps) {
  return (
    <Button
      size="sm"
      variant="outline"
      aria-pressed={active}
      onClick={onToggle}
      className={cn(
        'h-7 gap-1.5 rounded-full px-3 text-2xs font-medium shadow-none',
        active
          ? 'border-accent-border bg-accent-soft text-accent-ink hover:border-accent-border hover:bg-accent-soft'
          : 'border-border bg-card text-muted-foreground hover:text-foreground hover:bg-surface-hover',
      )}
    >
      {active
        ? <Icon name="check" size={11} className="shrink-0" />
        : null}
      {label}
      {count !== undefined && <span className={cn('tabular-nums opacity-80')}>{count}</span>}
    </Button>
  )
}
