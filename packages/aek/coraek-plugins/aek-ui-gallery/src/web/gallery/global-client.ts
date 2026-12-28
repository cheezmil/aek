/**
 * BQ10: the SPA-side client of the host's whole-console skin engine
 * (`apps/aek-web/src/art-global-theme.ts`).
 *
 * The moved panel persists the SELECTED SPEC VALUE (JSON, not just the id —
 * the spec data now lives in the SPA, the host can no longer resolve ids
 * against it) under `GLOBAL_KEY` in localStorage. That storage is the
 * host-storage Proxy (src/web/host-storage.ts, installed by main.tsx), so the
 * write converges on `<AEK_HOME>/preferences/web-storage.json5` and the host's
 * own `bootGlobalTheme` reads it back on the next boot.
 *
 * For the LIVE session the SPA additionally posts the spec to the embedding
 * console (`{ type: 'aek-art-global-theme', spec }`); the host applies it to
 * its `<html>` immediately. A standalone page load (no embedding parent) is a
 * harmless no-op for the post.
 *
 * @module @cheezmil/aek-ui-gallery/src/web/gallery/global-client
 */
import { allSpecs, type StageSpec } from './spec.ts'

/** MUST stay byte-identical to the host art-global-theme.ts key. */
const GLOBAL_KEY = 'aek-art-global-theme'
const MSG_TYPE = 'aek-art-global-theme'

/** Post the spec up to the embedding console (no-op when standalone). */
const postHost = (spec: StageSpec | null): void => {
  if (window.parent === window) return
  window.parent.postMessage({ type: MSG_TYPE, spec }, window.location.origin)
}

/** Persist the spec value and push it live to the host engine. */
export const saveGlobalTheme = (spec: StageSpec): void => {
  try {
    window.localStorage.setItem(GLOBAL_KEY, JSON.stringify(spec))
  } catch {
    // storage unavailable (private mode / quota) — the live post still applies.
  }
  postHost(spec)
}

/** Clear the persisted spec and push the reset live to the host engine. */
export const resetGlobalTheme = (): void => {
  try {
    window.localStorage.removeItem(GLOBAL_KEY)
  } catch {
    // nothing persisted to remove.
  }
  postHost(null)
}

/**
 * m02094: post the selected entry's TONE up to the host so the host chrome and
 * the SPA stage flip together. The host's single base-appearance writer
 * (`setBaseAppearance` in apps/aek-web) handles `aek-set-base-theme`. Every
 * entry pick (base or texture) carries its `spec.dark`, so the host
 * `aek-home.baseTheme` always equals the selected skin's tone — the console
 * can never read half-dark / half-light. No-op when the SPA is the top
 * document (no embedding host to talk to).
 */
export const postHostBaseTheme = (dark: boolean): void => {
  if (window.parent === window) return
  window.parent.postMessage({ type: 'aek-set-base-theme', theme: dark ? 'dark' : 'light' }, window.location.origin)
}

/**
 * The persisted spec id (null when the default look is active).
 *
 * Legacy note (pre-BQ10): the host engine persisted a BARE spec id string under
 * this key (e.g. "style-aec-base"). The SPA moved to persisting the full spec
 * VALUE (JSON — the spec data no longer exists host-side), so on first read a
 * bare-id value is resolved against allSpecs() and migrated to its JSON form
 * (which is what the host's bootGlobalTheme can parse on its next boot).
 * Unknown bare ids are dropped as stale.
 */
export const globalThemeId = (): string | null => {
  let raw: string | null
  try {
    raw = window.localStorage.getItem(GLOBAL_KEY)
  } catch {
    return null
  }
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { id?: unknown } | null
    if (parsed !== null && typeof parsed === 'object' && typeof parsed.id === 'string') {
      return parsed.id
    }
    return null
  } catch {
    // Not JSON: the legacy bare-id form. Migrate it once, in place.
    const id = raw
    const spec = allSpecs().find(s => s.id === id)
    if (spec) {
      try {
        window.localStorage.setItem(GLOBAL_KEY, JSON.stringify(spec))
      } catch {
        // migration is best-effort; the live post still carries the spec.
      }
      return id
    }
    try {
      window.localStorage.removeItem(GLOBAL_KEY)
    } catch {
      // already unreadable — nothing to clean up.
    }
    return null
  }
}
