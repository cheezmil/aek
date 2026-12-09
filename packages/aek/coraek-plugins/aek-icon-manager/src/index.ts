/**
 * `@cheezmil/aek-icon-manager` — the icon-manager plugin entry.
 *
 * The icon manager has no in-host engine (the `aekim` CLI owns its
 * read/inspect commands; the open-source catalogs are vendored data files,
 * not a service). The plugin face is the web-UI seam only: it mounts the
 * built SPA (`dist/`) on the host webserver under `/ui/icons`, so the
 * console's declared `aek.panels` rows (the icons family + its five
 * curated-set sub-rows + the settings row) render an iframe into this
 * document instead of any host-side plugin code.
 *
 * 类型导入来源：
 *   使用 `@cheezmil/coraek/types` 而非 `@deepseek-ai/cordis`，
 *   这是 AEK 插件的统一规范。
 *
 * @module @cheezmil/aek-icon-manager
 */

import type { Context } from '@cheezmil/coraek/types'
import { registerIconsWebUi } from './web-ui.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'aek-icon-manager'

/** The seams this plugin mounts: the composition's web server. */
export const inject = ['webServer'] as const

/**
 * Register the `/ui/icons` SPA route on the current host (no-op when
 * headless — the CLI face still works in compositions without a
 * web server).
 * @param ctx - the plugin context.
 */
export function apply(ctx: Context): void {
  registerIconsWebUi(ctx)
}

export { registerIconsWebUi, ICONS_WEB_UI_PATH, distRootOf } from './web-ui.js'
