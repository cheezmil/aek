/**
 * `@cheezmil/aekpuh` — host face of the aekpuh port-usage panels.
 *
 * The global port-usage registry (原 cheezmil-port-usage-history / cpuh) as a
 * coraek plugin: registers
 *   - `ctx.aekpuh` (the in-process port-usage service, `service.ts`), and
 *   - the REST routes under `/api/aek/aekpuh` (`routes.ts`) which the plugin
 *     SPA (served at `/ui/aekpuh` by `web-ui.ts`) and the desktop shell call.
 *
 * The CLI face is the same engine: `bin/aekpuh.mjs` → `lib/cli.js`
 * (ctx-free; data lives in the active slot's `aekpuh/` data root).
 *
 * This is a *function plugin*: named exports `name` / `inject` / `apply`,
 * no default export. No `Config` export — the plugin has no host config
 * schema; all data lives in the slot data root
 * (`<activeSlotHome>/aekpuh/aekpuh-port-usage-record.json5`), not in the host
 * config tree (the loader skips config validation when `Config` is absent).
 *
 * A1 (publishable): scheduled for global internet release. Changing A1 <->
 * A2 requires the user's explicit permission (`scripts/aek/plugin-class.mjs`).
 *
 * @module @cheezmil/aekpuh
 */

import type { Context } from '@deepseek-ai/cordis'
import { registerI18nResources } from '@cheezmil/coraek'
import { registerAekpuhApi } from './routes.js'
import { registerAekpuhWebUi, i18nSeedRootOf, AEKPUH_WEB_UI_PATH } from './web-ui.js'
import { AekPuhService } from './service.js'

/** Stable coraek plugin name. */
export const name = 'aekpuh'

/**
 * Seams consumed: `webServer` (REST routes + the `/ui/aekpuh` SPA).
 * Headless compositions (no `webServer`) skip both registrations.
 */
export const inject: string[] = ['webServer']

/** No Config export: the plugin has no host config schema. */

/**
 * Register `ctx.aekpuh` + the `/api/aek/aekpuh` routes + the SPA.
 * @param ctx - the host plugin context.
 * @param config - the host-resolved plugin config (v1: empty; no schema).
 */
export function apply(ctx: Context, config: Record<string, never> = {}): void {
  const service = new AekPuhService(ctx, config)
  registerAekpuhApi(ctx, service)
  registerAekpuhWebUi(ctx)
  // Hot-reload i18n: serve this plugin's locale catalogs at runtime (data-root
  // first, shipped seed fallback) so an edited copy needs no frontend rebuild.
  registerI18nResources(ctx, {
    spaPrefix: AEKPUH_WEB_UI_PATH,
    pluginId: 'aekpuh',
    seedDir: i18nSeedRootOf(),
  })
}

/** Re-exported for host code + tests. */
export { AekPuhService } from './service.js'
export { AekPuhEngine, AekPuhError, type AekPuhSnapshotMeta } from './engine.js'
export { registerAekpuhApi, AEKPUH_API_PREFIX, AEKPUH_PROTOCOL } from './routes.js'
export { registerAekpuhWebUi, AEKPUH_WEB_UI_PATH, distRootOf, i18nSeedRootOf } from './web-ui.js'
