/**
 * `@cheezmil/aek-quick-prompt` — host face of the aekqp quick-prompt pages.
 *
 * Filled-in version of the A1 scaffold: registers
 *   - `ctx.quickPrompt` (the in-process config + prompt-file service,
 *     `service.ts`), and
 *   - the REST routes under `/api/aek/quick-prompt` (`routes.ts`), which the
 *     plugin SPA (served at `/ui/quick-prompt` by the BQ19-4 SPA port) and
 *     the desktop aux-window call.
 *
 * This is a *function plugin*: named exports `name` / `inject` / `apply`,
 * no default export. No `Config` export — the plugin has no host config
 * schema; all data lives in the slot data root, not in the host config tree
 * (the loader skips config validation when `Config` is absent).
 *
 * A1 (publishable): scheduled for global internet release; no `private`
 * guard. Changing A1 <-> A2 requires the user's explicit permission
 * (`scripts/aek/plugin-class.mjs`).
 *
 * Host support (`aek.hosts`): `webui: true` (the SPA + REST routes run in
 * the webui shell), `electron: true` (the aux-window + trigger-click paste
 * engine of `apps/aek-desktop` host the windowed workflow).
 *
 * @module @cheezmil/aek-quick-prompt
 */

import type { Context } from '@deepseek-ai/cordis'
import { registerI18nResources } from '@cheezmil/coraek'
import { registerQuickPromptApi } from './routes.js'
import { registerQuickPromptWebUi, i18nSeedRootOf, QUICK_PROMPT_WEB_UI_PATH } from './web-ui.js'
import { declareQuickPromptAuxWindow } from './aux-window.js'
import { QuickPromptService } from './service.js'

/** Stable Coraek plugin name. */
export const name = 'aek-quick-prompt'

/**
 * Seams consumed: `webServer` (REST routes) and `auxWindows` (desktop
 * aux-window registry provided by coraek's `apply`). Both are structurally
 * read inside their respective modules (headless → no-op when `webServer`
 * is absent; the registry is present because coraek creates it
 * unconditionally, so `auxWindows` is always available in a web
 * composition). Declaring them in `inject` makes activation wait for
 * both, so `apply` can call `declareQuickPromptAuxWindow` synchronously.
 */
export const inject: string[] = ['webServer', 'auxWindows']

/** No Config export: the plugin has no host config schema. */

/**
 * Register `ctx.quickPrompt` + the `/api/aek/quick-prompt` routes.
 * @param ctx - the host plugin context.
 * @param config - the host-resolved plugin config (v1: empty; no schema).
 */
export function apply(ctx: Context, config: Record<string, never> = {}): void {
  const service = new QuickPromptService(ctx, config)
  // BQ33-4: warn once per host boot when a legacy (pre-v1-layout) config
  // still sits next to the live data root — edits to it have NO effect and
  // were the 2026-12-21 "hotkey 时好时坏" confounder (stale file claimed
  // `Shift+Alt+D` while the live v1 config held `alt+shift+g`).
  const seed = service.ensureSeeded()
  if (seed.legacyConfigPath !== undefined) {
    console.warn(
      `[aek-quick-prompt] legacy config ignored: ${seed.legacyConfigPath} is no longer read; `
      + `the active config is ${service.dataRoot()}/config.json5. `
      + 'Edits to the legacy file have no effect.',
    )
  }
  registerQuickPromptApi(ctx, service)
  registerQuickPromptWebUi(ctx)
  // Hot-reload i18n: serve this plugin's locale catalogs at runtime (data-root
  // first, shipped seed fallback) so an edited copy needs no frontend rebuild.
  registerI18nResources(ctx, {
    spaPrefix: QUICK_PROMPT_WEB_UI_PATH,
    pluginId: 'quick-prompt',
    seedDir: i18nSeedRootOf(),
  })
  // BQ19-6: declare the desktop aux-window ("aekqg") on the host registry;
  // the shell materializes it (global hotkey + floating window + aekAux
  // bridge). No-op without coraek's registry; never fatal to boot.
  declareQuickPromptAuxWindow(ctx, service)
}

/** Re-exported for host code + tests. */
export { QuickPromptService } from './service.js'
export { QuickPromptConfigStore, type SeedReport } from './config-store.js'
export {
  DEFAULT_QUICK_PROMPT_CONFIG,
  DEFAULT_LLM_CONFIG,
  type LlmConfig,
  type LlmModel,
  type LlmTranslateHistoryItem,
  type QuickPromptConfig,
} from './defaults.js'
export {
  PathEscapeError,
  CODE_PATH_ESCAPE,
  quickPromptDataRoot,
  resolvePromptPath,
} from './paths.js'
export { registerQuickPromptApi, QUICK_PROMPT_API_PREFIX, QUICK_PROMPT_PROTOCOL } from './routes.js'
export {
  registerQuickPromptWebUi,
  QUICK_PROMPT_WEB_UI_PATH,
  distRootOf,
  i18nSeedRootOf,
} from './web-ui.js'
export {
  declareQuickPromptAuxWindow,
  QUICK_PROMPT_AUX_ID,
  QUICK_PROMPT_DEFAULT_HOTKEY,
} from './aux-window.js'
