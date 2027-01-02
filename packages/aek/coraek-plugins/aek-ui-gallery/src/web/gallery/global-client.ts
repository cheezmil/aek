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
