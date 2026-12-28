/**
 * Type declarations for the `@cheezmil/coraek/i18n-usage` module (the
 * "ship → CONSUME" i18n usage gate, `i18n-usage.mjs`; same convention as
 * `i18n-resources.d.mts`).
 */

/**
 * i18n USAGE gate (W1–W4: wired / no-CJK / no-raw-UI / no-untranslated-EN),
 * scoped to a plugin's SPA source with the i18n module as the only copy home.
 * @param repoRoot - absolute repository root.
 * @returns result with per-rule violation counts.
 */
export declare function checkPluginI18nUsage(
  repoRoot: string
): {
  ok: boolean
  problems: string[]
  checked: number
  dead: number
  cjk: number
  rawui: number
  en: number
}
