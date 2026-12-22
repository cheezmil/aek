import { app, BrowserWindow, globalShortcut, ipcMain, Menu, screen, session, shell, systemPreferences } from 'electron'
import { spawn, spawnSync } from 'node:child_process'
import type { ShellInstallResult } from '../preload/index.cts'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { resolveAekHome } from '@cheezmil/coraek/home'
import { bindHost, isSlot, resolveSlot, slotConfig, slotHome } from '@cheezmil/coraek/slots'
import { readShellCdpPort } from '@cheezmil/coraek/shell-cdp'
import { readJson5Store, writeJson5Store } from '@cheezmil/coraek/json5'
import { readSlotLock, writeSlotLock, clearSlotLock, isPidAlive } from '@cheezmil/coraek/slot-lock'
import log from 'electron-log/main'
import { disposeAuxWindows, initAuxWindows, refreshAuxWindows } from './aux-windows.js'

const APP_ROOT = join(fileURLToPath(import.meta.url), '../..')

/**
 * V round (2026-11-13, observed with the shell spawned by `slots.mjs`):
 * the launch supervisor exits right after spawning the shell, breaking the
 * stdout pipe it passed. Every later `console.log` / electron-log console
 * write then throws `EPIPE`; electron-log's uncaught-exception handler
 * writes ANOTHER log line into the same dead pipe, and that write throws
 * again — an EPIPE death spiral at 95% CPU that fills the 2 MiB log
 * generations in seconds and hides every real boot line. Swallowing EPIPE
 * on the standard streams once, at the very top, keeps the FILE transport
 * (the durable record) alive and makes a dead console pipe harmless.
 */
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE') throw error
  })
}

/**
 * Slot metadata baked into the packaged app by electron-builder
 * (`extraMetadata.aek`). It is absent when the shell runs straight from the
 * source tree, which is fine: the environment or the slot table then decides.
 */
interface PackagedMeta {
  slot?: string
  webPort?: number
  cdpPort?: number
  bundleId?: string
}

/** @returns the packaged app's own package.json contents, or null. */
function readOwnPackage(): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

const ownPackage = readOwnPackage()
const packaged = (ownPackage?.aek ?? null) as PackagedMeta | null

/**
 * Which slot this process is.
 *
 * 1. `AEK_SLOT` — an explicit operator override.
 * 2. The slot baked into the packaged app (the user double-clicked
 *    "AEK Next.app", so it is Next by definition).
 * 3. The data root — `<container>/next` (or a legacy `…-next` root) means the
 *    Next slot; `<container>/current` is the default one.
 */
function currentSlot(): 'aek' | 'next' {
  const explicit = (process.env.AEK_SLOT ?? '').trim()
  if (isSlot(explicit)) return explicit
  if (packaged?.slot && isSlot(packaged.slot)) return packaged.slot
  return resolveSlot()
}

const SLOT = currentSlot()
const SLOT_CFG = slotConfig(SLOT)

// T round: desktop log rotation constants (see the electron-log block below).
const DESKTOP_LOG_MAX_BYTES = 2 * 1024 * 1024
const DESKTOP_LOG_KEEP_GENERATIONS = 5

/**
 * T round: the shell's built-in log file, via electron-log (the maintained
 * Electron logging SDK: cross-platform file transport, rotation, renderer IPC
 * capture). The file lives in THIS slot's data root — never the default
 * per-app location — so `aek logs` reads exactly the slot it is told to.
 * Plain-text lines (`ISO LEVEL [desktop] message k=v`): an incident (white
 * screen, crash, boot failure) is diagnosable from text alone, on any
 * platform, with no GUI tooling and no screenshots.
 */
log.transports.file.fileName = 'desktop.log'
log.transports.file.resolvePath = () => join(slotHome(SLOT), 'logs', 'desktop.log')
log.transports.file.maxSize = DESKTOP_LOG_MAX_BYTES
log.transports.file.level = 'info'
log.transports.file.format = (params) => {
  const data: unknown[] = params.data ?? []
  const message = String(data.shift() ?? '')
  const timestamp = new Date(params.message.date).toISOString()
  const extra = data
    .map(value => value instanceof Error
      ? `error=${value.message}\n  ${String(value.stack ?? '').split('\n').slice(0, 4).join('\n  ')}`
      : typeof value === 'object' && value !== null
        ? JSON.stringify(value)
        : String(value))
    .join(' ')
  return [`${timestamp} ${String(params.level).toUpperCase()} ${message}${extra ? ` ${extra}` : ''}`]
}
// electron-log's native archive keeps a single `.old` file; shift a
// generation chain instead so 5 files (current + 4 rolled) survive and the
// oldest one is dropped on each roll.
log.transports.file.archiveLogFn = (oldLogFile) => {
  const current = oldLogFile.path
  for (let generation = DESKTOP_LOG_KEEP_GENERATIONS; generation >= 2; generation--) {
    const from = `${current}.${generation - 1}`
    if (existsSync(from)) renameSync(from, `${current}.${generation}`)
  }
  if (existsSync(current)) renameSync(current, `${current}.1`)
}

/** Main-process faults were previously invisible in a packaged app. */
process.on('uncaughtException', (err: unknown) => {
  log.error('uncaught exception in main', err instanceof Error ? err : new Error(String(err)))
})
process.on('unhandledRejection', (reason: unknown) => {
  log.error('unhandled rejection in main', reason instanceof Error ? reason : new Error(String(reason)))
})

/**
 * Graceful termination on host/launcher signals.
 *
 * The desktop is usually spawned as a CHILD of whatever launched it (an agent
 * session inside the DSH host, a terminal, a launcher script). When that
 * launching tree dies — the DSH host restarts, a terminal closes, the agent
 * session is torn down — the attached shell receives SIGHUP / SIGTERM / SIGINT.
 * With no handler the Electron main process dies SILENTLY: the `before-quit`
 * (slot-lock release) and `will-quit` (aux-window / hotkey dispose) hooks never
 * run, the slot lock is left stale, and the aux windows + global shortcuts leak.
 *
 * Route every one of them through a clean `app.quit()` so both hooks fire and
 * the exit is logged. The unref'd safety timer force-exits if a hung renderer
 * or a second signal keeps the clean path from completing in time.
 */
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  process.on(sig, () => {
    log.info(`${sig} received — quitting cleanly`, { pid: process.pid })
    app.quit()
    setTimeout(() => process.exit(0), 3000).unref()
  })
}

// Ports come from the environment when the launcher started us (dev flow), then
// from the slot baked into the packaged app, and finally from the slot table.
const WEB_PORT = Number(process.env.AEK_WEB_PORT ?? packaged?.webPort ?? SLOT_CFG.webPort)

// ── Which URL the window loads ────────────────────────────────────────────────
// The console answers on the loopback literal, but the window loads the slot's
// ALIAS host (`aek.localhost`). Chromium keeps site zoom per HOST with the port
// dropped, so every `127.0.0.1:<port>` web UI in one profile shares a single
// zoom level — zooming AEK also resized the DeepSeek Harness web UI (verified in
// Chrome's `partition.per_host_zoom_levels`). A distinct name is the only thing
// that separates them; a distinct port is not.
//
// `*.localhost` resolves to loopback in the OS resolver and inside Chromium
// (RFC 6761) and still counts as a secure origin, so nothing else changes.
// `AEK_WEB_HOST` is an escape hatch for diagnostics.
const WEB_HOST = (process.env.AEK_WEB_HOST ?? '').trim() || SLOT_CFG.webHost

/** What the browser/Dock-facing console URL looks like. */
const CANONICAL_URL = `http://${WEB_HOST}:${String(WEB_PORT)}`
/** The literal the socket actually binds; probes and fallbacks use this. */
const LOOPBACK_URL = `http://${bindHost()}:${String(WEB_PORT)}`
/**
 * URL the window currently uses. Starts as the alias; a system whose resolver
 * cannot answer `*.localhost` falls back to the literal so the app is never
 * stranded on a blank page, and the backend watcher then keeps reloading the
 * same one.
 */
let shellUrl = CANONICAL_URL
// X5b first-run onboarding (user ruling 2026-11-16): until the user has
// walked the `/setup` wizard at least once, fresh launches land on it.
// The "seen" flag is the data-root preference (`<slotHome>/preferences/
// aek-home.json`, C11 rule — never localStorage), so the shell's first-run
// check needs no live backend: a missing file or key means "never seen".
{
  let setupSeen = false
  try {
    const prefs = JSON.parse(readFileSync(join(slotHome(SLOT), 'preferences', 'aek-home.json'), 'utf8')) as Record<string, unknown>
    setupSeen = prefs['aek-home.shellSetupSeen'] === true
  } catch {
    setupSeen = false
  }
  if (!setupSeen) shellUrl += '/setup'
}
const CDP_PORT = Number(process.env.AEK_CDP_PORT ?? packaged?.cdpPort ?? SLOT_CFG.cdpPort)
// m11254: a packaged shell launched from the Dock / Spotlight carries neither
// the launcher's `AEK_CDP_PORT` env nor its `--remote-debugging-port` flag, so
// its CDP port is off by default. The operator can opt one slot in from the
// console's 运行实例 panel (per-slot override, `shell-cdp-port.json` in the
// slot home); when set, open the CDP port here with the same Chromium switch
// the launcher passes on the command line for dev shells.
try {
  const cdpOverride = readShellCdpPort(SLOT)
  if (cdpOverride !== null && !process.env.AEK_CDP_PORT) {
    app.commandLine.appendSwitch('remote-debugging-port', String(cdpOverride))
  }
} catch {
  // A broken override store must never block the shell from starting: CDP
  // simply stays off.
}
// Title bar: keep the ORIGINAL native frame (R10) but WITHOUT any text in it
// (2026-11-09 follow-up). `title: ''` plus blocking `page-title-updated` keeps
// the macOS traffic lights and the standard bar while leaving the centre empty;
// this is not the old `hiddenInset` scheme, the frame is still the native one.

// Headless mode: run the shell WITHOUT a window. Used when a slot is kept
// warm (or verified) without wanting a second Dock icon.
const HEADLESS = (process.env.AEK_HEADLESS ?? '').trim() === '1'

// ── Dev vs Prod: separate userData so they never conflict ─────────────────────
const isDev = process.env.AEK_MODE === 'dev'

if (isDev) {
  const devDataDir = join(resolveAekHome(), 'desktop-dev')
  app.setPath('appData', devDataDir)
}

// ── Per-slot userData ─────────────────────────────────────────────────────────
// Electron derives `userData` from the package name. The packaged app name is
// slot-specific (`aek-desktop` / `aek-desktop-next`), so the two apps never
// share a Chromium profile — sharing one would make the second app die on
// Chromium's singleton lock. Pinning the path explicitly also makes the
// location independent of when Electron first resolves it.
const packageName = typeof ownPackage?.name === 'string' ? ownPackage.name : 'aek-desktop'
app.setPath('userData', join(app.getPath('appData'), packageName))
// Show the real product name in the menu bar ("AEK" / "AEK Next"). Set after
// userData is pinned, so it cannot move the profile directory.
app.setName(SLOT_CFG.productName)

// ── Per-slot single instance (T4 / T11) ──────────────────────────────────────
// AEK and AEK Next are two equal instances that share one bundle but must each
// stay single-instance. Electron's app-id lock would forbid running both, so we
// key the lock by the data root instead: each slot (`~/.aek/current` /
// `~/.aek/next`)
// may have at most one shell, while the two slots coexist. The runtime arbiter
// stops a slot by freeing its web port; this guard stops a second shell for the
// same slot from ever opening.
//
// The lock format is shared with the arbiter through
// `@cheezmil/coraek/slot-lock` — the two used to disagree (this wrote a bare
// pid, the arbiter wrote JSON), so a second shell could start and the arbiter
// forgot the shell it had launched.
const SLOT_HOME = resolveAekHome()
const LOCK_PATH = join(SLOT_HOME, '.aek-runtime.pid')

// ── B round: window bounds memory ─────────────────────────────────────────
// The window's position, size and maximized state persist across launches in
// a slot-owned file (`desktop/` for the prod app, `desktop-dev/` for the dev
// shell — both are manifest-declared dirs under `<SLOT_HOME>`, so no path is
// derived outside the manifest). No Electron-ecosystem SDK: a plain JSON
// write on a debounced resize/move.
const DEFAULT_WINDOW = { x: -1, y: -1, width: 1280, height: 800, maximized: false }
type SavedBounds = typeof DEFAULT_WINDOW
const BOUNDS_PATH = join(SLOT_HOME, isDev ? 'desktop-dev' : 'desktop', 'window-bounds.json')

/** @returns the saved bounds, validated against the live display set. */
function loadWindowBounds(): SavedBounds {
  let saved: Partial<SavedBounds> = {}
  try {
    const parsed: unknown = JSON.parse(readFileSync(BOUNDS_PATH, 'utf8'))
    if (typeof parsed === 'object' && parsed !== null) saved = parsed as Partial<SavedBounds>
  } catch { /* first launch / corrupt file */ }
  const bounds: SavedBounds = {
    x: Number.isFinite(saved.x) ? (saved.x as number) : DEFAULT_WINDOW.x,
    y: Number.isFinite(saved.y) ? (saved.y as number) : DEFAULT_WINDOW.y,
    width: Number.isFinite(saved.width) ? (saved.width as number) : DEFAULT_WINDOW.width,
    height: Number.isFinite(saved.height) ? (saved.height as number) : DEFAULT_WINDOW.height,
    maximized: saved.maximized === true,
  }
  // A monitor may have been unplugged since the last run: keep the bounds
  // only when most of the window would still sit inside some work area,
  // otherwise fall back to the OS-centered default.
  const rect = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
  const visible = screen.getAllDisplays().some((display) => {
    const area = display.workArea
    const overlapX = Math.min(rect.x + rect.width, area.x + area.width) - Math.max(rect.x, area.x)
    const overlapY = Math.min(rect.y + rect.height, area.y + area.height) - Math.max(rect.y, area.y)
    const overlap = Math.max(0, overlapX) * Math.max(0, overlapY)
    return overlap >= 0.4 * rect.width * rect.height
  })
  return visible ? bounds : DEFAULT_WINDOW
}

/** Persist the given bounds (the caller owns debouncing). */
function saveWindowBounds(bounds: SavedBounds): void {
  try {
    mkdirSync(dirname(BOUNDS_PATH), { recursive: true })
    writeFileSync(BOUNDS_PATH, JSON.stringify(bounds, null, 2) + '\n', 'utf8')
  } catch { /* a disk failure must not stop the app */ }
}

/** @returns true when another shell for this slot is already alive. */
function slotLockHeld(): boolean {
  const lock = readSlotLock(SLOT)
  if (!lock) return false
  const shellPid = lock.shellPid
  if (isPidAlive(shellPid) && shellPid !== process.pid) return true
  // A stale shell pid (the process died without releasing) does not hold the
  // slot, but the web server's pid may still be valid — that does not block a
  // new shell either.
  return false
}

/** @returns true on success; false when the slot is already taken. */
function acquireSlotLock(): boolean {
  if (slotLockHeld()) return false
  // The data root may not exist yet on a fresh install (e.g. a brand new
  // `~/.aek/next`). resolveAekHome() only resolves a path, it does not create
  // it — without this the lock write would throw ENOENT and the app would
  // quit on first launch.
  try { mkdirSync(SLOT_HOME, { recursive: true }) } catch { /* handled below */ }
  writeSlotLock(SLOT, { shellPid: process.pid })
  return true
}

/** Remove this slot's pid lock. */
function releaseSlotLock(): void {
  const lock = readSlotLock(SLOT)
  // Only clear the file when WE are the shell it names; the arbiter may have
  // written the web pid into the same file.
  if (lock && (lock.shellPid === process.pid || lock.shellPid === undefined || lock.shellPid === null)) {
    clearSlotLock(SLOT)
  }
}

if (!acquireSlotLock()) {
  log.warn('another instance of this slot is already running; quitting', { slot: SLOT })
  console.log('[main] another instance of this slot is already running; quitting')
  app.quit()
  process.exit(0)
}
app.on('before-quit', releaseSlotLock)

/**
 * The window must talk to THIS slot's backend. If the effective port does not
 * belong to this slot, loading it anyway would silently show the other slot's
 * data root — so refuse and explain instead.
 * @returns an error page URL, or null when the port is correct.
 */
function portMismatchPage(): string | null {
  if (WEB_PORT === SLOT_CFG.webPort) return null
  const message = [
    `AEK ${SLOT_CFG.productName} is configured for port ${SLOT_CFG.webPort},`,
    `but was told to connect to port ${WEB_PORT}.`,
    '',
    'Connecting anyway would show the other app\'s data root.',
    'Start this app through its own launcher, or unset the port override.',
  ].join('\n')
  log.error('backend port mismatch — refusing to load', { configuredPort: SLOT_CFG.webPort, effectivePort: WEB_PORT })
  console.error(`[main] ${message}`)
  const html = '<!doctype html><meta charset="utf-8"><title>AEK</title>' +
    '<body style="font:14px -apple-system,sans-serif;padding:2rem;color:#222">' +
    `<h2 style="font-size:1.1rem">Wrong backend port</h2><pre>${message}</pre></body>`
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html)
}

// ── Backend liveness + reconnect ─────────────────────────────────────────────
// The shell talks to a local web server. That server can die (the user stopped
// the slot, the runtime switched modes, the host crashed). Without a watcher
// the window would sit on a dead "ERR_CONNECTION_REFUSED" page forever, and the
// only fix would be to relaunch the app.
//
// Instead: watch the backend, show a reconnecting page while it is down, and
// reload the window as soon as it answers again. This is the ONE place where a
// real shell restart would otherwise be needed.

/** How often the backend is probed, in milliseconds. */
const PROBE_INTERVAL_MS = 1000

/** @returns true when the slot's web server answers. */
async function backendAlive(): Promise<boolean> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort() }, 1500)
    try {
      const response = await fetch(`${LOOPBACK_URL}/`, {
        signal: controller.signal,
        headers: { accept: 'text/html' },
      })
      return response.status < 500
    } finally {
      clearTimeout(timer)
    }
  } catch {
    return false
  }
}

/**
 * The page shown while the backend is unreachable.
 * W round: a real status card (who, which port, what happens next, the manual
 * fallback) instead of a near-white "Reconnecting…" note — after a reboot the
 * backend lags the shell by about a minute, and the window must say so.
 * BQ11 round: the copy now follows the app locale (a zh user must not read an
 * English status card) and the manual fallback names the platform shortcut
 * (⌘R on macOS, Ctrl+R elsewhere).
 * @returns a data: URL carrying the waiting notice.
 */
function reconnectingPage(appNotMounting = false): string {
  const reloadKey = process.platform === 'darwin' ? '⌘R' : 'Ctrl+R'
  const zh = app.getLocale().toLowerCase().startsWith('zh')
  const title = appNotMounting
    ? (zh ? '后端已就绪，应用尚未完成加载' : 'backend up, app not mounting')
    : (zh ? '正在等待后端' : 'waiting for the backend')
  const detail = appNotMounting
    ? (zh
      ? `<p style="color:#666;margin:0 0 1rem">端口 ${WEB_PORT} 上的 web 后端已经响应，但应用还没有完成加载。冷启动的宿主机可能需要一两分钟——此窗口会自动重试。若仍为空白，按 ${reloadKey} 或退出后重新打开应用。</p>`
      : `<p style="color:#666;margin:0 0 1rem">The web backend on port ${WEB_PORT} is answering, but the app has not finished loading. A cold host can take a minute or two — this window retries automatically. If it is still blank, press ${reloadKey} or quit and reopen the app.</p>`)
    : (zh
      ? `<p style="color:#666;margin:0 0 1rem">端口 ${WEB_PORT} 上的 web 后端没有响应。它在本机会自动启动——恢复后此窗口会自动切回应用。若几分钟内仍为空白，按 ${reloadKey} 或退出后重新打开应用。</p>`
      : `<p style="color:#666;margin:0 0 1rem">The web backend on port ${WEB_PORT} is not answering. On this machine it starts automatically — this window switches back to the app as soon as it is up. If it is still blank after a couple of minutes, press ${reloadKey} or quit and reopen the app.</p>`)
  const retrying = zh ? '正在重试…' : 'Retrying…'
  const html = [
    '<!doctype html><meta charset="utf-8"><title>AEK</title>',
    '<body style="margin:0;min-height:100vh;display:grid;place-items:center;',
    'background:#fafafa;font-family:-apple-system,BlinkMacSystemFont,sans-serif;color:#222">',
    '<div style="max-width:26rem;padding:2rem">',
    `<h1 style="font-size:1.05rem;margin:0 0 .5rem">${SLOT_CFG.productName} — ${title}</h1>`,
    detail,
    '<div style="display:flex;gap:.4rem;align-items:center;color:#888;font-size:.85rem">',
    '<div style="width:10px;height:10px;border-radius:50%;background:#888;animation:p 1s infinite"></div>',
    retrying,
    '</div>',
    '<style>@keyframes p{0%,100%{opacity:.25}50%{opacity:1}}</style>',
    '</div></body>',
  ].join('')
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html)
}

/**
 * Watch the backend and keep the window in sync with it.
 *
 * - When the window fails to load (or the page reports a network error), the
 *   reconnecting page is shown.
 * - While the backend is down, the window is reloaded periodically; the reload
 *   only succeeds once the backend answers, so the user never sees a stale
 *   error page for long.
 * - When the backend comes back, the real URL is loaded.
 * @param win - the window to keep alive.
 * @returns a function that stops the watcher.
 */
/**
 * V round (2026-11-13): renderer silent-failure window. The client's own
 * stall watchdog reports `[aek-boot] boot stalled` 5 s after the module
 * system failed to create; the shell gives the app a little extra grace
 * before forcing a full reload, and bounds consecutive forced reloads so a
 * permanently broken build cannot turn the window into a reload loop.
 */
const BOOT_GRACE_MS = 15_000
const MAX_CONSECUTIVE_FORCED_RELOADS = 3
/**
 * W round: when the load finished but `#root` is still empty at the grace
 * deadline, give the renderer this much extra time (once, per armed load)
 * before counting a forced reload — a cold host's first request can mount
 * slowly, and a false reload is what fed the old terminal give-up.
 */
const BOOT_RECHECK_MS = 5_000
/**
 * W round: after a recovery load (recoveryPending), do not issue another full
 * page load for this long — the healthy-boot probe clears the counters once
 * the app actually mounts; without the cooldown the 1s probe tick would
 * reload the page every second until it did.
 */
const RECOVERY_COOLDOWN_MS = 5_000
/**
 * II round: consecutive app-URL loads issued FOR RECOVERY (while
 * `recoveryPending`) that settle without the app mounting. After this many the
 * window stops oscillating between white app pages: it parks on the status
 * page and retries the shell load on the longer parked backoff below. The
 * count clears on any healthy boot — or when the backend goes down and comes
 * back (a new generation gets a fresh failure budget).
 */
const MAX_STALLED_RECOVERY_LOADS = 3
/** II round: shell-load retry period while parked (backend answers, app not mounting). */
const PARKED_RETRY_MS = 30_000
/**
 * BQ11 round: how many CONSECUTIVE probe ticks the backend must stay
 * unresponsive before the window swaps to the status page. A single missed
 * tick (the server's event loop busy for a moment — the pre-BQ11-2 `top`
 * sample blocked it for ~1s per facts request) used to yank the user's live
 * session into "waiting for the backend" and reload it a second later
 * (user report: the card appears out of nowhere, "自动刷新？？？？？？？
 * 体验极差"). A genuinely down backend is still caught after N ticks
 * (~N seconds), while a transient hiccup is now invisible.
 */
const MIN_CONSECUTIVE_DOWN_TICKS = 3

function watchBackend(win: BrowserWindow): { stop: () => void; arm: () => void } {
  let showingReconnect = false
  let stopped = false
  let timer: NodeJS.Timeout | undefined
  /** Last time the renderer reported a healthy boot (ms). */
  let lastBootOkAt = 0
  /** When the most recent app-URL load was decided by the main process (ms). */
  let lastAppLoadAt = 0
  /** When the most recent load reported did-finish-load (ms). */
  let lastFinishLoadAt = 0
  /** Consecutive forced reloads since the last healthy boot. */
  let forcedReloads = 0
  /** The one-shot boot deadline for the current load. */
  let bootTimer: NodeJS.Timeout | undefined
  /** One bounded mount recheck per armed deadline (W round: a finished load on
   *  a cold host can still be mounting when the 15s grace fires). */
  let mountRechecksLeft = 0
  /**
   * W round: exceeding the reload bound is NO LONGER terminal. It schedules a
   * recovery: the per-second probe reloads the app URL the moment the backend
   * answers, and any healthy-boot signal clears the counters. The 2026-11-15
   * post-reboot white screen was the old terminal state: backend healthy,
   * window blank, watcher no longer capable of acting.
   * II round: while this is set, the window PARKS on the status page between
   * backoff retries (`stalledRecoveryLoads` / `PARKED_RETRY_MS`) — the
   * 2026-11-17 incident left it oscillating on white app loads instead.
   */
  let recoveryPending = false
  /** II round: consecutive stalled RECOVERY loads (settled unmounted). */
  let stalledRecoveryLoads = 0
  /** II round: true while the in-flight app-URL load was issued for recovery. */
  let recoveryLoadInFlight = false
  /** II round: liveness of the last probe (a down→up edge gives a fresh budget). */
  let lastAlive = false
  /** BQ11 round: consecutive down ticks seen so far (resets on any up tick). */
  let downTicks = 0

  const disarmBootWatch = (): void => {
    if (bootTimer !== undefined) clearTimeout(bootTimer)
    bootTimer = undefined
    bootSettleArmed = false
  }

  /** Healthy boot observed: clear every failure counter in one place. */
  const noteBootOk = (): void => {
    lastBootOkAt = Date.now()
    forcedReloads = 0
    recoveryPending = false
    stalledRecoveryLoads = 0
    recoveryLoadInFlight = false
  }

  /**
   * The boot-deadline settlement for the current load: healthy → clear; not
   * mounted but the load finished → one bounded 5s recheck; still not →
   * force a reload (bounded) or schedule a recovery.
   */
  const settleBootProbe = async (): Promise<void> => {
    if (stopped || win.isDestroyed()) return
    // A healthy boot since THIS load means nothing to do.
    if (lastBootOkAt >= lastAppLoadAt) {
      recoveryPending = false
      return
    }
    // R round: ask the renderer whether the app actually mounted. `#root`
    // is the mount node of every page generation this shell loads (the
    // legacy dsh shell and aek-web both render into it). The probe rejects
    // when the renderer is dead or mid-navigation — read that as "not
    // mounted yet", never as "healthy".
    let mounted = 0
    try {
      mounted = Number(
        await win.webContents.executeJavaScript(
          'document.querySelector("#root")?.children.length ?? 0',
        ),
      )
    } catch {
      // Dead renderer: the probe cannot prove a healthy boot.
    }
    if (mounted > 0) {
      noteBootOk()
      return
    }
    // W round: the load itself completed but the mount is not observable yet
    // (a freshly started host serving a large bundle can still be mounting
    // when the grace fires). One bounded recheck before counting a reload.
    if (lastFinishLoadAt >= lastAppLoadAt && mountRechecksLeft > 0) {
      mountRechecksLeft -= 1
      bootSettleArmed = true
      bootTimer = setTimeout(() => { bootSettleArmed = false; void settleBootProbe() }, BOOT_RECHECK_MS)
      return
    }
    if (forcedReloads >= MAX_CONSECUTIVE_FORCED_RELOADS) {
      // II round: if THIS load was a recovery attempt that still does not
      // mount, count it — after the parked threshold the retry period
      // lengthens so the window stops oscillating on white app pages.
      if (recoveryLoadInFlight) stalledRecoveryLoads += 1
      recoveryLoadInFlight = false
      recoveryPending = true
      // The probe must not re-issue a recovery load in the same second as
      // the park decision: stamping the cooldown here keeps the window on
      // the status page for the whole backoff gap instead of letting the
      // one-second probe tick flash a white app load over it.
      lastRecoveryLoadAt = Date.now()
      log.warn(
        'renderer silent-failure: recovery pending — parking on the status page; the probe retries the shell load on a backoff',
        { attempts: forcedReloads, stalledRecoveryLoads },
      )
      // II round: leave the white app document NOW — the status page says
      // what is actually true (backend up, app not mounting) and the ⌘R
      // fallback instead of another silent white screen.
      showReconnect(true)
      return
    }
    forcedReloads += 1
    log.warn('renderer silent-failure: no [aek-boot] after app load — forcing reload', {
      attempt: forcedReloads,
      shellUrl,
    })
    console.log(`[main] renderer silent-failure — forcing reload (attempt ${String(forcedReloads)})`)
    // Reload bypasses the HTTP cache so a poisoned bundle cannot survive.
    // (Electron's `reloadIgnoringCache` is fire-and-forget: it returns
    // void, not a promise.)
    win.webContents.reloadIgnoringCache()
    armBootWatch()
  }

  /**
   * Arm the "did the renderer actually boot?" deadline for one load. After
   * {@link BOOT_GRACE_MS} with no healthy-boot signal the renderer is
   * declared silent-failed and hard-reloaded — this is
   * the U-round follow-up: two white screens (2026-11-13 02:28 / 02:51)
   * both needed a manual app restart because the renderer could die or stall
   * while the backend stayed up, which the reconnect watcher never sees.
   *
   * R round (2026-11-15): a healthy boot is proven by the legacy
   * `[aek-boot] module system created` console line OR the `#root` mount
   * probe (see {@link settleBootProbe}); see the W-round note on
   * `recoveryPending` for the no-terminal-state rule.
   */
  const armBootWatch = (): void => {
    disarmBootWatch()
    lastAppLoadAt = Date.now()
    mountRechecksLeft = 1
    bootSettleArmed = true
    bootTimer = setTimeout(() => { bootSettleArmed = false; void settleBootProbe() }, BOOT_GRACE_MS)
  }

  /** When the main process last loaded the app URL for recovery (ms). Keeps
   *  the pending-recovery path from issuing a new full page load on every
   *  one-second probe tick before the healthy boot clears the counters. */
  let lastRecoveryLoadAt = 0
  /** True while a boot-deadline settlement for the CURRENT load is still
   *  pending (armed, not yet settled). While set, the recovery path must
   *  NOT issue another full load: the armed settlement is the only thing
   *  that can prove the load mounted. Without this gate the 5s recovery
   *  cooldown re-loads faster than the 15s grace can settle, so a healthy
   *  page is interrupted mid-mount forever (observed 2026-11-15 W round:
   *  endless 5s reload loop after a poisoned-build recovery). */
  let bootSettleArmed = false

  const showReconnect = (appNotMounting = false): void => {
    // W round: also guard against the flag being stale in the reverse
    // direction (already on the reconnect page, flag not set).
    const onStatusPage = win.webContents.getURL().startsWith('data:')
    if (onStatusPage && !appNotMounting) return
    if (showingReconnect && !onStatusPage) return
    showingReconnect = true
    // II round: `appNotMounting` swaps in the honest variant (the backend
    // answers but the app will not mount) — that is what the 2026-11-17
    // incident left on screen: a white app page, not a status page.
    log.warn(appNotMounting ? 'app not mounting — parking on the status page' : 'backend down — showing reconnecting page', { shellUrl })
    if (!onStatusPage) disarmBootWatch()
    void win.loadURL(reconnectingPage(appNotMounting)).catch(() => { /* the window may be gone */ })
  }

  const showApp = (): void => {
    // W round: recover from the reconnect page OR from a pending recovery
    // (the post-give-up state). The old gate (`showingReconnect` alone)
    // could wedge the watcher: flag false, document broken, backend up —
    // nothing ever called loadURL again.
    if (!showingReconnect && !recoveryPending) return
    if (recoveryPending && bootSettleArmed) return
    // II round: after the parked threshold the retry period lengthens —
    // the window rests on the status page and re-probes the app only on
    // the slow backoff, so a permanently-stalling mount cannot keep
    // oscillating the page between white app loads.
    const cooldown = stalledRecoveryLoads >= MAX_STALLED_RECOVERY_LOADS ? PARKED_RETRY_MS : RECOVERY_COOLDOWN_MS
    if (recoveryPending && Date.now() - lastRecoveryLoadAt < cooldown) return
    showingReconnect = false
    if (recoveryPending) lastRecoveryLoadAt = Date.now()
    recoveryLoadInFlight = recoveryPending
    log.info('backend up — loading shell', { shellUrl, stalledRecoveryLoads })
    void win.loadURL(shellUrl).catch(() => { /* the window may be gone */ })
    // The app URL is (re)loading now: arm the boot deadline from the moment
    // of the DECISION, not from did-finish-load — the `[aek-boot]` line
    // arrives mid-load (before DOM completion), and arming late makes a
    // healthy boot look stale (observed: 3 false forced reloads per launch
    // on the dev shell, 2026-11-13).
    armBootWatch()
  }

  const probe = async (): Promise<void> => {
    if (stopped || win.isDestroyed()) return
    // W round: resync the flag with the ACTUAL document before deciding.
    // The 2026-11-15 reboot incident left the window white for minutes
    // because a stale `showingReconnect` kept this probe from ever calling
    // showApp again while the backend was healthy.
    if (win.webContents.getURL().startsWith('data:')) {
      showingReconnect = true
    } else if (!recoveryPending) {
      showingReconnect = false
    }
    const alive = await backendAlive()
    // II round: a down→up edge is a NEW backend generation — the failure
    // budgets built up while the backend was down (forced reloads, stalled
    // recovery loads) must not gate the recovery against the new one, and
    // the parked backoff clock resets so the first retry is prompt.
    if (alive && !lastAlive) {
      forcedReloads = 0
      stalledRecoveryLoads = 0
      lastRecoveryLoadAt = 0
    }
    lastAlive = alive
    if (alive) {
      downTicks = 0
      showApp()
      return
    }
    // BQ11 round: debounce the down path. A single missed tick (the web
    // server's event loop briefly busy — before the BQ11-2 cache the `top`
    // sample blocked it ~1s per request) must not evict a HEALTHY, running
    // app into the status page and then reload it a second later. Park only
    // after the backend has stayed unresponsive for the whole debounce.
    downTicks += 1
    if (downTicks < MIN_CONSECUTIVE_DOWN_TICKS) return
    showReconnect()
  }

  // Renderer console capture: the web client's `[aek-boot]` diagnostics (module
  // system created / boot stalled / script failed) plus any page error lands
  // in desktop.log as `renderer console` events. In a plain browser the same
  // lines stay in the devtools console; here they become durable text.
  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    const source = sourceId ? sourceId.split('/').pop() ?? sourceId : 'renderer'
    // V round: a healthy module-system line is the renderer's "I booted"
    // signal; the boot watcher trusts only this one marker.
    if (message.includes('[aek-boot] module system created')) {
      noteBootOk()
    }
    if (level === 3) log.error(`renderer console: ${message}`, { line, source })
    else if (level === 2) log.warn(`renderer console: ${message}`, { line, source })
    else if (level === 0) log.debug(`renderer console: ${message}`, { line, source })
    else log.info(`renderer console: ${message}`, { line, source })
  })

  win.webContents.on('did-finish-load', () => {
    // Electron 44's typed listener for this event takes no arguments; the URL
    // comes from the webContents itself.
    const url = win.webContents.getURL()
    log.info('did-finish-load', { url })
    // W round: the mount recheck in settleBootProbe only fires when the load
    // itself completed — remember WHEN, per load generation.
    lastFinishLoadAt = Date.now()
    // No arming here: the deadline is armed at the main-process load DECISION
    // sites (`showApp`, `createWindow`, the forced-reload path), because the
    // `[aek-boot]` line lands BEFORE this event.
    // X2 item 12: the Cmd/Ctrl+Shift+C inspect reads the LAST MOUSE POSITION
    // the page tracked; inject the tracker once per page (idempotent — the
    // page keeps the listener across SPA route changes, so a re-injection on
    // a later navigation is a no-op).
    void win.webContents.executeJavaScript(
      'if (!window.__aekInspectArmed__) { window.__aekInspectArmed__ = true; window.addEventListener("mousemove", (event) => { window.__aekInspectPos__ = { x: event.clientX, y: event.clientY } }, { passive: true }) }',
    ).catch(() => { /* a mid-navigation renderer must not log noise */ })
  })

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    // -3 is ERR_ABORTED, which fires for every normal navigation-away.
    if (errorCode === -3) return
    log.error('did-fail-load', { errorCode, errorDescription, validatedURL, isMainFrame })
    console.log(`[main] load failed (${String(errorCode)} ${errorDescription}) ${validatedURL}`)
    showReconnect()
  })

  win.webContents.on('render-process-gone', (_event, details) => {
    // A dead renderer reports no boot line ever; remember the failure so the
    // next app load (after the backend transition) forces a fresh one.
    log.error('render-process-gone', { reason: details.reason, exitCode: details.exitCode })
    console.log(`[main] renderer gone: ${details.reason}`)
    lastBootOkAt = 0
    showReconnect()
  })

  win.on('unresponsive', () => {
    // Electron docs: a reload in a NEW process recovers an unstable renderer.
    // W round: the old handler only logged, which left a wedged renderer with
    // no self-heal. The boot watch bounds the reload loop (forcedReloads /
    // recoveryPending), so a repeat unresponsive event cannot loop forever.
    if (recoveryPending) return
    log.warn('window unresponsive — forcing a reload')
    win.webContents.reloadIgnoringCache()
    armBootWatch()
  })
  win.on('responsive', () => {
    log.info('window responsive')
  })

  timer = setInterval(() => { void probe() }, PROBE_INTERVAL_MS)

  // The first load may already be failing (backend not up yet).
  void probe()

  return {
    stop(): void {
      stopped = true
      if (timer) clearInterval(timer)
    },
    /** Arm the boot deadline for a load the main process decided on itself. */
    arm: armBootWatch,
  }
}

/**
 * Register the application menu (C8: Chrome-style developer-tool shortcuts).
 *
 * Without an application menu the app has NO registered accelerators at all,
 * so pressing Cmd-Option-I / F12 does nothing. A second, historical cause is
 * that the role-based dev-tools accelerator silently failed on macOS
 * (electron/electron#45925, opened and closed on 2025-03-08, labelled 34-x-y;
 * the issue is CLOSED, not an outstanding Electron bug). An explicit `click`
 * plus `accelerator` avoids both layers. Chrome opens
 * DevTools with Cmd-Option-I (plus Cmd-Shift-I and Fn-F12) on macOS and
 * F12 / Ctrl-Shift-I elsewhere — we mirror that set here explicitly.
 *
 * The menu also carries the standard edit roles: without them, copy/paste
 * shortcuts in the console's text inputs would have no native binding.
 *
 * X2: Cmd/Ctrl+Shift+C additionally starts the Chrome-style "Inspect Element"
 * flow (docked DevTools + inspect at the last tracked mouse position; see
 * `inspectElement`). No native dialog is ever opened — the webui is the
 * only surface.
 */
function registerApplicationMenu(): void {
  const isMac = process.platform === 'darwin'
  // The click callback's second argument is the window the menu belongs to;
  // for the application menu that is the focused window.
  // The menu callback passes the owning window typed as `BaseWindow`; only a
  // BrowserWindow carries `webContents`. Fall back to the focused window so
  // the accelerator also works when the menu arg is stale.
  const toggleDevTools = (_item: Electron.MenuItem, win: Electron.BaseWindow | undefined): void => {
    const target = (win !== undefined && 'webContents' in win ? win as BrowserWindow : undefined)
      ?? BrowserWindow.getFocusedWindow()
    target?.webContents.toggleDevTools()
  }
  /**
   * X2 item 12: make Cmd/Ctrl+Shift+C "Inspect Element" work like Chrome's —
   * the shortcut opens the DevTools docked right and starts the element
   * inspect at the LAST MOUSE POSITION the page tracked. `webContents` has no
   * `mouse-move` event (verified with aekws against the Electron docs; the
   * only documented cursor API is `sendInputEvent` emulation), so the main
   * process injects an idempotent mousemove tracker at every load
   * (`did-finish-load`) and reads `window.__aekInspectPos__` on demand,
   * falling back to the content-area center. No native dialog is involved:
   * the inspect lives inside the docked DevTools view.
   */
  const inspectElement = (_item: Electron.MenuItem, win: Electron.BaseWindow | undefined): void => {
    const target = (win !== undefined && 'webContents' in win ? win as BrowserWindow : undefined)
      ?? BrowserWindow.getFocusedWindow()
    const contents = target?.webContents
    if (contents === undefined || contents.isDestroyed()) return
    void (async (): Promise<void> => {
      if (!contents.isDevToolsOpened()) {
        contents.openDevTools({ mode: 'right' })
        // The Elements panel needs a beat to attach before the inspect mode.
        await new Promise<void>((resolve) => { setTimeout(() => { resolve() }, 250) })
      }
      let position: { x: number; y: number } | undefined
      try {
        position = await contents.executeJavaScript(
          'window.__aekInspectPos__ || { x: Math.floor(window.innerWidth / 2), y: Math.floor(window.innerHeight / 2) }',
        ) as { x: number; y: number }
      } catch {
        // The renderer is mid-navigation: the center fallback below still lands
        // the inspect somewhere useful instead of dropping the shortcut.
      }
      contents.inspectElement(
        Math.max(0, Math.floor(position?.x ?? 0)),
        Math.max(0, Math.floor(position?.y ?? 0)),
      )
    })()
  }
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { type: 'separator' },
        { label: 'Developer Tools', accelerator: isMac ? 'Alt+Cmd+I' : 'F12', click: toggleDevTools },
        // Accelerators on hidden items still fire (Electron keyboard-shortcuts
        // docs), so the Chrome-combo equivalents stay one keypress away.
        { label: '', visible: false, accelerator: 'CmdOrCtrl+Shift+I', click: toggleDevTools },
        // X2 item 12: the Chrome-combo "Inspect Element" shortcut (Cmd/Ctrl+Shift+C).
        { label: '', visible: false, accelerator: 'CmdOrCtrl+Shift+C', click: inspectElement },
        ...(isMac ? [{ label: '', visible: false, accelerator: 'F12', click: toggleDevTools }] : []),
      ],
    },
    { role: 'windowMenu' },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

/**
 * Register this app with macOS TCC's Accessibility list (R20, 2026-11-09).
 *
 * Verified with aekws + the Electron docs: macOS has NO API that can GRANT
 * Accessibility; `systemPreferences.isTrustedAccessibilityClient(true)` is the
 * supported way to (a) check the state and (b) make the system show the prompt
 * and ADD THIS BUNDLE to System Settings → Privacy & Security → Accessibility.
 * Because AEK and AEK Next are separate bundles, each launch registers its own
 * identity — which is exactly what makes both names visible in that list.
 * The result is persisted for the host's `/api/aek/permissions` route.
 *
 * A second call does not re-prompt (electron/electron#20787, CLOSED 2019-12-05),
 * so the Permissions panel offers a deep link to the pane instead.
 */
function registerAccessibility(): void {
  if (process.platform !== 'darwin') return
  let trusted = false
  try {
    trusted = systemPreferences.isTrustedAccessibilityClient(true)
  } catch {
    // An older Electron without this API must still start the console.
  }
  // The permission snapshot lives in the JSON5 store half; a legacy `.json`
  // twin migrates lazily on read.
  let previous: Record<string, unknown> = {}
  try {
    const parsed = readJson5Store('permissions.json5', SLOT_HOME)
    if (typeof parsed === 'object' && parsed !== null) previous = parsed as Record<string, unknown>
  } catch { /* first launch */ }
  try {
    writeJson5Store('permissions.json5', SLOT_HOME, {
      ...previous,
      accessibility: trusted ? 'granted' : 'denied',
      checkedAt: new Date().toISOString(),
      bundleId: SLOT_CFG.bundleId,
      productName: SLOT_CFG.productName,
    })
  } catch { /* a disk failure must not stop the app */ }
}

// BQ32-4: the single main console window, kept for the user-configurable
// "toggle AEK main window show/hide" global hotkey (`aek-home.shellHotkey`).
let mainWindowRef: BrowserWindow | undefined

function createWindow() {
  // B round: the previous session's position/size (validated against the
  // current display set) replaces the hardcoded 1280×800 default.
  const bounds = loadWindowBounds()
  const win = new BrowserWindow({
    x: bounds.x < 0 ? undefined : bounds.x,
    y: bounds.y < 0 ? undefined : bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 800,
    minHeight: 600,
    // BZ round: the caption strip is HIDDEN on every platform — the webui
    // renders the custom title bar (`apps/aek-web/src/ShellTitleBar.tsx`).
    // macOS keeps its three native traffic lights in the top-left corner
    // (the bar's CSS insets past them); Windows/Linux get no OS control
    // strip at all, so the bar's own HTML buttons drive the window
    // (`aek-shell:window-control`, state pushed back via
    // `aek-shell:window-state`).
    titleBarStyle: 'hidden',
    // Native frame kept; the caption text itself is intentionally empty.
    title: '',
    icon: join(APP_ROOT, 'resources', 'icon.icns'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  })
  // BQ32-4: remember this window for the main-window hotkey.
  mainWindowRef = win
  if (bounds.maximized) win.maximize()
  // B round: remember the window position/size. A debounced write coalesces
  // the resize-drag storm; maximize/unmaximize record the state change.
  let boundsTimer: NodeJS.Timeout | undefined
  const scheduleBoundsSave = () => {
    if (boundsTimer !== undefined) clearTimeout(boundsTimer)
    boundsTimer = setTimeout(() => {
      boundsTimer = undefined
      if (win.isDestroyed()) return
      const isMax = win.isMaximized()
      // macOS full screen is NOT a maximize: persist the NORMAL bounds
      // (the pre-full-screen size), so a restart never re-opens a
      // full-screen-shaped window. We do not persist the full-screen state
      // itself — only position, size and maximize.
      const rect = (isMax || win.isFullScreen()) ? win.getNormalBounds() : win.getBounds()
      saveWindowBounds({ ...rect, maximized: isMax })
    }, 250)
  }
  win.on('resize', scheduleBoundsSave)
  win.on('move', scheduleBoundsSave)
  win.on('maximize', scheduleBoundsSave)
  win.on('unmaximize', scheduleBoundsSave)
  win.on('enter-full-screen', scheduleBoundsSave)
  win.on('leave-full-screen', scheduleBoundsSave)
  // BZ round: the custom title bar's maximize/restore glyph must mirror the
  // window state without polling — push on every transition.
  const pushWindowState = (): void => {
    if (win.isDestroyed()) return
    win.webContents.send('aek-shell:window-state', {
      maximized: win.isMaximized(),
      fullScreen: win.isFullScreen(),
    })
  }
  win.on('maximize', pushWindowState)
  win.on('unmaximize', pushWindowState)
  // macOS: the green traffic light zooms the window — that IS the maximize
  // behavior (isMaximized()===true while zoomed) and emits `maximize`/
  // `unmaximize` above, so the glyph already follows it. No separate
  // zoom events exist on BrowserWindow/WebContents.
  win.on('enter-full-screen', pushWindowState)
  win.on('leave-full-screen', pushWindowState)
  // C round: write the file at boot too (not only after the first
  // resize/move), so the user can immediately verify the memory file
  // exists and which position/size the shell restored.
  scheduleBoundsSave()
  // The HTML document also carries a <title>; without this the renderer would
  // push it into the native caption and the text would come back.
  win.on('page-title-updated', (event) => { event.preventDefault() })
  // The star icon links to GitHub. Electron's default is a new BrowserWindow,
  // which is not a browser the user wants. Send http(s) to the SYSTEM browser
  // and refuse every other scheme (security: no file://, no custom protocols).
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//u.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    // Both names are this same console: the alias (what we load) and the
    // loopback literal (scripts, old bookmarks, the fallback path).
    if (url.startsWith(CANONICAL_URL) || url.startsWith(LOOPBACK_URL)) return
    event.preventDefault()
    if (/^https?:\/\//u.test(url)) void shell.openExternal(url)
  })
  const mismatch = portMismatchPage()
  if (mismatch) {
    win.loadURL(mismatch)
    return
  }
  const stopWatching = watchBackend(win)
  win.on('closed', stopWatching.stop)
  // A failed load is usually just "backend not up yet" and the watcher turns it
  // into the reconnecting page. The one case the watcher cannot fix is a
  // resolver that does not know `*.localhost`, so retry once on the literal and
  // remember that choice for every later reload.
  void win.loadURL(shellUrl).catch(() => {
    if (win.isDestroyed() || shellUrl === LOOPBACK_URL) return
    shellUrl = LOOPBACK_URL
    log.warn('host did not resolve, falling back to the loopback literal', { webHost: WEB_HOST, fallback: LOOPBACK_URL })
    console.log(`[main] ${WEB_HOST} did not resolve, falling back to ${LOOPBACK_URL}`)
    void win.loadURL(LOOPBACK_URL).catch(() => { /* the watcher retries */ })
    stopWatching.arm()
  })
  // The initial app load happens right now: arm its boot deadline from the
  // decision site (the `[aek-boot]` line arrives mid-load, before any
  // did-finish-load — see `showApp`).
  stopWatching.arm()
}

/**
 * X5 (2026-11-16): the shell-side install self-check.
 *
 * The web console is a remote document (the slot's web server URL), so it
 * cannot probe the user's environment — only this process can. Two fixed
 * channels, bridged through `src/preload/index.ts` (`window.aekShell`):
 *
 *   aek-shell:install-status  — read-only PATH/version probes + backend ping
 *   aek-shell:install-selected — global install of ALLOW-LISTED packages only
 *
 * No native dialogs (AGENTS §5): all results come back as data; the renderer
 * renders the checklist, the progress and the agent-prompt copy block.
 */
const INSTALLABLE_PKGS = [
  '@cheezmil/coraek',
  '@cheezmil/aek-prompt-manager',
  '@cheezmil/aek-websearch',
  '@cheezmil/aek-skill-manager',
] as const

/** `spawnSync` without a shell: the binary must already be on PATH. */
function probeBinary(name: string, args: string[]): string | undefined {
  try {
    const result = spawnSync(name, args, { timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const out = (result.stdout ?? '').trim()
    return result.status === 0 && out !== '' ? out.split('\n')[0] : undefined
  } catch {
    return undefined
  }
}

function registerShellInstallIpc(): void {
  ipcMain.handle('aek-shell:install-status', async () => {
    // X5b: the AEK system skill (`aek-usage` — the general install/deploy/
    // use/develop manual). The setup wizard's agent section points at this
    // ABSOLUTE path instead of inlining the whole procedure; the skill is
    // seeded into every slot's hub by `scripts/aek/seed-system-skills.mjs`.
    // Data-root-relative resolution, no hardcoded absolute paths (AGENTS §4).
    const systemSkillPath = join(slotHome(SLOT), 'skill-manager', 'aek-system-skill', 'aek-usage')
    const status = {
      node: probeBinary('node', ['--version']),
      pnpm: probeBinary('pnpm', ['--version']),
      npm: probeBinary('npm', ['--version']),
      aek: probeBinary('aek', ['--version']),
      aekpm: probeBinary('aekpm', ['--version']),
      aekws: probeBinary('aekws', ['--version']),
      aeksm: probeBinary('aeksm', ['--version']),
      skillPath: existsSync(systemSkillPath) ? systemSkillPath : undefined,
      backendUp: false,
      checkedAt: Date.now(),
    }
    // Ping this slot's canonical backend (the URL the window loads) with a
    // hard cap — a dead backend must not stall the checklist.
    try {
      const answer = await fetch(CANONICAL_URL, { signal: AbortSignal.timeout(2000) })
      status.backendUp = answer.status < 500
    } catch {
      status.backendUp = false
    }
    return status
  })

  ipcMain.handle('aek-shell:install-selected', (_event, packages: unknown) => {
    const safe = Array.isArray(packages) ? packages.filter((p): p is string => typeof p === 'string' && (INSTALLABLE_PKGS as readonly string[]).includes(p)) : []
    if (safe.length === 0) return { ok: false, tool: '', output: 'no allow-listed package selected' }
    // pnpm is the only supported package manager (user ruling: npm/yarn are
    // not allowed — the pnpm store layout and the AEK toolchain assume it).
    if (probeBinary('pnpm', ['--version']) === undefined) {
      return {
        ok: false,
        tool: 'pnpm',
        output: 'pnpm not found. pnpm is required (npm/yarn are not supported). Install it with: curl -fsSL https://get.pnpm.io/install.sh | sh',
      }
    }
    const args = ['add', '-g', ...safe]
    // Run from the user's home dir: a global install launched from inside
    // an AEK repo checkout would hit the workspace root and fail with
    // "workspace packages were not loaded into the store".
    const child = spawn('pnpm', args, { stdio: ['ignore', 'pipe', 'pipe'], cwd: homedir() })
    let output = ''
    const onChunk = (chunk: Buffer): void => {
      output += chunk.toString('utf8')
      if (output.length > 12000) child.kill() // keep the reply bounded
    }
    child.stdout?.on('data', onChunk)
    child.stderr?.on('data', onChunk)
    const timer = setTimeout(() => child.kill(), 5 * 60_000)
    return new Promise<ShellInstallResult>((resolve) => {
      child.on('close', (code) => {
        clearTimeout(timer)
        resolve({ ok: code === 0, tool: 'pnpm', output: output.trim().slice(-4000) })
      })
      child.on('error', (error: Error) => {
        clearTimeout(timer)
        resolve({ ok: false, tool: 'pnpm', output: `spawn failed: ${error.message}` })
      })
    })
  })
}

/**
 * BZ round: the custom title bar's bridge (the window-control half of
 * `aek-shell:*`; the install-checklist half lives above). The renderer is a
 * remote document (`aek.localhost`) and cannot drive its own OS window —
 * only the main process can. Static facts (platform / slot / version) ride
 * on one invoke; every button press is an explicit invoke that returns the
 * NEW state; maximize/unmaximize/full-screen transitions additionally push
 * `aek-shell:window-state` so the glyph stays in sync without polling.
 */
function registerShellWindowIpc(): void {
  ipcMain.handle('aek-shell:shell-meta', () => ({
    platform: process.platform,
    slot: SLOT,
    version: app.getVersion(),
  }))

  ipcMain.handle('aek-shell:window-control', (event, action: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    // Unknown action / no window: a no-op reply, never a throw (the bar
    // treats rejection as "state unchanged").
    if (win === null || (action !== 'minimize' && action !== 'maximize' && action !== 'close')) {
      return { maximized: false, fullScreen: false }
    }
    if (action === 'minimize') {
      win.minimize()
    } else if (action === 'maximize') {
      if (win.isMaximized()) win.unmaximize()
      else win.maximize()
    } else {
      // After `close` the object is mid-destroy — state queries on it
      // throw; the renderer dies with it, so report the closed state.
      win.close()
      return { maximized: false, fullScreen: false }
    }
    return { maximized: win.isMaximized(), fullScreen: win.isFullScreen() }
  })
}

registerShellInstallIpc()
registerShellWindowIpc()

app.whenReady().then(() => {
  // X5: inject the `window.aekShell` bridge into the (remote) web console
  // document. Electron 44: `session.registerPreloadScript` replaces the
  // removed `setPreloadScript`; it must run after the app is ready and the
  // script path must be absolute (packaged: inside the asar).
  // `.cts` forces CommonJS emission: the package is `"type": "module"`
  // (Electron 44 ESM main), but a SANDBOXED preload script cannot load ESM
  // ("Cannot use import statement outside a module").
  const preloadPath = join(APP_ROOT, 'preload', 'index.cjs')
  if (existsSync(preloadPath)) {
    session.defaultSession.registerPreloadScript({ filePath: preloadPath, id: 'aek-shell-bridge', type: 'frame' })
  }
  // BQ19-6: the `window.aekAux` bridge for plugin aux-windows (same session,
  // so the main console frame also carries it — it simply never uses it;
  // every channel resolves to the SENDING aux window, console sends are no-ops).
  const auxPreloadPath = join(APP_ROOT, 'preload', 'aux.cjs')
  if (existsSync(auxPreloadPath)) {
    session.defaultSession.registerPreloadScript({ filePath: auxPreloadPath, id: 'aek-aux-bridge', type: 'frame' })
  }
  // T round: the first log line of every boot — what this shell is, where it
  // points, and which channel built it. A white screen is read from here
  // forward: boot → backend probes → load events → renderer console.
  log.info('boot', {
    pid: process.pid,
    slot: SLOT,
    channel: isDev ? 'dev' : 'prod',
    electron: process.versions.electron,
    node: process.versions.node,
    webHost: WEB_HOST,
    webPort: WEB_PORT,
    shellUrl,
    headless: HEADLESS,
    packaged: packaged?.slot ?? 'source-tree',
  })
  // The menu (and its dev-tools accelerators) is independent of windows, so
  // it is installed in headless mode too — harmless, keeps one code path.
  registerApplicationMenu()
  // Each bundle registers itself in the macOS Accessibility list on launch.
  registerAccessibility()
  // Headless mode: the slot's web server runs, but no window is created, so
  // macOS never shows a second Dock icon for an "inactive" slot that is only
  // being kept warm (or verified). The app stays alive until it is stopped.
  if (HEADLESS) {
    log.info('headless mode: no window', { slot: SLOT, webPort: WEB_PORT })
    console.log(`[main] headless mode: no window (slot ${SLOT}, web port ${WEB_PORT})`)
    return
  }
  createWindow()
  app.on('activate', () => {
    // The aekqg aux window keeps the app alive on macOS even after the
    // MAIN window is closed, so `getAllWindows().length === 0` never becomes
    // true and re-activating (Dock click / `open <bundle>`) re-created
    // nothing — the app looked "dead" while a hotkey-only process lingered
    // (2026-12-04: main window gone, no reopen path). Track the main window
    // itself: recreate it when it is missing, re-show it when it is not.
    const main = mainWindowRef
    if (main === undefined || main.isDestroyed()) {
      createWindow()
    } else {
      if (main.isMinimized()) main.restore()
      main.show()
      main.focus()
    }
  })
  // BQ32-4: the user-configurable "toggle AEK main window show/hide" global
  // hotkey (基础设置 → general → `aek-home.shellHotkey`). The settings page
  // writes the slot preferences file; re-read it every 30s so a new /
  // changed / removed hotkey takes effect without a shell restart (mirrors
  // the aux-window manifest poll below). Empty = disabled; a failed
  // registration (OS conflict or invalid grammar) logs and leaves no
  // shortcut behind. BQ37-1: press toggles show/hide — a visible main
  // window is hidden (app stays alive in the Dock); a hidden / minimized
  // one is shown and focused. A destroyed / missing window is recreated.
  let shellHotkey: string | undefined
  const applyShellHotkey = (): void => {
    let configured = ''
    try {
      const prefs = JSON.parse(readFileSync(join(slotHome(SLOT), 'preferences', 'aek-home.json'), 'utf8')) as Record<string, unknown>
      configured = typeof prefs['aek-home.shellHotkey'] === 'string' ? prefs['aek-home.shellHotkey'] : ''
    } catch {
      configured = ''
    }
    const next = configured.trim()
    if (shellHotkey !== undefined) globalShortcut.unregister(shellHotkey)
    shellHotkey = undefined
    if (next === '') return
    try {
      const registered = globalShortcut.register(next, () => {
        const win = mainWindowRef
        if (win === undefined || win.isDestroyed()) {
          createWindow()
          return
        }
        if (win.isVisible()) {
          // BQ37-1: visible → hide (keeps the app alive in the Dock on macOS).
          win.hide()
          return
        }
        // hidden / minimized → show and focus.
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
      })
      if (registered) {
        shellHotkey = next
        log.info('AEK main-window hotkey registered', { hotkey: next })
      } else {
        log.warn('AEK main-window hotkey registration failed (in use elsewhere)', { hotkey: next })
      }
    } catch (error) {
      log.warn('AEK main-window hotkey is not a valid accelerator', { hotkey: next, error: String(error) })
    }
  }
  // BQ19-6: materialize plugin-declared aux-windows (the aekqg hotkey window
  // among them) from the host manifest. The first refresh races the backend
  // boot (null-safe — a down backend simply keeps the previous state); the
  // slow poll picks up hotkey / window option changes from the settings page
  // without a shell restart.
  const auxOpts = {
    canonicalUrl: CANONICAL_URL,
    slot: SLOT,
    // BQ32-1: per-aux-window position/size memory, persisted next to the
    // main window-bounds file in the slot's desktop dir.
    boundsDir: join(SLOT_HOME, isDev ? 'desktop-dev' : 'desktop'),
  }
  initAuxWindows(auxOpts)
  void refreshAuxWindows(auxOpts)
  setInterval(() => {
    void refreshAuxWindows(auxOpts)
  }, 30_000).unref()
  // BQ33-3: the shell hotkey applies AFTER initAuxWindows (whose BQ27-2
  // cleanup used to wipe a hotkey registered moments earlier). With the
  // selective cleanup in place the ordering is belt-and-braces, but it
  // keeps the boot-end state deterministic: the last registration wins.
  applyShellHotkey()
  setInterval(applyShellHotkey, 30_000).unref()
})

app.on('will-quit', () => {
  // BQ19-6: drop aux windows + their global shortcuts on the quit path.
  disposeAuxWindows()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
