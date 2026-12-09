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
import { useEffect, useState } from 'react'
import { Icon } from './Icons.tsx'
import { useI18n } from './i18n.tsx'
import { cn } from '@/lib/utils'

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
