/**
 * `aek-quick-prompt` — declare the desktop aux-window for the quick-prompt SPA.
 *
 * BQ19-2/BQ19-6: the coraek host exposes `ctx.auxWindows`
 * (`AuxWindowRegistryService`), and the desktop shell polls the merged
 * manifest at `GET /api/aek/aux-windows` to materialize plugin-declared
 * native windows (global hotkey + floating BrowserWindow + `aekAux` bridge).
 * This module declares the quick-prompt window ("aekqg"): the user's
 * original aekqp hotkey window. The hotkey and window options are read from
 * the live `config.yaml` so the settings page's changes apply on the next
 * shell refresh; the defaults match aekqp (`Shift+Alt+D`, 500x800,
 * floating always-on-top).
 *
 * 声明桌面 aux-window：热键 / 窗口尺寸取自 config.yaml（设置页可改，
 * 下次壳刷新时生效），默认值与 aekqp 一致（Shift+Alt+D，500x800，置顶浮动）。
 *
 * @module @cheezmil/aek-quick-prompt/aux-window
 */

import type { Context } from '@deepseek-ai/cordis'
import type { AuxWindowDeclaration } from '@cheezmil/coraek'
import type { QuickPromptService } from './service.js'
import { QUICK_PROMPT_WEB_UI_PATH } from './web-ui.js'

/** The stable aux-window id ("aekqg" — the original aekqp window). */
export const QUICK_PROMPT_AUX_ID = 'aekqg'

/** aekqp's default global hotkey (config.yaml `shortcut` absent/empty). */
export const QUICK_PROMPT_DEFAULT_HOTKEY = 'Shift+Alt+D'

/**
 * The structural spelling of the coraek `auxWindows` registry that this
 * plugin consumes.  The real service (`AuxWindowRegistryService`) extends
 * cordis `Service` and self-registers as `ctx.auxWindows`; we only need
 * the `declare` method, so the structural type avoids a runtime import
 * of the concrete class (which would couple the plugin to coraek's
 * internal class identity).
 */
type AuxWindowsRegistry = {
  declare(decl: AuxWindowDeclaration): void
}

/**
 * Declare (or replace) the quick-prompt aux window on the host registry.
 *
 * `auxWindows` is declared in the module-level `inject` list, so cordis
 * activation waits for coraek to provide the registry before calling
 * `apply()`.  Typed property access (`ctx.auxWindows`) is safe at
 * `apply()` time — no `ctx.effect` or `ctx.get` needed (each cordis fiber
 * has its own store; cross-fiber `ctx.get` returns `undefined`).
 *
 * The call is synchronous and never throws: a mis-shaped context (e.g. a
 * headless composition without coraek) simply has `auxWindows === undefined`
 * and the declaration is skipped.
 *
 * @param ctx - the host plugin context.
 * @param service - the live quick-prompt service (source of the hotkey/window options).
 */
export function declareQuickPromptAuxWindow(ctx: Context, service: QuickPromptService): void {
  const registry = (ctx as unknown as { auxWindows?: AuxWindowsRegistry }).auxWindows
  if (registry === undefined) return
  const cfg = service.getConfig()
  const hotkey =
    typeof cfg.shortcut === 'string' && cfg.shortcut.trim() !== ''
      ? cfg.shortcut.trim()
      : QUICK_PROMPT_DEFAULT_HOTKEY
  registry.declare({
    id: QUICK_PROMPT_AUX_ID,
    title: 'AEK Quick Prompt',
    hotkey,
    url: `${QUICK_PROMPT_WEB_UI_PATH}/`,
    width: cfg.window?.width,
    height: cfg.window?.height,
    alwaysOnTop: cfg.isAlwaysOnTop,
    showOnStartup: false,
    plugin: 'aek-quick-prompt',
  })
}
