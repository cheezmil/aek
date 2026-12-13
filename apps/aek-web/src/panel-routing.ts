/**
 * Panel routing decisions — pure, so the URL/pref/facts interplay is pinned by
 * tests without a DOM (B round URL routing, provisional-trust fix round).
 *
 * The active panel is persisted as `aek-home.panel` (host pref) and mirrored
 * into the URL as `/<panelId>`. Plugin-declared panel ids only exist in the
 * host FACTS (`/api/aek/console/facts`), which land AFTER the pref map — so
 * at boot a persisted declared-panel value (`websearch`, …) must not be
 * rejected just because the facts are still in flight: that rejection is
 * what fell back to the default panel and clobbered the deep-linked URL.
 *
 * @module @cheezmil/aek-home/src/panel-routing
 */

/**
 * Parse the panel out of the URL PATHNAME (`/websearch` — clean path routing,
 * no `#`). The host web server answers every unknown clean path with the app
 * document (frontend-static SPA fallback), so a pasted or typed URL deep-links
 * straight to the panel.
 * @param pathname - `window.location.pathname`.
 * @param staticIds - the console's built-in panel ids (nav-model + `plugins`).
 * @param extraIds - plugin-declared panel ids (from the host facts); absent or
 *   empty while the facts have not landed yet.
 * @returns the panel id when the path names one, else `undefined`
 * (`'/'` = no panel named; the persisted pref decides).
 */
export function panelFromPath(
  pathname: string,
  staticIds: readonly string[],
  extraIds?: readonly string[],
): string | undefined {
  const id = pathname.replace(/^\/+/, '').replace(/\/+$/, '')
  if (id === '') return undefined
  if (staticIds.includes(id)) return id
  if (extraIds !== undefined && extraIds.includes(id)) return id
  return undefined
}

/**
 * Validate a persisted panel value against the KNOWN panel universe.
 *
 * While the host facts are still in flight (`factsPending`), ANY string
 * value is trusted PROVISIONALLY: it was validated against the facts the
 * moment it was written, and the facts are about to arrive to re-validate.
 * Rejecting it instead would flash the fallback panel and push the fallback
 * into the URL (the "refreshed and it jumped elsewhere" symptom). Once the
 * facts have settled, only static ids or ids the facts DECLARE pass; a stale
 * value (a plugin disabled since it was written) falls back gracefully.
 *
 * @param raw - the persisted value (host pref map `aek-home.panel`).
 * @param staticIds - built-in panel ids.
 * @param declaredIds - facts-declared panel ids (empty while facts pending).
 * @param factsPending - TRUE while the first facts read is still in flight.
 * @returns the panel id, or undefined to fall back.
 */
export function parsePanelId(
  raw: unknown,
  staticIds: readonly string[],
  declaredIds: readonly string[],
  factsPending: boolean,
): string | undefined {
  if (typeof raw !== 'string' || raw === '') return undefined
  if (staticIds.includes(raw)) return raw
  if (declaredIds.includes(raw)) return raw
  return factsPending ? raw : undefined
}
