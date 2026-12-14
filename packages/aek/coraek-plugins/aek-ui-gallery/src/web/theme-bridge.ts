/**
 * BQ8 → BQ10: apply the selected art spec ("UI 风格设置" panel, same document
 * since BQ10) so the shadcn/ui component grid renders in the user's chosen
 * style. We override the globals.css token block inline on <html> so it wins
 * over both the :root and .dark defaults, and toggle the dark class to match
 * the spec. The App shell calls {@link applyAekTheme} directly on spec change
 * (BQ8's parent-postMessage bridge is dead — the panel and the grid are
 * sibling tabs in one document).
 */

export interface AekThemeSpec {
  /** [bg, surface, text, muted, accent, accent2] */
  p: string[]
  radius?: string
  dark?: boolean
  /** The texture-skin mode (stage.css's 43) — drives `data-aek-mode`. */
  mode?: string
  /** `sans` | `mono` | `serif` | `hand` | `pixel`. */
  font?: string
}

const set = (k: string, v: string): void => {
  document.documentElement.style.setProperty(k, v)
}

/** Every inline custom property {@link applyAekTheme} writes on `<html>`.
 *  The single source for both applying and clearing — a reset must undo
 *  exactly what an apply touched, nothing more (the host's own :root /
 *  .dark token definitions come back into view). */
const THEME_KEYS: ReadonlyArray<string> = [
  '--background', '--foreground',
  '--card', '--popover',
  '--primary', '--primary-foreground',
  '--secondary', '--secondary-foreground',
  '--muted', '--muted-foreground',
  '--accent', '--accent-foreground',
  '--border', '--input', '--ring',
  '--destructive',
  '--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5',
  '--sidebar', '--sidebar-foreground',
  '--sidebar-primary', '--sidebar-primary-foreground',
  '--sidebar-accent', '--sidebar-accent-foreground',
  '--sidebar-border', '--sidebar-ring',
  '--radius',
]

const FONT_STACKS: Record<string, string> = {
  sans: '', // no override — the host's default sans family IS the sans look
  mono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  serif: 'Georgia, Cambria, "Times New Roman", serif',
  hand: '"Comic Sans MS", "Segoe Script", cursive',
  pixel: '"DotGothic16", "Silkscreen", ui-monospace, monospace',
}

/** Inline the spec's token overrides on `<html>` (wins over :root/.dark). */
export function applyAekTheme(spec: AekThemeSpec): void {
  const root = document.documentElement
  if (!Array.isArray(spec.p) || spec.p.length < 6) return
  const [bg, surface, text, muted, accent, accent2] = spec.p
  const vals: Record<string, string> = {
    '--background': bg,
    '--foreground': text,
    '--card': surface,
    '--popover': surface,
    '--primary': accent,
    '--primary-foreground': bg,
    '--secondary': surface,
    '--secondary-foreground': text,
    '--muted': surface,
    '--muted-foreground': muted,
    '--accent': accent2,
    '--accent-foreground': text,
    // subtle borders: a low-alpha wash of the muted tone reads well on both palettes
    '--border': `color-mix(in srgb, ${muted} 25%, transparent)`,
    '--input': `color-mix(in srgb, ${muted} 30%, transparent)`,
    '--ring': accent,
    // secondary semantic tokens: derived from the 6-slot palette so the whole
    // page follows the selected style, not just the core set.
    '--destructive': accent,
    '--chart-1': accent,
    '--chart-2': accent2,
    '--chart-3': text,
    '--chart-4': muted,
    '--chart-5': surface,
    // sidebar family (shadcn sidebar component tokens)
    '--sidebar': bg,
    '--sidebar-foreground': text,
    '--sidebar-primary': accent,
    '--sidebar-primary-foreground': bg,
    '--sidebar-accent': accent2,
    '--sidebar-accent-foreground': text,
    '--sidebar-border': `color-mix(in srgb, ${muted} 25%, transparent)`,
    '--sidebar-ring': accent,
  }
  // `8`, `0.5rem`, `12px` → px form (the radius-sm/md/lg vars derive from --radius)
  if (spec.radius) {
    const m = /^([\d.]+)\s*(px|rem)?$/u.exec(spec.radius.trim())
    if (m) vals['--radius'] = m[2] === 'rem' ? `${(Number(m[1]) * 16).toFixed(0)}px` : `${m[1]}px`
  }
  // M round: the texture-skin mode drives the document-level background
  // texture + radius signature via `data-aek-mode` (index.css [data-aek-mode]).
  if (spec.mode) root.setAttribute('data-aek-mode', spec.mode)
  else root.removeAttribute('data-aek-mode')
  root.classList.toggle('dark', !!spec.dark)
  // M round fix: `sans` resolves to NO inline override (the host's default
  // family already IS the sans look) — an earlier version wrote an empty
  // string into --font-sans, which invalidated the document's font stack.
  const stack = FONT_STACKS[spec.font ?? '']
  if (stack) set('--font-sans', stack)
  else root.style.removeProperty('--font-sans')
  for (const [k, v] of Object.entries(vals)) set(k, v)
  // next-themes' ThemeProvider re-asserts its class on its first post-mount
  // effect; re-assert ours one frame later so `dark:` utility variants in the
  // ported demos track the selected style, not the system appearance.
  requestAnimationFrame(() => { root.classList.toggle('dark', !!spec.dark) })
}

/** Undo a prior {@link applyAekTheme}: clear every inline token it can set,
 *  plus `data-aek-mode` and `--font-sans` — the host's CSS-base palette
 *  (:root / .dark in index.css) comes back into view. The dark class is
 *  left alone: it is owned by the host's ThemeProvider, not this bridge. */
export function clearAekTheme(): void {
  const root = document.documentElement
  for (const k of THEME_KEYS) root.style.removeProperty(k)
  root.style.removeProperty('--font-sans')
  root.removeAttribute('data-aek-mode')
}

/** Listen for the parent's theme messages (same-origin only). */
export function initAekThemeBridge(): void {
  window.addEventListener('message', (e: MessageEvent) => {
    if (e.origin !== window.location.origin) return
    const d = e.data as { type?: string; spec?: AekThemeSpec } | null
    if (d && d.type === 'aek-theme' && d.spec) applyAekTheme(d.spec)
  })
  // Mount handshake: ask the embedding console to (re)send its current spec,
  // in case our own load finished after the parent's first post had already
  // been dropped. The parent answers with `{ type: 'aek-theme', spec }`.
  window.parent.postMessage({ type: 'aek-art-theme-request' }, window.location.origin)
}
