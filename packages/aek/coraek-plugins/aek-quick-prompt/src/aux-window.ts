/**
 * `aek-quick-prompt` — declare the desktop aux-window for the quick-prompt SPA.
 *
 * BQ19-2/BQ19-6: the coraek host exposes `ctx.auxWindows`
 * (`AuxWindowRegistryService`), and the desktop shell polls the merged
 * manifest at `GET /api/aek/aux-windows` to materialize plugin-declared
 * native windows (global hotkey + floating BrowserWindow + `aekAux` bridge).
 * This module declares the quick-prompt window ("aekqg"): the user's
 * original aekqp hotkey window. The hotkey and window options are read from
 * the live `config.json5` so the settings page's changes apply on the next
 * shell refresh; the defaults match aekqp (`Alt+Shift+G`, 393x800 since
 * BQ29 export-defaults, floating always-on-top).
 *
 * 声明桌面 aux-window：热键 / 窗口尺寸取自 config.json5（设置页可改，
 * 下次壳刷新时生效），默认值与 aekqp 一致（Alt+Shift+G，BQ29 起 393x800，置顶浮动）。
 *
 * @module @cheezmil/aek-quick-prompt/aux-window
 */

import type { Context } from '@deepseek-ai/cordis'
import type { QuickPromptService } from './service.js'
import { QUICK_PROMPT_WEB_UI_PATH } from './web-ui.js'

/**
 * Structural spelling of the coraek `AuxWindowDeclaration` (mirror of
 * `packages/aek/base/coraek/src/aux-windows-api.ts`).  Kept local on
 * purpose: in the frozen release tree coraek's `lib/types` backfill runs
 * AFTER the plugin tsc builds, so importing the fresh type export from
 * `@cheezmil/coraek` would fail on a cold stable checkout (TS2305) while
 * the structural spelling always compiles.  The real declaration is still
 * validated by the host registry at `declare()` time.
 */
export type AuxWindowDeclaration = {
  /** Stable unique id, e.g. `'aekqg'`. Re-declaring replaces in place. */
  id: string
  /** Window title. */
  title: string
  /** Electron globalShortcut accelerator, e.g. `'Alt+Shift+G'`. */
  hotkey: string
  /** SPA path under the host origin, e.g. `'/ui/quick-prompt/'`. */
  url: string
  /** Initial width in DIP (default 560 when omitted). */
  width?: number
  /** Initial height in DIP (default 720 when omitted). */
  height?: number
  /** Floating always-on-top (macOS 'floating' level; default true). */
  alwaysOnTop?: boolean
  /** Whether the window is revealed on shell start (default false). */
  showOnStartup?: boolean
  /**
   * Shared top-bar chrome (BQ22-2): `true` (or omitted) = the shell wraps the
   * SPA in the host-served shared top bar; `false` = the plugin draws its own
   * chrome and the shell loads the SPA URL directly.
   */
  topBar?: boolean
  /** Declaring plugin name, for shell diagnostics. */
  plugin?: string
}

/** The stable aux-window id ("aekqg" — the original aekqp window). */
export const QUICK_PROMPT_AUX_ID = 'aekqg'

/** aekqp's default global hotkey (config.json5 `shortcut` absent/empty). */
export const QUICK_PROMPT_DEFAULT_HOTKEY = 'Alt+Shift+G'

/**
 * Convert the config-stored hotkey (react-hotkeys-hook framework format:
 * lowercase, `+` separated, `mod`/`meta`/`ctrl`/`alt`/`shift` tokens) into
 * an Electron `globalShortcut` accelerator.
 * 把 config 里存的快捷键（react-hotkeys-hook 框架格式：小写、`+` 分隔）
 * 转成 Electron globalShortcut accelerator：
 * - `mod` → `CommandOrControl`（Electron 跨平台别名，等价「mod」语义）
 * - `meta` → macOS `Command`（⌘ 在 Electron 里是 Command，不是 Meta）/ 其它平台 `Meta`
 * - `ctrl`/`control` → `Control`；`alt`/`option` → `Alt`；`shift` → `Shift`
 * - 主键原样大写（`enter`/`f5`/`g`/`5`…）
 * 旧式 title-case（"Alt+Shift+G"）token 大小写不敏感，同样兼容。
 */
export function toElectronAccelerator(hotkey: string): string {
  const isDarwin = process.platform === 'darwin'
  const tokens = hotkey
    .toLowerCase()
    .split('+')
    .map(t => t.trim())
    .filter(Boolean)
  const out = tokens.map((tok) => {
    switch (tok) {
      case 'mod':
        return 'CommandOrControl'
      case 'meta':
        return isDarwin ? 'Command' : 'Meta'
      case 'ctrl':
      case 'control':
        return 'Control'
      case 'alt':
      case 'option':
        return 'Alt'
      case 'shift':
        return 'Shift'
      default:
        return tok.toUpperCase()
    }
  })
  return out.join('+')
}

/** 纯修饰键（mod/meta/ctrl/control/alt/option/shift）集合，用于判断是否缺主键。 */
const MODIFIER_TOKENS = new Set(['mod', 'meta', 'ctrl', 'control', 'alt', 'option', 'shift'])

/**
 * 该快捷键是否含至少一个「主键」（非纯修饰键）。纯修饰键组合（如 "ctrl+alt"）
 * 没有可触发的主键，`globalShortcut.register` 会静默失败 → 快捷键死掉。
 * BQ24-BUGFIX：捕获逻辑曾产出这类垃圾值并落进 config，故宿主侧必须拦下。
 * 例外（BQ35-1）："X+X" 同修饰键对（如 "alt+alt"）不是垃圾值——壳把它路由到
 * HID 事件流双击检测器（双击该修饰键呼出窗口），见 `isDoubleTapHotkey`。
 */
export function hasPrimaryKey(hotkey: string): boolean {
  return hotkey
    .toLowerCase()
    .split('+')
    .map(t => t.trim())
    .filter(Boolean)
    .some(t => !MODIFIER_TOKENS.has(t))
}

/**
 * BQ35-1: 该快捷键是否为「X+X 同修饰键」双击触发器（react-hotkeys-hook 小写
 * 形式："alt+alt" / "option+option" / "command+command" / "ctrl+ctrl" /
 * "shift+shift" / "mod+mod"）。这类值没有主键但合法：壳按 "X+X" 识别后走
 * uiohook HID 事件流双击检测，不进 Carbon 加速器表（不受 OS 级双注册抖动
 * 与无主键限制影响）。
 */
export function isDoubleTapHotkey(hotkey: string): boolean {
  const tokens = hotkey
    .toLowerCase()
    .split('+')
    .map(t => t.trim())
    .filter(Boolean)
  return tokens.length === 2 && tokens[0] === tokens[1] && MODIFIER_TOKENS.has(tokens[0])
}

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
  // BQ24-BUGFIX：捕获 bug 曾把「纯修饰键、无主键」的垃圾值（如 "Shift+Shift"）
  // 存进 config.shortcut。这类值转成 electron accelerator 后没有主键，
  // globalShortcut.register 会静默失败 → 快捷键整体失效。故声明前用
  // hasPrimaryKey 拦下：缺主键就回落到默认快捷键，绝不让垃圾值进注册表。
  // BQ35-1 例外："X+X" 同修饰键对（如 "alt+alt"）是合法的「双击修饰键」
  // 触发器——壳按 "X+X" 路由到 uiohook HID 事件流双击检测（不进 Carbon
  // 加速器表），故也放行。
  const candidate =
    typeof cfg.shortcut === 'string' && cfg.shortcut.trim() !== ''
      ? cfg.shortcut.trim()
      : QUICK_PROMPT_DEFAULT_HOTKEY
  const hotkey =
    hasPrimaryKey(candidate) || isDoubleTapHotkey(candidate)
      ? toElectronAccelerator(candidate)
      : toElectronAccelerator(QUICK_PROMPT_DEFAULT_HOTKEY)
  registry.declare({
    id: QUICK_PROMPT_AUX_ID,
    title: 'AEK Quick Prompt',
    hotkey,
    url: `${QUICK_PROMPT_WEB_UI_PATH}/`,
    width: cfg.window?.width,
    height: cfg.window?.height,
    alwaysOnTop: cfg.isAlwaysOnTop,
    showOnStartup: false,
    // BQ23-3：插件必须明确声明是否需要顶部栏——快捷提示词 = 顶栏由 SPA 自绘
    // （壳 titleBarStyle:'hidden' 原生隐藏标题栏，SPA 顶层文档直载，
    // 顶栏 = 拖拽区 + 最小化/隐藏按钮，镜像主窗 ShellTitleBar 平台策略）。
    topBar: true,
    plugin: 'aek-quick-prompt',
  })
}
