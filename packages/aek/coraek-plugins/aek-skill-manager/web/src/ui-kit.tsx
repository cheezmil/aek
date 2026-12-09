/**
 * The shared building blocks for the skill-manager SPA.
 *
 * A subset of the host console's ui-kit (apps/aek-web/src/ui-kit.tsx) — the
 * components the panel, settings and degraded-CLI pages use: `CopyButton`,
 * `Spinner`, `PanelSearch`, `PanelCard` and the virtualized `OutputView`.
 * The class strings are the host's literal Tailwind utilities, so the SPA
 * renders pixel-identical inside the iframe.
 *
 * @module @cheezmil/aek-skill-manager/web/src/ui-kit
 */
import { useEffect, useRef, useState, type ReactNode, type UIEvent } from 'react'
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
const PANEL_CARD = 'bg-card border border-border rounded-md shadow-sm'
const OUTPUT_VIEW = 'max-h-120 overflow-auto p-3 border border-border rounded-sm bg-surface-subtle text-text font-mono text-2xs'
const OUTPUT_VIEW_FAILED = 'border-danger'
const OUTPUT_TRACK = 'relative w-full'
const OUTPUT_WINDOW = 'absolute top-0 left-0 right-0 will-change-transform'
const OUTPUT_LINE = 'leading-output whitespace-pre-wrap break-words'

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

/** Props for {@link PanelCard}. */
export interface PanelCardProps {
  /** Card content. */
  children: ReactNode
  /** Extra class names. */
  className?: string
}

/**
 * A consistent surface for every management panel.
 * @param props - content and optional class.
 * @returns the card.
 */
export function PanelCard({ children, className }: PanelCardProps) {
  return <section className={cn(PANEL_CARD, className)}>{children}</section>
}

/** Props for {@link OutputView}. */
export interface OutputViewProps {
  /** The full (untruncated) output text. */
  text: string
  /** Whether the command that produced it exited non-zero. */
  failed?: boolean
  /** Extra class names. */
  className?: string
}

/**
 * A virtualized `<pre>` for command output (host-parity technique: a
 * fixed-row-height windowing list, no external virtualization library).
 * @param props - text and flags.
 * @returns the virtualized output box.
 */
export function OutputView({ text, failed = false, className }: OutputViewProps) {
  const linesRef = useRef<{ text: string; lines: string[] }>({ text: '', lines: [] })
  if (linesRef.current.text !== text) {
    linesRef.current = { text, lines: splitLines(text) }
  }
  const lines = linesRef.current.lines
  const count = lines.length
  const [scrollTop, setScrollTop] = useState(0)
  const [viewHeight, setViewHeight] = useState(0)
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const stickRef = useRef(true)

  const lineH = 21 // px, must match --aek-output-line-height in the host index.css
  const overscan = 14
  const start = Math.max(0, Math.floor(scrollTop / lineH) - overscan)
  const visible = viewHeight > 0 ? Math.ceil(viewHeight / lineH) + 2 * overscan : 200
  const end = Math.min(count, start + visible)
  const window_ = lines.slice(start, end)
  const totalHeight = Math.max(count * lineH, viewHeight)
  const aboveHeight = start * lineH

  const onScroll = (event: UIEvent<HTMLDivElement>): void => {
    const el = event.currentTarget
    setScrollTop(el.scrollTop)
    if (el.clientHeight !== 0) setViewHeight(el.clientHeight)
    stickRef.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 4
  }

  useEffect(() => {
    const el = scrollerRef.current
    if (el === null) return
    const observer = new ResizeObserver((entries) => {
      if (entries.length > 0) setViewHeight(entries[0].contentRect.height)
    })
    observer.observe(el)
    return () => { observer.disconnect() }
  }, [])

  useEffect(() => {
    const el = scrollerRef.current
    if (el === null || !stickRef.current) return
    el.scrollTop = el.scrollHeight
  }, [count])

  return (
    <div
      ref={scrollerRef}
      onScroll={onScroll}
      className={cn(OUTPUT_VIEW, failed && OUTPUT_VIEW_FAILED, className)}
    >
      <div className={OUTPUT_TRACK} style={{ height: totalHeight }}>
        <div className={OUTPUT_WINDOW} style={{ transform: `translateY(${aboveHeight}px)` }}>
          {window_.map((line, at) => (
            <div key={start + at} className={OUTPUT_LINE} style={{ height: lineH }}>
              {line === '' ? '\u00A0' : line}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function splitLines(text: string): string[] {
  return text.length === 0 ? [] : text.replace(/\r\n/g, '\n').split('\n')
}
