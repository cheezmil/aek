/**
 * The SINGLE source of truth for every user-adjustable console setting.
 *
 * Design borrowed from the schema-form projects compared on 2026-11-09
 * (`rjsf-team/react-jsonschema-form`, `vantezzen/autoform`,
 * `eclipsesource/jsonforms`, `vazco/uniforms`): one declarative field
 * descriptor drives validation, the rendered control, the host key, the CSS
 * custom property and the reset value. Adding a setting means adding ONE row
 * here — no component edit, no hardcoded value in a JSX tree.
 *
 * We deliberately do NOT install one of those frameworks: AEK stores flat JSON
 * primitives in `<AEK_HOME>/preferences/aek-home.json`, uses CSS Modules, and
 * needs bespoke "slider + number box" controls. A ~100-line field registry is
 * the honest amount of machinery for that shape.
 *
 * @module @cheezmil/aek-home/src/client/settings-schema
 */
import type { PrefValue } from './preferences.tsx'

/** The four control shapes the generated settings page knows how to render. */
export type SettingKind = 'toggle' | 'range' | 'text' | 'select'

/** One select option. */
export interface SettingOption {
  /** Stored value. */
  value: string
  /** i18n key of its label. */
  labelKey: string
}

/** One declarative setting. */
export interface SettingField {
  /** Host preference key (`aek-home.*`). */
  key: string
  /** Which control to render. */
  kind: SettingKind
  /** Group id, used only for headings + in-page search. */
  group: 'sidebar' | 'navigation' | 'general' | 'motion' | 'websearch' | 'test'
    | 'skills' | 'prompts' | 'icons'
  /** i18n key of the visible label. */
  labelKey: string
  /** i18n key of the hint under the control. */
  hintKey?: string
  /** Value used until the host answers, and on reset. */
  default: PrefValue
  /** Range lower bound (may be negative). */
  min?: number
  /** Range upper bound. */
  max?: number
  /** Range step. */
  step?: number
  /** Unit suffix shown next to the number box. */
  unit?: string
  /** CSS custom property the value is written to, with `unit` appended. */
  cssVar?: string
  /** Select options. */
  options?: readonly SettingOption[]
}

/** All settings, in the order they appear on the generated page. */
export const SETTINGS_SCHEMA: readonly SettingField[] = [
  {
    key: 'aek-home.sidebarFontSize', kind: 'range', group: 'sidebar',
    labelKey: 'settings.sidebarFontSize', hintKey: 'settings.sidebarFontSizeHint',
    default: 14, min: 10, max: 24, step: 1, unit: 'px', cssVar: '--aek-sidebar-font-size',
  },
  {
    key: 'aek-home.sidebarWidth', kind: 'range', group: 'sidebar',
    labelKey: 'settings.sidebarWidth', hintKey: 'settings.sidebarWidthHint',
    default: 248, min: 180, max: 360, step: 2, unit: 'px', cssVar: '--aek-sidebar-width',
  },
  {
    key: 'aek-home.sidebarPadX', kind: 'range', group: 'sidebar',
    labelKey: 'settings.sidebarPadX', default: 14, min: 4, max: 32, step: 1,
    unit: 'px', cssVar: '--aek-sidebar-pad-x',
  },
  {
    key: 'aek-home.sidebarPadY', kind: 'range', group: 'sidebar',
    labelKey: 'settings.sidebarPadY', default: 10, min: 4, max: 28, step: 1,
    unit: 'px', cssVar: '--aek-sidebar-pad-y',
  },
  {
    key: 'aek-home.sidebarGap', kind: 'range', group: 'sidebar',
    labelKey: 'settings.sidebarGap', default: 6, min: 0, max: 20, step: 1,
    unit: 'px', cssVar: '--aek-sidebar-gap',
  },
  {
    key: 'aek-home.sidebarIconGap', kind: 'range', group: 'sidebar',
    labelKey: 'settings.sidebarIconGap', default: 10, min: 0, max: 24, step: 1,
    unit: 'px', cssVar: '--aek-sidebar-icon-gap',
  },
  {
    key: 'aek-home.sidebarRadius', kind: 'range', group: 'sidebar',
    labelKey: 'settings.sidebarRadius', default: 10, min: 0, max: 24, step: 1,
    unit: 'px', cssVar: '--aek-sidebar-radius',
  },
  {
    // A signed slider: negative values tighten the letter spacing, positive
    // values loosen it. Demonstrates the +/- range the user asked for.
    key: 'aek-home.sidebarLetterSpacing', kind: 'range', group: 'sidebar',
    labelKey: 'settings.sidebarLetterSpacing', default: 0, min: -2, max: 8, step: 0.5,
    unit: 'px', cssVar: '--aek-sidebar-letter-spacing',
  },
  {
    key: 'aek-home.logoVisible', kind: 'toggle', group: 'sidebar',
    labelKey: 'settings.logoVisible', hintKey: 'settings.logoVisibleHint', default: true,
  },
  {
    // X round: the W-round horizontal scroll added a bottom scrollbar the user
    // wants GONE by default (content still scrolls); this toggle brings it back.
    key: 'aek-home.sidebarHScroll', kind: 'toggle', group: 'sidebar',
    labelKey: 'settings.sidebarHScroll', hintKey: 'settings.sidebarHScrollHint', default: false,
  },
  {
    key: 'aek-home.logoVariant', kind: 'select', group: 'sidebar',
    labelKey: 'settings.logoVariant', default: 'mark',
    options: [
      { value: 'mark', labelKey: 'settings.logoVariant.mark' },
      { value: 'round', labelKey: 'settings.logoVariant.round' },
      { value: 'square', labelKey: 'settings.logoVariant.square' },
      { value: 'text', labelKey: 'settings.logoVariant.text' },
    ],
  },
  {
    key: 'aek-home.brandText', kind: 'text', group: 'sidebar',
    labelKey: 'settings.brandText', hintKey: 'settings.brandTextHint', default: 'AEK',
  },
  {
    key: 'aek-home.logoToggle', kind: 'toggle', group: 'navigation',
    labelKey: 'settings.logoToggle', hintKey: 'settings.logoToggleHint', default: true,
  },
  {
    key: 'aek-home.hoverExpand', kind: 'toggle', group: 'navigation',
    labelKey: 'settings.hover', hintKey: 'settings.hoverHint', default: true,
  },
  {
    key: 'aek-home.drawerExpanded', kind: 'toggle', group: 'navigation',
    labelKey: 'settings.drawerExpanded', hintKey: 'settings.drawerExpandedHint', default: true,
  },
  {
    // Y round: the sidebar's floating refresh/pin action box fades in and out
    // on hover; this switch turns the animation off (instant show / hide).
    key: 'aek-home.navActionsFade', kind: 'toggle', group: 'navigation',
    labelKey: 'settings.navActionsFade', hintKey: 'settings.navActionsFadeHint', default: true,
  },
  {
    // Disabling a plugin takes its routes down immediately, so the switch asks
    // for a second click by default. Users who disable plugins often can turn
    // that off here instead of being stuck with a confirm step forever.
    key: 'aek-home.confirmPluginDisable', kind: 'toggle', group: 'general',
    labelKey: 'settings.confirmPluginDisable', hintKey: 'settings.confirmPluginDisableHint',
    default: true,
  },
  {
    // I round: the commit mode of the settings draft layer. OFF (default) =
    // edits stage in the draft and only reach the host via "save all" / the
    // per-item save in the changed-items box; ON = every edit commits at
    // once (the pre-I-round behaviour). This row itself writes IMMEDIATELY
    // (it defines how saving works, so it must never wait for the very
    // thing it configures).
    key: 'aek-home.autoSave', kind: 'toggle', group: 'general',
    labelKey: 'settings.autoSave', hintKey: 'settings.autoSaveHint',
    default: false,
  },
  {
    // J round: how the changed-items box closes. OFF (default) = only the
    // toolbar badge toggles it (outside clicks / ESC keep it open, so the
    // user can read the list and act on it); ON = outside click / ESC
    // dismisses it. Like auto-save this is a UI BEHAVIOUR, so the row
    // itself writes IMMEDIATELY (persisted value, not the draft).
    key: 'aek-home.dirtyPopoverOutsideClose', kind: 'toggle', group: 'general',
    labelKey: 'settings.dirtyOutsideClose', hintKey: 'settings.dirtyOutsideCloseHint',
    default: false,
  },
  {
    // K round: the dedicated TEST row. It is a REAL schema field (so it
    // stages / commits through the exact same draft system as every other
    // setting) but is wired to NO other code — changing it does nothing to
    // the app. It exists so a human or an agent can exercise the settings
    // machinery (dirty chip, changed-items box, undo, save-all) without
    // ever touching a real setting (the I/J round lesson: testing on real
    // rows left fontSize=24 in the user's data root).
    key: 'aek-home.testOption', kind: 'text', group: 'test',
    labelKey: 'settings.testOption', hintKey: 'settings.testOptionHint',
    default: '',
  },
  {
    // Path display style (Q round): the console shows host-absolute paths
    // (providers.yml, plugin dirs, …). The default shortens the home prefix to
    // `~/` (posix) or `%USERPROFILE%\` (Windows, backslashes); "full" keeps the
    // raw absolute path. Copy buttons always copy the RAW path.
    key: 'aek-home.pathStyle', kind: 'select', group: 'general',
    labelKey: 'settings.pathStyle', hintKey: 'settings.pathStyleHint',
    default: 'abbreviated',
    options: [
      { value: 'abbreviated', labelKey: 'settings.pathStyle.abbreviated' },
      { value: 'full', labelKey: 'settings.pathStyle.full' },
    ],
  },
  {
    // 2026-11-19: the app-level MOTION kill switch. AEK deliberately ignores
    // the OS "reduce motion" setting for cross-platform consistency, so a
    // user who wants zero front-end motion needs an AEK-owned switch: when
    // on, the console root gets the `aek-no-motion` class and index.css
    // crushes every transition / animation / delay to 0.01ms app-wide.
    // Like every setting it stages in the draft layer and lands on commit.
    key: 'aek-home.disableMotion', kind: 'toggle', group: 'motion',
    labelKey: 'settings.disableMotion', hintKey: 'settings.disableMotionHint',
    default: false,
  },
  {
    // BT round (m12567 ①): the style-gallery skin-switch transition (the
    // BS-4 whole-window glide) is OFF by default — the user felt it janky
    // ("太卡了"). When on, artGlobalTheme.applyGlobalTheme adds the one-shot
    // `.aek-skin-anim` class on <html> around each palette write; when off
    // the swap is instant. The gallery panel reads this pref live and syncs
    // it into the artGlobalTheme module flag.
    key: 'aek-home.skinAnim', kind: 'toggle', group: 'motion',
    labelKey: 'settings.skinAnim', hintKey: 'settings.skinAnimHint',
    default: false,
  },
  {
    // BJ round (m04565): the row-actions hover card's fade duration. The BG
    // round moved show/hide into a JS hover-intent timer; the fade ITSELF is
    // CSS (`.aek-row-actions` in index.css) and this variable carries the
    // user's ms into it (0 = instant show / hide). Default 200ms = a clearly
    // perceptible 渐隐渐现 (the 150ms the card shipped with read as "no
    // fade" to the user).
    key: 'aek-home.animHoverFade', kind: 'range', group: 'motion',
    labelKey: 'settings.animHoverFade', hintKey: 'settings.animHoverFadeHint',
    default: 200, min: 0, max: 500, step: 25, unit: 'ms', cssVar: '--aek-row-actions-fade',
  },
  {
    // BJ round (m04565): the hover-intent GRACE window (ms) after the pointer
    // leaves the row AND the card before the hide starts. It exists so the
    // cursor can cross the 8px gap between row and card and cancel the hide;
    // 0 = hide the instant the pointer leaves. Driven into RowActionsFloat
    // as a prop (a JS timer, so no CSS variable).
    key: 'aek-home.animHoverGrace', kind: 'range', group: 'motion',
    labelKey: 'settings.animHoverGrace', hintKey: 'settings.animHoverGraceHint',
    default: 350, min: 0, max: 1000, step: 50, unit: 'ms',
  },
  {
    // BJ round (m04565): the skin-switch glide DURATION (ms), effective while
    // the `skinAnim` switch is on (0 = instant swap even with the switch on).
    // artGlobalTheme.setSkinAnimMs carries the value: the module timer uses
    // it and it writes the `--aek-skin-anim-ms` CSS variable on <html> (the
    // `.aek-skin-anim` class lives on <html>, so a layout-root variable from
    // sidebarCssVars could not reach it — hence no cssVar on this field).
    key: 'aek-home.skinAnimMs', kind: 'range', group: 'motion',
    labelKey: 'settings.skinAnimMs', hintKey: 'settings.skinAnimMsHint',
    default: 320, min: 0, max: 1000, step: 20, unit: 'ms',
  },
  {
    // A round: the per-plugin route rail (PluginSubNav) width. Dragging the
    // rail's right edge writes this pref; the CSS variable below carries the
    // number into the layout, same as every other sidebar metric.
    key: 'aek-home.pluginRailWidth', kind: 'range', group: 'sidebar',
    labelKey: 'settings.pluginRailWidth', hintKey: 'settings.pluginRailWidthHint',
    default: 200, min: 140, max: 360, step: 2, unit: 'px', cssVar: '--aek-plugin-rail-width',
  },
  {
    // A round addendum: the compact icon-only column width used while the
    // rail's labels are hidden. Settings-owned (no CSS variable — the value
    // drives PluginSubNav's layout property directly).
    key: 'aek-home.pluginRailCompactWidth', kind: 'range', group: 'sidebar',
    labelKey: 'settings.pluginRailCompactWidth', hintKey: 'settings.pluginRailCompactWidthHint',
    default: 64, min: 48, max: 96, step: 2, unit: 'px',
  },
  {
    // BI round: the plugin rail's per-axis scrollbars are HIDDEN by default
    // (the content still scrolls) — these two toggles bring each bar back,
    // the plugin-rail twin of the main rail's `aek-home.sidebarHScroll`.
    key: 'aek-home.pluginRailHScroll', kind: 'toggle', group: 'sidebar',
    labelKey: 'settings.pluginRailHScroll', hintKey: 'settings.pluginRailHScrollHint', default: false,
  },
  {
    key: 'aek-home.pluginRailVScroll', kind: 'toggle', group: 'sidebar',
    labelKey: 'settings.pluginRailVScroll', hintKey: 'settings.pluginRailVScrollHint', default: false,
  },
  {
    // A round: base switch for the plugin route rail's bottom operation hint
    // ("single-click the main rail row = show/hide this rail; double-click =
    // hide the labels"). The hint can also be dismissed inline with its ×;
    // flipping this ON re-arms it.
    key: 'aek-home.railHint', kind: 'toggle', group: 'navigation',
    labelKey: 'settings.railHint', hintKey: 'settings.railHintHint', default: true,
  },
  {
    // BI round: the content column's padding (was a hard-coded px-20 / py-12
    // the user found too wide). The CSS variable lands on the layout root
    // through `sidebarCssVars`; index.css drives the main column off it, and
    // small screens keep their fixed padding (see `.aek-content-main`).
    key: 'aek-home.contentPad', kind: 'range', group: 'general',
    labelKey: 'settings.contentPad', hintKey: 'settings.contentPadHint',
    default: 24, min: 0, max: 64, step: 2, unit: 'px', cssVar: '--aek-content-pad',
  },
  {
    // BQ round (m10857 item 5): the base appearance of the whole webui —
    // light (default) / dark / auto (follows the OS color scheme). The
    // value is persisted like every other setting; base-theme.ts applies
    // the `.dark` class on <html> (index.css carries the dark palette).
    key: 'aek-home.baseTheme', kind: 'select', group: 'general',
    labelKey: 'settings.baseTheme', hintKey: 'settings.baseThemeHint',
    default: 'light',
    options: [
      { value: 'light', labelKey: 'settings.baseTheme.light' },
      { value: 'dark', labelKey: 'settings.baseTheme.dark' },
      { value: 'auto', labelKey: 'settings.baseTheme.auto' },
    ],
  },
  {
    // BQ32-4: global shortcut that pops up the AEK main (electron) window.
    // Free-text accelerator (e.g. `Cmd+Shift+E` on macOS, `Ctrl+Shift+E` on
    // Windows/Linux — Electron `globalShortcut` grammar). Persisted to the
    // slot preferences file; the shell polls it every 30s and (re)registers
    // the global shortcut live. Empty = disabled.
    key: 'aek-home.shellHotkey', kind: 'text', group: 'general',
    labelKey: 'settings.shellHotkey', hintKey: 'settings.shellHotkeyHint',
    default: '',
  },
]

/**
 * Plugin-owned setting rows (Q round: "each plugin gets its own settings
 * page, not one giant Settings page"). A page appears only when a plugin
 * actually has user-facing settings — no empty shells. The Web Search plugin
 * owns the ranking refresh interval; its display filters stay on the search
 * page itself.
 */
export const WEBSEARCH_SETTINGS_SCHEMA: readonly SettingField[] = [
  {
    // Y round: the "不进行任何排行分类" switch — when on, the Web Search page
    // shows a flat provider list: no tier groups, no ranks, no filters and
    // no ranking traffic at all (the refresh interval below is moot).
    key: 'aek-home.websearch.noRanking', kind: 'toggle', group: 'websearch',
    labelKey: 'settings.websearchNoRanking', hintKey: 'settings.websearchNoRankingHint', default: false,
  },
  {
    key: 'aek-home.websearch.rankingTtlHours', kind: 'range', group: 'websearch',
    labelKey: 'settings.websearchRankingTtl', hintKey: 'settings.websearchRankingTtlHint',
    default: 24, min: 1, max: 168, step: 1, unit: 'h',
  },
  {
    // E round: moved out of the host's basic settings ("基础设置不能包含插件
    // 自身的设置") — the key-pool retention is a Web Search plugin setting
    // (aek-websearch `key-pool.ts` reads it). The KEY is unchanged, so stored
    // values survive the move.
    key: 'aek-home.keyRetentionDays', kind: 'range', group: 'websearch',
    labelKey: 'settings.keyRetentionDays', hintKey: 'settings.keyRetentionDaysHint',
    default: 7, min: 1, max: 90, step: 1, unit: 'd',
  },
]

/**
 * R2 round: the webui plugin-rail CONTRACT — every AEK plugin that has a
 * webui face owns a settings page on its family rail (the rail's synthetic
 * "{name}首页" row is the home page). One schema per plugin; a page whose
 * schema is EMPTY still renders (its honest empty state), the rail contract
 * never drops a page.
 *
 * Skill Manager: the one field its plugin `Config` declares — the hub root
 * override (the host-service face is deferred; the value persists on the
 * host and the CLI env / default rules stay in force).
 * Prompt Manager: the plugin's `Config` schema is EMPTY (v1 fixed-root
 * engine) → the page is its empty state, exactly what "no user-adjustable
 * fields yet" means.
 * Icon Manager: a CLI-only capability (A2) → no webui settings surface.
 */
export const SKILLS_SETTINGS_SCHEMA: readonly SettingField[] = [
  {
    key: 'aek-home.aeksm.home', kind: 'text', group: 'skills',
    labelKey: 'settings.skillHubHome', hintKey: 'settings.skillHubHomeHint',
    default: '',
  },
  {
    key: 'aek-home.aeksm.distributeMode', kind: 'select', group: 'skills',
    labelKey: 'settings.skillsDistributeMode', hintKey: 'settings.skillsDistributeModeHint',
    default: 'auto',
    options: [
      { value: 'auto', labelKey: 'settings.skillsDistributeMode.auto' },
      { value: 'symlink', labelKey: 'settings.skillsDistributeMode.symlink' },
      { value: 'copy', labelKey: 'settings.skillsDistributeMode.copy' },
    ],
  },
]

export const PROMPTS_SETTINGS_SCHEMA: readonly SettingField[] = []

export const ICONS_SETTINGS_SCHEMA: readonly SettingField[] = []

/** BO round (m07690 item 7): the style gallery — nothing to configure yet. */
export const ART_SETTINGS_SCHEMA: readonly SettingField[] = []

/**
 * Every schema row that participates in "restore defaults" (Q round: the
 * reset backs up the live settings file first, then writes these defaults;
 * the undo banner calls the host restore route).
 * @returns the combined base + plugin rows.
 */
export function allSettingFields(): readonly SettingField[] {
  return [...SETTINGS_SCHEMA, ...WEBSEARCH_SETTINGS_SCHEMA, ...SKILLS_SETTINGS_SCHEMA]
}

/**
 * Clamp and round one raw value to a field's declared range.
 * @param field - the field descriptor.
 * @param raw - untrusted value (from the host or a number input).
 * @returns a valid value for the field.
 */
export function coerce(field: SettingField, raw: unknown): PrefValue {
  if (field.kind === 'toggle') return raw === true || raw === 'true' ? true : (raw === false || raw === 'false' ? false : field.default)
  if (field.kind === 'range') {
    const numeric = typeof raw === 'number' ? raw : Number(raw)
    if (!Number.isFinite(numeric)) return field.default
    const min = field.min ?? 0
    const max = field.max ?? 100
    return Math.min(max, Math.max(min, numeric))
  }
  if (field.kind === 'select') {
    const value = typeof raw === 'string' ? raw : field.default
    return field.options?.some(option => option.value === value) === true ? value : field.default
  }
  return typeof raw === 'string' ? raw : field.default
}

/**
 * Build the inline CSS custom properties for the sidebar from the current
 * settings map. Only fields declaring `cssVar` contribute.
 * @param values - current settings.
 * @returns a React-compatible style record with custom properties.
 */
export function sidebarCssVars(values: Record<string, PrefValue>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const field of SETTINGS_SCHEMA) {
    if (field.cssVar === undefined) continue
    const value = coerce(field, values[field.key] ?? field.default)
    out[field.cssVar] = `${String(value)}${field.unit ?? ''}`
  }
  return out
}
