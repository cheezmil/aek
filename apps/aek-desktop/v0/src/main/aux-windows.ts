/**
 * BQ19-6: the desktop shell's aux-window manager.
 *
 * The coraek host serves a merged manifest of plugin-declared auxiliary
 * windows at `GET /api/aek/aux-windows` (seam:
 * `@cheezmil/coraek` `AuxWindowRegistryService`, `aek-aux-windows/1`).
 * The shell — a thin client on the host — materializes each declaration as
 * a real native window:
 *
 *   - one floating `BrowserWindow` per declaration id (frameless, its own
 *     `window.aekAux` bridge, close == hide — the app lives on in the main
 *     console window);
 *   - one `globalShortcut` accelerator per declaration (the user's original
 *     aekqp hotkey, e.g. `Shift+Alt+D`) that toggles the window and pushes
 *     `aek-aux:window-shown` so the SPA can re-route on reveal;
 *   - per-window IPC for the `aekAux` bridge (window control, always-on-top,
 *     clipboard, accessibility gating).
 *
 * The host declares WHAT to open; the shell decides HOW (seam contract).
 * BQ35-1: an "X+X" same-modifier hotkey (e.g. `Alt+Alt`) is routed to the
 * HID event-stream double-tap detector (`./double-tap.js`, uiohook-napi)
 * instead of the Carbon accelerator table — an optional mode that is
 * inactive until a declaration uses that form. The uiohook AUTO-PASTE
 * (trigger-click) engine (`./trigger-click.js`) is wired in: on
 * `aek-aux:arm-trigger-click` it arms to synthesize the aekqp key chain into the target app;
 * the clipboard copy is done by the shell on `aek-aux:copy`; both features share one ref-counted uiohook feed.
 *
 * 插件声明要开什么窗（热键 / 尺寸 / 置顶），壳决定怎么开。BQ35-1："X+X"
 * 同修饰键热键（如 `Alt+Alt`）走 HID 事件流双击检测（uiohook-napi，可选，
 * 无人声明该形式时完全不跑）；自动粘贴（trigger-click）引擎已接入：布防后向
 * 目标应用合成 aekqp 按键链；两个特性共享一条引用计数 uiohook 事件流。
 */

import {
  BrowserWindow,
  app,
  clipboard,
  globalShortcut,
  ipcMain,
  screen,
  shell,
  systemPreferences,
} from 'electron'
import log from 'electron-log/main'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { doubleTapManager, doubleTapModifier, isDoubleTapHotkey } from './double-tap.js'
import { triggerClickEngine } from './trigger-click.js'

/** One host-declared aux window (structural mirror of the wire shape). */
interface AuxWindowSpec {
  id: string
  title: string
  hotkey: string
  url: string
  width?: number
  height?: number
  alwaysOnTop?: boolean
  showOnStartup?: boolean
  /**
   * BQ22-2 → BQ23-3: top-bar declaration. `true` (or absent) = the plugin's
   * SPA renders the public top bar (drag region + minimize/hide). `false` =
   * the plugin draws its own chrome; the shell still loads the SPA URL
   * directly with `titleBarStyle: 'hidden'` (the SPA controls all chrome).
   * The shell behavior is uniform: load SPA URL + `titleBarStyle: 'hidden'`.
   */
  topBar?: boolean
  plugin?: string
}

/** The options captured at `initAuxWindows` time (kept circular-import-free). */
export interface AuxWindowsOptions {
  /** The host origin the SPA + manifest live on (`CANONICAL_URL`). */
  canonicalUrl: string
  /** The slot name for `aek-aux:shell-meta`. */
  slot: string
  /**
   * BQ32-1: the per-slot directory the aux-window bounds are persisted to
   * (`<dir>/aux-windows-bounds.json`). Omitted = no position memory.
   */
  boundsDir?: string
}

/** BQ32-1: one aux window's last remembered bounds. */
interface AuxBounds {
  x?: number
  y?: number
  width?: number
  height?: number
}

interface AuxRuntime {
  specs: Map<string, AuxWindowSpec>
  windows: Map<string, BrowserWindow>
  /** webContents.id -> aux id (sender resolution for the IPC below). */
  senderIds: Map<number, string>
  /** aux id -> currently-registered accelerator. */
  hotkeys: Map<string, string>
  /** BQ35-1: aux id -> normalized modifier of a live "X+X" double-tap trigger. */
  doubleTaps: Map<string, string>
  /** BQ32-1: last remembered per-window bounds (restored on create, saved on move/resize). */
  bounds: Map<string, AuxBounds>
  /** BQ32-1: debounced save timers per window id. */
  boundsSaveTimers: Map<string, NodeJS.Timeout>
  /** BQ32-1: resolved `<dir>/aux-windows-bounds.json` path (null = no memory). */
  auxBoundsPath: string | null
  quitting: boolean
  refreshInFlight: boolean
}

const runtime: AuxRuntime = {
  specs: new Map(),
  windows: new Map(),
  senderIds: new Map(),
  hotkeys: new Map(),
  doubleTaps: new Map(),
  bounds: new Map(),
  boundsSaveTimers: new Map(),
  auxBoundsPath: null,
  quitting: false,
  refreshInFlight: false,
}

function isAuxSpec(value: unknown): value is AuxWindowSpec {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return typeof v.id === 'string'
    && typeof v.hotkey === 'string'
    && typeof v.url === 'string'
    && v.id.trim() !== ''
    && v.hotkey.trim() !== ''
}

/**
 * Fetch the merged aux-window manifest. `null` = the backend is not
 * answering (or the answer is unusable) — callers treat that as "try again
 * later", never fatal.
 */
async function fetchAuxManifest(opts: AuxWindowsOptions): Promise<AuxWindowSpec[] | null> {
  let body: unknown
  try {
    const response = await fetch(`${opts.canonicalUrl}/api/aek/aux-windows`, {
      signal: AbortSignal.timeout(3000),
    })
    if (!response.ok) {
      log.debug('aux-windows manifest not ready', { status: response.status })
      return null
    }
    body = await response.json()
  } catch (error) {
    log.debug('aux-windows manifest fetch failed (backend down?)', String(error))
    return null
  }
  const windows = (body as { windows?: unknown })?.windows
  if (!Array.isArray(windows)) {
    log.warn('aux-windows manifest has no windows[] list; ignoring')
    return null
  }
  return windows.filter(isAuxSpec)
}

function auxWindowForSender(senderId: number): BrowserWindow | undefined {
  const id = runtime.senderIds.get(senderId)
  if (id === undefined) return undefined
  const win = runtime.windows.get(id)
  return win !== undefined && !win.isDestroyed() ? win : undefined
}

function toggleAux(id: string): void {
  const win = runtime.windows.get(id)
  if (win === undefined || win.isDestroyed()) {
    // BQ36-1: without this line a dead/missing window is indistinguishable
    // from "the hotkey never fired" — the user's "快捷键失效" report with no
    // trace in the log was exactly this blind spot.
    log.warn('aux-window toggle dropped (no live window)', { id })
    return
  }
  if (win.isVisible()) {
    log.info('aux-window hidden by hotkey', { id, bounds: win.getBounds() })
    win.hide()
    return
  }
  if (win.isMinimized()) win.restore()
  const spec = runtime.specs.get(id)
  if (spec !== undefined && spec.alwaysOnTop !== false) win.setAlwaysOnTop(true, 'floating')
  // BQ32-2: `showInactive()` reveals the floating aux window WITHOUT activating
  // the whole app. The old `win.show() + win.focus()` path (macOS) activates
  // the app, which drags the main console window to the front too — the user
  // reported the aux hotkey "summoning the main interface". An always-on-top
  // floating panel does not need app activation to render on top; the user
  // clicks into it (one click) to give it keyboard focus.
  win.showInactive()
  log.info('aux-window shown by hotkey', { id, bounds: win.getBounds() })
  win.webContents.send('aek-aux:window-shown', { reason: 'hotkey' })
}

// ── BQ32-1: per-window position/size memory ───────────────────────────────
// The aux window is recreated on every URL change and on boot, so without
// persistence it always re-centers. We mirror the main window's
// `<slot>/desktop/window-bounds.json` pattern: remember each aux window's
// x/y/width/height and restore them on the next create.

/** True when the (x,y) top-left falls inside at least one display work area. */
function boundsOnScreen(b: AuxBounds): boolean {
  if (typeof b.x !== 'number' || typeof b.y !== 'number') return false
  try {
    const displays = screen.getAllDisplays()
    for (const display of displays) {
      const { x, y, width, height } = display.workArea
      if (b.x + 80 <= x + width && b.x + 80 >= x && b.y + 80 <= y + height && b.y + 80 >= y) {
        return true
      }
    }
  } catch { /* a transient display query failure just means "don't restore" */ }
  return false
}

/** Load the persisted bounds file once (called from `initAuxWindows`). */
function loadAuxBounds(): void {
  const path = runtime.auxBoundsPath
  if (path === null || !existsSync(path)) return
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    for (const [id, raw] of Object.entries(parsed)) {
      if (typeof raw !== 'object' || raw === null) continue
      const r = raw as Record<string, unknown>
      const b: AuxBounds = {}
      for (const k of ['x', 'y', 'width', 'height'] as const) {
        if (typeof r[k] === 'number' && Number.isFinite(r[k])) b[k] = r[k] as number
      }
      runtime.bounds.set(id, b)
    }
  } catch {
    log.debug('aux-window bounds read failed; using defaults', { path })
  }
}

/** Persist the current in-memory bounds (debounced 250ms per window). */
function scheduleAuxBoundsSave(id: string): void {
  if (runtime.auxBoundsPath === null || runtime.quitting) return
  const existing = runtime.boundsSaveTimers.get(id)
  if (existing !== undefined) clearTimeout(existing)
  const timer = setTimeout(() => {
    runtime.boundsSaveTimers.delete(id)
    const win = runtime.windows.get(id)
    if (win === undefined || win.isDestroyed()) return
    const [width, height] = win.getSize()
    const [x, y] = win.getPosition()
    runtime.bounds.set(id, { x, y, width, height })
    persistAuxBounds()
  }, 250)
  timer.unref?.()
  runtime.boundsSaveTimers.set(id, timer)
}

/** Write the whole in-memory bounds map to disk (idempotent, best-effort). */
function persistAuxBounds(): void {
  const path = runtime.auxBoundsPath
  if (path === null) return
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(Object.fromEntries(runtime.bounds), null, 2) + '\n', 'utf8')
  } catch {
    log.debug('aux-window bounds write failed', { path })
  }
}

/** Flush any pending debounced saves (quit path). */
function flushAuxBoundsSaves(): void {
  for (const timer of runtime.boundsSaveTimers.values()) clearTimeout(timer)
  runtime.boundsSaveTimers.clear()
  persistAuxBounds()
}

/**
 * BQ23-3: the URL the aux BrowserWindow loads — always the SPA URL directly
 * (top-level document, so `window.aekAux` is defined → `isAuxWindow` true →
 * the editor renders, not the home card). The native caption is hidden via
 * `titleBarStyle: 'hidden'`; the SPA draws its own top bar (drag region +
 * minimize/hide) when `topBar !== false`.
 */
function auxLoadUrl(spec: AuxWindowSpec, opts: AuxWindowsOptions): string {
  return new URL(spec.url, opts.canonicalUrl).toString()
}

function createAuxWindow(spec: AuxWindowSpec, opts: AuxWindowsOptions): void {
  // BQ23-3: mirror the main window's title-bar policy (index.ts:935
  // `titleBarStyle: 'hidden'`) — the native caption is hidden on every
  // platform; macOS keeps its traffic lights in the top-left, Windows /
  // Linux get no OS control strip. The SPA draws its own top bar (drag
  // region + minimize/hide buttons) when `topBar !== false`.
  // BQ32-1: restore the last remembered bounds for this window id (off-screen
  // saves are dropped so the window re-centers instead of vanishing).
  const remembered = runtime.bounds.get(spec.id)
  const restore = remembered !== undefined && boundsOnScreen(remembered) ? remembered : undefined
  const win = new BrowserWindow({
    width: restore?.width ?? spec.width ?? 560,
    height: restore?.height ?? spec.height ?? 720,
    ...(restore !== undefined
      ? { x: restore.x, y: restore.y }
      : {}),
    show: false,
    title: spec.title !== undefined && spec.title !== '' ? spec.title : spec.id,
    titleBarStyle: 'hidden',
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  })
  runtime.windows.set(spec.id, win)
  runtime.specs.set(spec.id, spec)
  runtime.senderIds.set(win.webContents.id, spec.id)
  if (spec.alwaysOnTop !== false) win.setAlwaysOnTop(true, 'floating')
  // BQ36-1: boot-time environment snapshot (window bounds + display count),
  // so a later "hotkey does nothing" report is diagnosable from the log
  // without the user re-testing.
  log.info('aux-window created', {
    id: spec.id,
    bounds: win.getBounds(),
    displays: screen.getAllDisplays().length,
  })
  // BQ32-1: remember where the user moves / resizes the window.
  win.on('move', () => { scheduleAuxBoundsSave(spec.id) })
  win.on('resize', () => { scheduleAuxBoundsSave(spec.id) })
  // Close == hide: the app lives on in the main console window; the hotkey
  // re-reveals. On quit the `close` event fires with `quitting` set.
  win.on('close', (event) => {
    if (runtime.quitting) return
    event.preventDefault()
    win.hide()
  })
  win.on('closed', () => {
    runtime.senderIds.delete(win.webContents.id)
    const current = runtime.windows.get(spec.id)
    if (current === win) runtime.windows.delete(spec.id)
  })
  const target = auxLoadUrl(spec, opts)
  void win.loadURL(target).catch(() => { /* the host may be down; the window stays hidden */ })
  if (spec.showOnStartup) {
    win.show()
    win.webContents.send('aek-aux:window-shown', { reason: 'startup' })
  }
}

function registerHotkey(spec: AuxWindowSpec): void {
  // BQ35-1: an "X+X" same-modifier hotkey (e.g. `Alt+Alt`) is a double-tap
  // trigger, NOT a Carbon accelerator — route it to the HID event-stream
  // detector. Every other value keeps the globalShortcut path.
  const isDoubleTap = isDoubleTapHotkey(spec.hotkey)

  // Drop the previous trigger of EITHER mode when the mode (or value)
  // changed, so a hotkey that flipped accelerator↔double-tap never leaves a
  // stale registration behind.
  const previousAccel = runtime.hotkeys.get(spec.id)
  const previousTap = runtime.doubleTaps.get(spec.id)
  if (isDoubleTap) {
    if (previousAccel !== undefined) globalShortcut.unregister(previousAccel)
    runtime.hotkeys.delete(spec.id)
    if (
      previousTap === doubleTapModifier(spec.hotkey)
      && doubleTapManager.isRunning()
    ) {
      // Same double-tap trigger, listener still live: idempotent no-op
      // (mirrors the BQ33-1 accelerator self-heal fast path).
      return
    }
    const registered = doubleTapManager.register(spec.id, spec.hotkey, () => {
      toggleAux(spec.id)
    })
    if (registered) {
      runtime.doubleTaps.set(spec.id, doubleTapModifier(spec.hotkey))
      log.info('aux-window double-tap hotkey registered', {
        id: spec.id,
        hotkey: spec.hotkey,
        modifier: runtime.doubleTaps.get(spec.id),
      })
    } else {
      // uiohook could not start (e.g. missing Accessibility permission); the
      // 30 s refresh retries. Not recorded, so the next refresh re-attempts.
      log.warn('aux-window double-tap hotkey registration failed (global input not live)', {
        id: spec.id,
        hotkey: spec.hotkey,
      })
    }
    return
  }

  // Plain accelerator path (unchanged behavior).
  if (previousTap !== undefined) {
    doubleTapManager.unregister(spec.id)
    runtime.doubleTaps.delete(spec.id)
  }
  const previous = previousAccel
  // Drop the old accelerator when the spec's hotkey changed.
  if (previous !== undefined && previous !== spec.hotkey) {
    globalShortcut.unregister(previous)
  }
  runtime.hotkeys.delete(spec.id)
  // BQ33-1: a once-successful registration can still be LOST at the OS level
  // (a sibling unregisterAll, macOS reclaim, or another app taking the same
  // accelerator while the Carbon layer let both "succeed" —
  // electron/electron#53770). Re-verify on every 30s refresh so the hotkey
  // self-heals within one poll instead of staying dead until a shell restart.
  if (previous === spec.hotkey && globalShortcut.isRegistered(spec.hotkey)) {
    runtime.hotkeys.set(spec.id, spec.hotkey)
    return
  }
  const registered = globalShortcut.register(spec.hotkey, () => {
    toggleAux(spec.id)
  })
  if (registered) {
    log.info('aux-window hotkey registered', { id: spec.id, hotkey: spec.hotkey })
    runtime.hotkeys.set(spec.id, spec.hotkey)
  } else {
    // Another app owns this accelerator (or it was just claimed); never
    // crash boot over a collision. Not recorded, so the next refresh retries.
    log.warn('aux-window hotkey registration failed (in use elsewhere)', { id: spec.id, hotkey: spec.hotkey })
  }
}

function unregisterHotkey(id: string): void {
  const accelerator = runtime.hotkeys.get(id)
  if (accelerator !== undefined) {
    globalShortcut.unregister(accelerator)
    runtime.hotkeys.delete(id)
  }
  // BQ35-1: also drop the double-tap trigger, if any.
  const tap = runtime.doubleTaps.get(id)
  if (tap !== undefined) {
    doubleTapManager.unregister(id)
    runtime.doubleTaps.delete(id)
  }
}

/**
 * Reconcile the live aux windows with the freshest manifest: new ids are
 * created, gone ids are destroyed + de-registered, and changed hotkeys /
 * URLs get a fresh window. Called on every backend down→up edge and once
 * at boot.
 */
export async function refreshAuxWindows(opts: AuxWindowsOptions): Promise<void> {
  if (runtime.refreshInFlight || runtime.quitting) return
  runtime.refreshInFlight = true
  try {
    const specs = await fetchAuxManifest(opts)
    if (specs === null) return
    const wanted = new Set(specs.map(s => s.id))
    // 1. Remove ids the manifest no longer declares.
    for (const [id, win] of [...runtime.windows]) {
      if (wanted.has(id)) continue
      unregisterHotkey(id)
      runtime.specs.delete(id)
      if (!win.isDestroyed()) win.destroy()
    }
    // 2. Create / replace the declared ones.
    for (const spec of specs) {
      registerHotkey(spec)
      const existing = runtime.windows.get(spec.id)
      const current = runtime.specs.get(spec.id)
      // BQ23-3: the load URL is always `spec.url` directly (top-level SPA
      // document), so only a change to `spec.url` rebuilds the window.
      const urlChanged = current !== undefined && current.url !== spec.url
      if (existing !== undefined && !existing.isDestroyed() && !urlChanged) continue
      if (existing !== undefined && !existing.isDestroyed()) existing.destroy()
      createAuxWindow(spec, opts)
    }
    log.info('aux-windows refreshed', { count: specs.length, ids: [...wanted] })
  } finally {
    runtime.refreshInFlight = false
  }
}

/** Register the `aek-aux:*` IPC surface (call once, before any window). */
export function initAuxWindows(opts: AuxWindowsOptions): void {
  // BQ27-2: clear this module's stale global shortcuts before we register
  // fresh ones. SELECTIVE on purpose (BQ33-2): a sibling registration owned
  // by index.ts (the BQ32-4 main-window hotkey, applied right before
  // initAuxWindows at boot) must survive init — a blanket unregisterAll()
  // here used to wipe it, leaving the shell hotkey dead until the 30s
  // interval re-applied it (the "works after a minute" flakiness).
  for (const accelerator of runtime.hotkeys.values()) {
    globalShortcut.unregister(accelerator)
  }
  runtime.hotkeys.clear()
  // BQ35-1: same for the double-tap triggers (empty at boot — defensive).
  doubleTapManager.unregisterAll()
  runtime.doubleTaps.clear()
  // BQ32-1: resolve + load the per-window bounds file (position memory).
  runtime.auxBoundsPath = opts.boundsDir !== undefined
    ? join(opts.boundsDir, 'aux-windows-bounds.json')
    : null
  loadAuxBounds()
  ipcMain.handle('aek-aux:shell-meta', () => ({
    platform: process.platform,
    slot: opts.slot,
    version: app.getVersion(),
  }))

  ipcMain.handle('aek-aux:window-control', (event, cmd: unknown) => {
    const win = auxWindowForSender(event.sender.id)
    // Non-aux senders (the main console) and unknown commands are no-ops:
    // the SPA bridge promises `void`, never a throw.
    if (win === undefined) return
    switch (cmd) {
      case 'minimize':
        win.minimize()
        break
      case 'maximize':
        if (win.isMaximized()) win.unmaximize()
        else win.maximize()
        break
      case 'close':
      case 'hide':
        // close == hide (the shell owns app lifetime; the hotkey re-reveals).
        win.hide()
        break
    }
  })

  ipcMain.handle('aek-aux:set-always-on-top', (event, on: unknown) => {
    const win = auxWindowForSender(event.sender.id)
    if (win !== undefined) win.setAlwaysOnTop(Boolean(on), 'floating')
  })

  // BQ25-7: apply the "快速窗口尺寸预设" (config `quickResizePreset`) to the
  // live aux window. The SPA titlebar icon calls this with the user's stored
  // width/height. No-op when the sender is not an aux window (e.g. the webui).
  ipcMain.handle('aek-aux:set-window-size', (event, w: unknown, h: unknown) => {
    const win = auxWindowForSender(event.sender.id)
    const width = typeof w === 'number' && Number.isFinite(w) ? Math.max(240, Math.round(w)) : undefined
    const height = typeof h === 'number' && Number.isFinite(h) ? Math.max(200, Math.round(h)) : undefined
    if (win === undefined || (width === undefined && height === undefined)) return false
    const [cw, chh] = win.getSize()
    win.setSize(width ?? cw, height ?? chh)
    return true
  })

  ipcMain.handle('aek-aux:copy', (event, text: unknown, options: unknown) => {
    if (typeof text !== 'string') return false
    const plainTextOnly = (options as { plainTextOnly?: boolean } | undefined)?.plainTextOnly === true
    if (plainTextOnly) {
      clipboard.writeText(text)
    } else {
      // Electron 44 typings type `write` as `ClipboardItem[]` only, but the
      // runtime plain-object form (aekqp's non-plainTextOnly branch: writes
      // the rich-text flavor some editors prefer on paste) still works.
      ;(clipboard as unknown as { write(item: { text: string }): void }).write({ text })
    }
    return true
  })

  // BQ19-6: the auto-paste engine. The SPA has already copied the composed
  // text to the clipboard on submit; it passes its current automation config
  // snapshot so the shell synthesizes the exact aekqp key chain into the
  // target app. The engine holds a ref-counted reference to the shared
  // uiohook feed (see input-feed.ts) so it coexists with the double-tap
  // listener. 自动粘贴引擎：SPA 已把组合文本写入剪贴板并传来当前自动化配置，壳
  // 据此向前台应用合成 aekqp 按键链；引擎对共享 uiohook feed 持引用计数引用。
  ipcMain.handle('aek-aux:arm-trigger-click', (event, reason: unknown, automation) => {
    const win = auxWindowForSender(event.sender.id)
    if (!win || win.isDestroyed()) {
      log.warn('arm-trigger-click: no live aux window for sender — not armed')
      return false
    }
    const live = triggerClickEngine.arm(automation ?? {}, win)
    log.info('arm-trigger-click: engine armed', { reason, live })
    return live
  })

  const accessibility = (): { trusted: boolean; platform: string } => ({
    trusted: process.platform === 'darwin'
      ? systemPreferences.isTrustedAccessibilityClient(false)
      : true,
    platform: process.platform,
  })

  ipcMain.handle('aek-aux:check-accessibility', () => accessibility())

  ipcMain.handle('aek-aux:open-accessibility-settings', () => {
    if (process.platform === 'darwin') {
      void shell.openExternal(
        'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
      )
    }
  })

  // The aekqp "ensure accessibility for paste" gate, reworked WITHOUT any
  // Electron native dialog (AGENTS §5): the OS-level trust prompt is the
  // only system surface, and it is exactly what the main shell's
  // registerAccessibility() already uses on boot.
  ipcMain.handle('aek-aux:ensure-accessibility', () => {
    if (process.platform !== 'darwin') return true
    if (systemPreferences.isTrustedAccessibilityClient(false)) return true
    const trusted = systemPreferences.isTrustedAccessibilityClient(true)
    if (!trusted) {
      void shell.openExternal(
        'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
      )
    }
    return trusted
  })
}

/** Close every aux window + drop every hotkey (app quit path). */
export function disposeAuxWindows(): void {
  runtime.quitting = true
  for (const id of [...runtime.windows.keys()]) unregisterHotkey(id)
  // BQ32-1: flush pending position saves before the windows are destroyed.
  flushAuxBoundsSaves()
  for (const win of [...runtime.windows.values()]) {
    if (!win.isDestroyed()) win.destroy()
  }
  runtime.windows.clear()
  runtime.specs.clear()
  runtime.senderIds.clear()
  globalShortcut.unregisterAll()
  // BQ35-1: drop the double-tap triggers + stop the uiohook listener.
  doubleTapManager.unregisterAll()
  runtime.doubleTaps.clear()
  // BQ19-6: drop the auto-paste engine's mousedown listener + feed reference.
  // 释放自动粘贴引擎的 mousedown 监听与 feed 引用。
  triggerClickEngine.dispose()
}
