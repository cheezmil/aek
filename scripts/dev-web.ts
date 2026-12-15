/**
 * The Web development loop: build once, serve through the AEK web host (`aek web`), and keep every
 * browser-side artifact rebuilt on source edits, in one terminal.
 *
 * Stages, in order: `pnpm run build:artifacts` (skipped by `--skip-build`), three
 * long-lived watchers, then `aek web` (skipped by `--no-serve`). The watchers
 * exist because the console host links built lib products rather than
 * sources: `tsc -b tsconfig.client.json --watch` emits `lib/types` (the tsdown
 * lib entries are that emit, not `src`), tsdown watch bundles `lib/index.js`
 * and `lib/client.js`, and `vite build --watch` rewrites the aek-web console's `dist`, which
 * `aek web` serves. A missing watcher does not fail — it silently shows the
 * previous artifact, so an edit appears to do nothing; any stage exiting on its
 * own therefore stops the loop with exit code 1.
 *
 * Reload signaling is not this script's business — the host webserver
 * stat-polls the bundles it serves and broadcasts `rebuilt` frames itself, so
 * any process that rewrites `lib/client.js` files triggers reloads.
 *
 * MUST NOT run beside `pnpm run build` or `build:artifacts`: they write the same `lib/` and
 * `aek-web/dist/` trees. The build stage here finishes before any watcher starts.
 *
 * Usage: `pnpm run dev:web [--skip-build] [--no-serve] [--no-shell] [--poll[=ms]] [aek web arguments]`.
 * `--skip-build` requires the artifact tree from a prior `build` or `build:artifacts`: every
 * watcher is incremental over the previous stage's output and none of them
 * bootstraps a missing tree. `--no-serve` keeps only the watchers, for a
 * `aek web` started elsewhere. `--poll` switches the source watchers to polling
 * (default 500ms): network mounts (weka) deliver no inotify events, so native
 * watching sees the initial build only and never a source change. Polling has
 * to reach tsc too — a native-watching tsc never re-emits `lib/types`, which
 * strands the other two stages on stale input. `--no-shell` keeps the debug
 * flow off the Electron shell entirely (the host still skips the system
 * browser; start the shell yourself with `node scripts/aek/arbiter.mjs
 * start-half next shell`).
 *
 * U round: the webui debug surface is the slot's Electron shell, never the
 * system browser. When serving for the `next` slot (or `AEK_SLOT=next`), the
 * `aek web` stage is forced `--no-open` and the script reuses the running dev
 * shell (CDP port) or launches one — Windows/macOS always have a desktop,
 * Linux auto-detects one (DISPLAY / WAYLAND_DISPLAY / XDG_SESSION_TYPE) and a
 * headless setup simply skips the shell. The prod `aek` slot keeps the
 * upstream open-browser behavior: a server-facing host has no shell to debug
 * against.
 *
 * V6b-2: the tsdown watch stage runs in an isolated child process, because
 * its rolldown native arena and sourcemap footprint are what spike the loop's
 * memory on rebuild storms. The main loop spawns a second `dev-web.ts` with
 * `AEK_DEV_WEB_WATCH_CHILD=1`; that child re-runs the discovery, drives the
 * tsdown watch in its own process, writes the `AEK_DEV_WEB_READY_FILE` marker
 * once its initial build completes, and then parks. The main loop waits for
 * the marker before starting the later stages, so vite's first build still
 * reads current lib bundles. A child that dies on its own is a stale stage
 * like any other and stops the loop.
 *
 * Shutdown: Ctrl+C reaches every stage through the terminal's process group, so
 * the script only waits for them and escalates survivors; SIGTERM is addressed
 * to this process alone and is forwarded once. The exit code is 130 after
 * SIGINT, 0 after SIGTERM, and 1 when a stage exited on its own.
 *
 * Each package keeps its own tsdown.config.ts untouched: this script layers
 * `watch` through API-level inline config (tsdown workspace mode fills inline
 * keys under each package's file config, and no package config defines it).
 */
import { existsSync, globSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execa } from 'execa'
import { build } from 'tsdown'
import type { TsdownBundle } from 'tsdown'
import {
  CLIENT_BUILD_PROFILE_SELECTOR,
  clientBuildProcessEnvironment,
  repositoryClientBuildEnvironment,
} from './client-build-environment.ts'
import { pnpmInvocation } from './pnpm-invocation.ts'
import { buildFlagsEnv } from './aek/build-flags.mjs'
import { devAutoReloadForSlot, writeDevReloadStampForSlot } from './aek/dev-auto-reload.mjs'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))

/** Client-face type emit feeding every tsdown lib entry in the watch set. */
const CLIENT_TYPE_PROGRAM = 'tsconfig.client.json'

/** Console-app workspace whose dist `aek web` serves (B2: the standalone aek-web console, not the dsh shell). */
const CONSOLE_PACKAGE = '@cheezmil/aek-web'

/**
 * Test infrastructure builds through the client preset but never enters the
 * shell's module graph, so it is not a dev-loop artifact.
 */
const TEST_INFRASTRUCTURE_PREFIX = 'packages/test-support/'

/**
 * Sample one local public environment for every long-lived watcher stage.
 * @param root - repository root supplying version and Git metadata.
 * @param environment - watcher launch environment supplying public extensions.
 * @returns process environment shared by tsdown and spawned watcher stages.
 */
export function devWebBuildEnvironment(
  root: string,
  environment: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return clientBuildProcessEnvironment(environment, repositoryClientBuildEnvironment(root, environment))
}

/** Resolved `dev-web` command line: the script's own flags plus the arguments forwarded to `aek web`. */
export interface DevWebArguments {
  /** Skip the `pnpm run build:artifacts` that otherwise precedes the watchers. */
  readonly skipBuild: boolean
  /** Start `aek web`; false keeps only the rebuild watchers beside an already running server. */
  readonly serve: boolean
  /** Source-watcher polling interval in milliseconds; undefined selects native watching. */
  readonly pollInterval: number | undefined
  /** U round: when true the debug flow leaves the Electron shell alone (no reuse, no launch). */
  readonly noShell: boolean
  /** Arguments forwarded verbatim to `aek web`, in order. */
  readonly appArgs: readonly string[]
}

/** Polling interval selected by a bare `--poll`. */
const DEFAULT_POLL_INTERVAL = 500

/** V6b-2: env var marking this dev-web.ts run as the isolated tsdown watch child. */
const WATCH_CHILD_ENV = 'AEK_DEV_WEB_WATCH_CHILD'
/** V6b-2: env var carrying the ready-marker path the watch child writes after its initial build. */
const WATCH_READY_FILE_ENV = 'AEK_DEV_WEB_READY_FILE'
/** V6b-2: env var carrying the parent's polling interval for the watch child. */
const WATCH_POLL_ENV = 'AEK_DEV_WEB_POLL'
/** How long the main loop waits for the watch child's ready marker before giving up. */
const WATCH_READY_TIMEOUT_MS = 15 * 60_000

/**
 * Parse the script's command line. `--skip-build`, `--no-serve`, `--no-shell`,
 * and `--poll[=ms]` belong to this script; a bare `--` is dropped; every other
 * token is forwarded to `aek web`.
 * @param argv - arguments after the script path.
 * @returns the resolved flags and forwarded arguments.
 * @throws Error when `--poll` carries a non-positive or non-integer interval, or
 * when `--no-serve` leaves forwarded arguments without a `aek web` process.
 */
export function parseDevWebArguments(argv: readonly string[]): DevWebArguments {
  let skipBuild = false
  let serve = true
  let noShell = false
  let pollInterval: number | undefined
  const appArgs: string[] = []
  for (const arg of argv) {
    // `pnpm run` forwards a `--` separator verbatim; it carries no meaning here.
    if (arg === '--') continue
    if (arg === '--skip-build') skipBuild = true
    else if (arg === '--no-serve') serve = false
    else if (arg === '--no-shell') noShell = true
    else if (arg === '--poll' || arg.startsWith('--poll=')) {
      pollInterval = arg === '--poll' ? DEFAULT_POLL_INTERVAL : Number(arg.slice('--poll='.length))
      if (!Number.isInteger(pollInterval) || pollInterval <= 0) throw new Error(`dev-web: invalid --poll interval "${arg}"`)
    } else appArgs.push(arg)
  }
  if (!serve && appArgs.length > 0) {
    throw new Error(`dev-web: --no-serve leaves no aek web process for ${appArgs[0] ?? ''}`)
  }
  return { skipBuild, serve, pollInterval, noShell, appArgs }
}

/**
 * U round: the webui debug surface is the slot's Electron shell, never the
 * system browser. Windows and macOS always have a desktop; Linux auto-detects
 * a desktop environment (a running X or Wayland session) and a headless setup
 * skips the shell.
 * @param environment - the environment whose desktop markers are checked.
 * @param platform - the platform to decide for (injectable for tests).
 * @returns true when an Electron shell is a sensible debug surface here.
 */
export function isDesktopEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): boolean {
  switch (platform) {
    case 'win32':
    case 'darwin':
      return true
    case 'linux':
      return [environment.DISPLAY, environment.WAYLAND_DISPLAY, environment.XDG_SESSION_TYPE]
        .some(value => value !== undefined && value !== '')
    default:
      return false
  }
}

/**
 * U round: the debug-flow host never opens the system browser (the shell is
 * the debug surface); forwarded arguments already carrying `--no-open` are
 * kept untouched.
 * @param appArgs - the caller's `aek web` arguments.
 * @returns the arguments the host stage receives.
 */
export function devWebHostArgs(appArgs: readonly string[]): string[] {
  return appArgs.includes('--no-open') ? [...appArgs] : [...appArgs, '--no-open']
}

/**
 * U round: reuse the running dev shell or launch one, without ever failing the
 * dev loop — a missing shell only means the operator debugs via the printed
 * URL. Non-blocking: the watchers and the host keep running while this polls.
 * @param options - slot, ports, and the `--no-shell` choice.
 */
async function manageDevShell(options: { slot: string; webPort: number; cdpPort: number; noShell: boolean }): Promise<void> {
  if (options.noShell) {
    console.log(`dev-web: --no-shell — leaving the Electron shell alone (start it yourself: node scripts/aek/arbiter.mjs start-half ${options.slot} shell)`)
    return
  }
  const hostReady = await httpUp(`http://127.0.0.1:${options.webPort}`, 20_000)
  if (!hostReady) {
    console.warn(`dev-web: host ${options.webPort} did not answer within 20s — skipping the dev shell launch`)
    return
  }
  if (await httpUp(`http://127.0.0.1:${options.cdpPort}/json/version`, 3_000, 500)) {
    console.log(`dev-web: dev shell already running (CDP ${options.cdpPort}) — reusing it`)
    return
  }
  if (!isDesktopEnvironment()) {
    console.log(`dev-web: headless (no desktop environment detected) — skipping the Electron shell; open http://127.0.0.1:${options.webPort} manually`)
    return
  }
  const shared = await import('./aek/shared-logic.mjs')
  const { launchShellForSlot } = shared
  let shell
  try {
    shell = launchShellForSlot(options.slot)
  } catch (error) {
    console.warn(`dev-web: dev shell launch threw (${String(error)}) — continuing without it`)
    return
  }
  if (shell === null) {
    console.warn('dev-web: dev shell launch unavailable (bundle missing or not branded) — continuing without it')
    return
  }
  console.log(`dev-web: dev shell launched (CDP ${options.cdpPort}); the system browser stays closed in the debug flow`)
}

/**
 * Poll an HTTP endpoint until it answers or the deadline passes.
 * @param url - the endpoint to probe.
 * @param timeoutMs - the whole poll window.
 * @param intervalMs - the gap between probes.
 * @returns true as soon as one probe succeeds.
 */
async function httpUp(url: string, timeoutMs: number, intervalMs = 500): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1_500) })
      if (res.ok) return true
    } catch {
      // Connection refused / timeout: not up yet (or down).
    }
    if (Date.now() > deadline) return false
    await new Promise(resolve => setTimeout(resolve, intervalMs))
  }
}

/**
 * Discover the watch workspace by declaration: every packages/<group>/<name>
 * whose package.json carries `dsh.client` with platform "web" is a client
 * plugin bundle emitter. Scanned once at startup — a package added while
 * watching means restarting this script.
 * @param root - repository root containing the grouped package directories.
 * @returns workspace-relative plugin package directories.
 */
export function discoverPluginDirs(root = repoRoot): string[] {
  const dirs: string[] = []
  for (const manifestPath of globSync(['packages/*/*/package.json', 'packages/aek/*/*/package.json', 'packages/aek/*/*/*/package.json'], { cwd: root }).sort()) {
    const manifest = JSON.parse(readFileSync(join(root, manifestPath), 'utf8')) as {
      dsh?: { client?: { platform?: unknown } }
    }
    if (manifest.dsh?.client?.platform === 'web') dirs.push(dirname(manifestPath).split(sep).join('/'))
  }
  return dirs
}

/**
 * Discover the statically linked library packages: the other half of the same
 * partition {@link discoverPluginDirs} takes. A package that builds through the
 * client preset without declaring `dsh.client` has no loader-delivered browser
 * half, so the compile shell links its `lib/index.js` instead — and an edit to
 * its source reaches the browser only once that bundle is rewritten. Deriving
 * the set from the build preset rather than a hand list keeps it correct when
 * dependency sections move around; deriving it from `dependencies` would not,
 * because client packages declare their build inputs as devDependencies.
 * @param root - repository root containing the grouped package directories.
 * @returns workspace-relative library package directories.
 */
export function discoverLibraryDirs(root = repoRoot): string[] {
  const dirs: string[] = []
  for (const configPath of globSync(['packages/*/*/tsdown.config.ts', 'packages/aek/*/*/tsdown.config.ts', 'packages/aek/*/*/*/tsdown.config.ts'], { cwd: root }).sort()) {
    const dir = dirname(configPath).split(sep).join('/')
    if (dir.startsWith(TEST_INFRASTRUCTURE_PREFIX)) continue
    if (!readFileSync(join(root, configPath), 'utf8').includes('tsdown.client.ts')) continue
    const manifest = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')) as {
      dsh?: { client?: unknown }
    }
    if (manifest.dsh?.client === undefined) dirs.push(dir)
  }
  return dirs
}

/**
 * Start the tsdown watch build used by `pnpm run dev:web`.
 * @param root - repository or fixture root passed to tsdown.
 * @param pluginDirs - workspace-relative package directories to watch.
 * @param pollInterval - optional source-watcher polling interval in milliseconds.
 * @returns live bundles after every watcher has completed its initial build and package-owned post-build hooks.
 */
export async function watchClientPlugins(
  root: string,
  pluginDirs: readonly string[],
  pollInterval?: number,
): Promise<TsdownBundle[]> {
  let resolveInitialBuilds: (() => void) | undefined
  const initialBuilds = new Promise<void>((resolve) => { resolveInitialBuilds = resolve })
  const initialized = new WeakSet<object>()
  const readiness: { expectedBuilds?: number; initializedBuilds: number } = { initializedBuilds: 0 }
  const bundles = await build({
    cwd: root,
    workspace: [...pluginDirs],
    configLoader: 'native',
    watch: true,
    // Workspace hooks override inline hooks; onSuccess runs after each package's build:done work.
    onSuccess: (options) => {
      if (initialized.has(options)) return
      initialized.add(options)
      readiness.initializedBuilds += 1
      if (
        readiness.expectedBuilds !== undefined
        && readiness.initializedBuilds >= readiness.expectedBuilds
      ) resolveInitialBuilds?.()
    },
    ...pollInterval !== undefined
      ? { inputOptions: { watch: { watcher: { usePolling: true, pollInterval } } } }
      : {},
  })
  readiness.expectedBuilds = bundles.length
  if (readiness.initializedBuilds >= readiness.expectedBuilds) resolveInitialBuilds?.()
  await initialBuilds
  return bundles
}

/**
 * Discover and validate the two watch sets at once.
 * @param root - repository root containing the grouped package directories.
 * @returns the plugin and library directories, or null when either set is
 * empty (the reason is logged).
 */
export function resolveWatchDirs(root = repoRoot): { pluginDirs: string[]; libraryDirs: string[] } | null {
  const pluginDirs = discoverPluginDirs(root)
  const libraryDirs = discoverLibraryDirs(root)
  if (pluginDirs.length === 0) {
    console.error('dev-web: no dsh.client (platform "web") packages found under packages/')
    return null
  }
  if (libraryDirs.length === 0) {
    console.error('dev-web: no client-preset library packages found under packages/ — the compile shell links their lib products, so an empty set means the discovery predicate is stale')
    return null
  }
  return { pluginDirs, libraryDirs }
}

/**
 * V6b-2: the environment hand-off from the main loop to the isolated tsdown
 * watch child. The child re-runs discovery and {@link watchClientPlugins}
 * itself, writes the ready marker once its initial build completes, and then
 * parks — so its rolldown native arena and sourcemap memory stay out of the
 * main loop.
 * @param readyFile - marker the child writes after its initial build.
 * @param pollInterval - optional source-watcher polling interval forwarded to the child.
 * @returns the environment entries that mark and configure the child mode.
 */
export function watchChildEnvironment(readyFile: string, pollInterval?: number): NodeJS.ProcessEnv {
  return {
    [WATCH_CHILD_ENV]: '1',
    [WATCH_READY_FILE_ENV]: readyFile,
    ...(pollInterval !== undefined ? { [WATCH_POLL_ENV]: String(pollInterval) } : {}),
  }
}

/**
 * V6b-2: the main loop's gate on the watch child's initial build. The later
 * stages must not start until every tsdown watcher has finished its initial
 * build, so vite's first build reads current lib bundles.
 * @param readyFile - marker the child writes after its initial build.
 * @param abort - returns true once a stop was requested, ending the wait.
 * @param timeoutMs - how long to wait for a child that never reports ready.
 * @param pollMs - gap between marker checks.
 * @returns true when the marker appeared, false when the wait was aborted or timed out.
 */
export async function waitWatchReady(
  readyFile: string,
  abort: () => boolean,
  timeoutMs = WATCH_READY_TIMEOUT_MS,
  pollMs = 500,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (!existsSync(readyFile)) {
    if (abort()) return false
    if (Date.now() >= deadline) return false
    await new Promise(resolve => setTimeout(resolve, pollMs))
  }
  return true
}

/**
 * V6b-2: the watch child's entry. It re-runs the discovery the main loop
 * performed, drives the tsdown watch in-process (the isolation is the child
 * itself), writes the ready marker, and parks until signaled: when the
 * tsdown watcher stops, the event loop drains and the child exits on its
 * own, which the main loop's supervisor reports as a stale stage.
 */
async function runWatchChild(): Promise<void> {
  const pollRaw = process.env[WATCH_POLL_ENV]
  let pollInterval: number | undefined
  if (pollRaw !== undefined && pollRaw !== '') {
    pollInterval = Number(pollRaw)
    if (!Number.isInteger(pollInterval) || pollInterval <= 0) {
      console.error(`dev-web: invalid ${WATCH_POLL_ENV} interval "${pollRaw}"`)
      process.exit(1)
    }
  }
  const readyFile = process.env[WATCH_READY_FILE_ENV]
  const dirs = resolveWatchDirs()
  if (dirs === null) process.exit(1)
  const bundles = await watchClientPlugins(repoRoot, [...dirs.pluginDirs, ...dirs.libraryDirs], pollInterval)
  if (readyFile !== undefined && readyFile !== '') writeFileSync(readyFile, String(Date.now()))
  let finishing = false
  const finish = async (code: number): Promise<void> => {
    if (finishing) return
    finishing = true
    for (const bundle of bundles) await bundle[Symbol.asyncDispose]()
    process.exit(code)
  }
  // The child receives the terminal's SIGINT through the process group and
  // SIGTERM from the main loop's escalation; both dispose the bundles first.
  process.on('SIGINT', () => { void finish(130) })
  process.on('SIGTERM', () => { void finish(0) })
  console.log(`dev-web: tsdown watch isolated in child pid ${String(process.pid)}; parking until signaled`)
  // Park: the tsdown watchers hold the event loop; once they stop, the loop
  // drains and this child exits by itself.
  await new Promise<never>(() => { /* never settles; the child exits by drain or signal */ })
}

/** One long-lived stage process as the supervisor observes it. */
export interface StageHandle {
  /** Command label used in diagnostics. */
  readonly name: string
  /** Settles with the exit code, or null when a signal ended the stage. */
  readonly exited: Promise<number | null>
  /**
   * Deliver one signal; a no-op once the stage has exited.
   * @param signal - the signal to send.
   */
  kill(signal: NodeJS.Signals): void
}

/** How a requested stop reaches the stages. */
export interface StageStop {
  /** Signal sent to every live stage first; omitted when the terminal already delivered SIGINT to them. */
  readonly signal?: NodeJS.Signals | undefined
  /** Milliseconds to wait for exits before escalating to SIGTERM, and again before SIGKILL. */
  readonly graceMs: number
}

/**
 * Own the live stages: report a stage that exits before a stop was requested,
 * and on a requested stop signal, wait, and escalate until every stage has exited.
 */
export class StageSupervisor {
  private readonly live = new Set<StageHandle>()
  private stopping = false

  /**
   * @param onStale - receives the stage name and exit code when a stage exits before a stop was requested.
   */
  constructor(private readonly onStale: (stage: string, code: number | null) => void) {}

  /**
   * Track one started stage until it exits.
   * @param stage - the stage to supervise.
   */
  add(stage: StageHandle): void {
    this.live.add(stage)
    void stage.exited.then((code) => {
      this.live.delete(stage)
      if (!this.stopping) this.onStale(stage.name, code)
    })
  }

  /**
   * Stop every live stage and resolve once all of them have exited.
   * @param stop - initial signal and the grace period between escalation steps.
   */
  async stop(stop: StageStop): Promise<void> {
    this.stopping = true
    const escalation: (NodeJS.Signals | undefined)[] = [stop.signal]
    if (stop.signal !== 'SIGTERM') escalation.push('SIGTERM')
    for (const signal of escalation) {
      if (this.live.size === 0) return
      if (signal !== undefined) for (const stage of this.live) stage.kill(signal)
      await this.settled(stop.graceMs)
    }
    for (const stage of this.live) stage.kill('SIGKILL')
    await Promise.all([...this.live].map(stage => stage.exited))
  }

  private async settled(graceMs: number): Promise<void> {
    let timer: NodeJS.Timeout | undefined
    await Promise.race([
      Promise.all([...this.live].map(stage => stage.exited)),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, graceMs) }),
    ])
    clearTimeout(timer)
  }
}

/**
 * Grace period per escalation step. `aek web` gives its plugin tree five seconds
 * to dispose after the first signal; escalating earlier would turn the graceful
 * drain into a forced exit.
 */
const STOP_GRACE_MS = 6_000

/**
 * Spawn one long-lived stage with inherited stdio and hand it to the supervisor.
 * @param supervisor - owner that reports an unexpected exit and stops the stage on shutdown.
 * @param name - command label used in diagnostics.
 * @param command - executable, resolved from the workspace bins when `local` is set.
 * @param args - command arguments.
 * @param local - whether to resolve `command` from the workspace's installed bins.
 * @param env - extra environment entries merged over the inherited process environment.
 */
function spawnStage(
  supervisor: StageSupervisor,
  name: string,
  command: string,
  args: readonly string[],
  local: boolean,
  env: NodeJS.ProcessEnv = {},
): void {
  const child = execa(command, [...args], {
    cwd: repoRoot,
    stdio: 'inherit',
    preferLocal: local,
    reject: false,
    env,
  })
  supervisor.add({
    name,
    exited: child.then(result => result.exitCode ?? null),
    kill(signal) { child.kill(signal) },
  })
}

/**
 * Build every repository artifact, without the aggregate test and script
 * typechecks, with the launch environment untouched:
 * `scripts/build.ts` samples the public client values itself.
 * @returns the build's exit code, or null when a signal ended it.
 */
async function runBuild(): Promise<number | null> {
  const invocation = pnpmInvocation(['run', 'build:artifacts'])
  const result = await execa(invocation.command, invocation.args, { cwd: repoRoot, stdio: 'inherit', reject: false })
  return result.exitCode ?? null
}

/**
 * Record a fresh build stamp for the `next` slot whenever the console dist's
 * entry file advances, so the running dev shell reloads the window when a
 * dev-web build lands. The host is a plain static server: it keeps serving the
 * URL while the running renderer still holds the previous in-memory bundle, so
 * without this the shell stays stale until somebody reloads it by hand. The
 * poller is no-op while the slot's auto-reload switch is off, and stops
 * reporting once shutdown is requested.
 *
 * @param shutdownRequested - true once the loop is tearing down.
 * @returns a stop function for the poller timer.
 */
function startDevReloadStampPoller(shutdownRequested: () => boolean): () => void {
  const distEntry = join(repoRoot, 'apps', 'aek-web', 'dist', 'index.html')
  let lastMtime = 0
  try {
    lastMtime = statSync(distEntry).mtimeMs
  } catch {
    lastMtime = 0 // no dist yet; the first build that lands bumps the stamp
  }
  const timer = setInterval(() => {
    if (shutdownRequested()) return
    let mtime = 0
    try {
      mtime = statSync(distEntry).mtimeMs
    } catch {
      return // nothing built yet
    }
    if (mtime === lastMtime) return
    lastMtime = mtime
    if (devAutoReloadForSlot('next').autoReload) writeDevReloadStampForSlot('next')
  }, 1000)
  return () => { clearInterval(timer) }
}

const invokedPath = process.argv[1]
const isMain = invokedPath !== undefined && import.meta.url === pathToFileURL(resolve(invokedPath)).href
if (isMain && process.env[WATCH_CHILD_ENV] === '1') {
  // V6b-2: this run is the isolated tsdown watch child spawned by the main
  // loop, not a user entry.
  void runWatchChild()
} else if (isMain) {
  let options: DevWebArguments
  try {
    options = parseDevWebArguments(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    console.error('dev-web: usage: pnpm run dev:web [--skip-build] [--no-serve] [--poll[=ms]] [aek web arguments]')
    process.exit(1)
  }

  // Shutdown is requested once, by a terminal signal or by a stage exiting on
  // its own; `signal` stays unset for SIGINT because the terminal's process
  // group already delivered it to every stage.
  const shutdown = Promise.withResolvers<number>()
  const requested: { code?: number; signal?: NodeJS.Signals } = {}
  const shutdownRequested = (): boolean => requested.code !== undefined
  const requestShutdown = (code: number, signal: NodeJS.Signals | undefined): void => {
    if (shutdownRequested()) return
    requested.code = code
    if (signal !== undefined) requested.signal = signal
    shutdown.resolve(code)
  }
  const supervisor = new StageSupervisor((stage, code) => {
    console.error(`dev-web: ${stage} exited (code ${String(code)}); stopping the other stages`)
    requestShutdown(1, 'SIGTERM')
  })
  // The dev-shell build-stamp poller (a 1s interval) is started only when
  // serving the `next` slot; stopping it is a no-op when it was never started.
  let stopStampPoller: (() => void) | undefined
  // Persistent listeners, not `once`: the tsdown watchers bundle signal-exit,
  // which re-raises a signal whenever it finds no other listener left and would
  // terminate this process in the middle of the teardown below.
  process.on('SIGINT', () => { requestShutdown(130, undefined) })
  process.on('SIGTERM', () => { requestShutdown(0, 'SIGTERM') })

  // BB round: the source-map build flag. dev-web builds and serves the `next`
  // slot, so it reads that slot's persisted flag (the console toggle writes
  // `<next-AEK_HOME>/build-flags.json`). Export it before the initial build AND
  // the vite `--watch` stage (both inherit process.env) so the dev dist honors
  // it. Absent / off keeps the historical no-map build.
  process.env.AEK_WEB_SOURCEMAP = buildFlagsEnv('next').AEK_WEB_SOURCEMAP

  const buildExit = options.skipBuild ? 0 : await runBuild()
  if (shutdownRequested()) process.exit(await shutdown.promise)
  if (buildExit !== 0) {
    console.error(`dev-web: pnpm run build:artifacts exited (code ${String(buildExit)})`)
    process.exit(1)
  }

  const buildEnvironment = devWebBuildEnvironment(repoRoot, process.env)
  for (const name of Object.keys(process.env)) {
    if (name === CLIENT_BUILD_PROFILE_SELECTOR || name.startsWith('DSH_CLIENT_')) {
      Reflect.deleteProperty(process.env, name)
    }
  }
  for (const [name, value] of Object.entries(buildEnvironment)) {
    if (name.startsWith('DSH_CLIENT_') && value !== undefined) process.env[name] = value
  }

  const watchDirs = resolveWatchDirs()
  if (watchDirs === null) process.exit(1)
  const { pluginDirs, libraryDirs } = watchDirs

  // tsc has no polling interval flag, so `--poll` selects its fixed-interval
  // watchers rather than an interval. Dropping that translation leaves tsc
  // natively watching on a network mount where inotify never fires: it stops
  // re-emitting lib/types, and the two later stages then rebuild forever from
  // stale input without printing anything.
  spawnStage(supervisor, `tsc -b ${CLIENT_TYPE_PROGRAM} --watch`, 'tsc', [
    '-b', CLIENT_TYPE_PROGRAM, '--watch', '--preserveWatchOutput',
    ...options.pollInterval !== undefined
      ? ['--watchFile', 'fixedPollingInterval', '--watchDirectory', 'fixedPollingInterval']
      : [],
  ], true)

  // The tsdown initial build must finish before the dist watcher starts so
  // vite's first build reads current lib bundles rather than whatever the
  // last full build left. That watch now runs in an isolated child process
  // (V6b-2): its rolldown native arena and sourcemap footprint stay out of
  // this loop, and the child writes a ready marker once its initial build
  // completes. Its own watch then covers later lib rewrites.
  const readyFile = join(tmpdir(), `aek-dev-web-watch-ready-${String(process.pid)}`)
  rmSync(readyFile, { force: true })
  spawnStage(
    supervisor,
    'tsdown watch',
    process.execPath,
    ['--import', 'tsx/esm', join(repoRoot, 'scripts', 'dev-web.ts')],
    false,
    watchChildEnvironment(readyFile, options.pollInterval),
  )
  if (!shutdownRequested()) {
    const ready = await waitWatchReady(readyFile, shutdownRequested)
    if (ready) {
      // Through the console app's own `watch` script rather than vite's API: vite is
      // not a repository-root dependency, and more importantly the vite root is its
      // working directory — `resolve.dedupe` resolves react from that root, so
      // running vite from anywhere but apps/aek-web silently switches which react
      // copy the bundle gets.
      spawnStage(supervisor, 'vite build --watch', 'pnpm', ['--filter', CONSOLE_PACKAGE, 'run', 'watch'], false)
      // The same launch vector as the `aek web` command, so the served Host runs
      // from source exactly as `aek web` would.
      if (options.serve) {
        // U round: the debug flow's host never opens the system browser — but only
        // for the dev slot. A prod-slot host (`AEK_SLOT=aek`) serves a server
        // deployment where the default browser IS the debug surface, so it keeps
        // the upstream open behavior.
        const shellSlot = process.env.AEK_SLOT ?? 'next'
        const hostArgs = shellSlot === 'next' ? devWebHostArgs(options.appArgs) : options.appArgs
        spawnStage(supervisor, 'aek web', process.execPath, [
          '--import', 'tsx/esm', 'apps/cli/src/bin.ts', 'web', ...hostArgs,
        ], false)
        if (shellSlot === 'next') {
          // Reuse or launch the slot's dev shell without blocking the loop:
          // watchers and host keep serving while this polls.
          const shared = await import('./aek/shared-logic.mjs')
          const slot = shared.SLOTS.next
          if (slot !== undefined) {
            void manageDevShell({ slot: 'next', webPort: slot.webPort, cdpPort: slot.cdpPort, noShell: options.noShell })
          }
          // Record a build stamp so the running dev shell reloads the window
          // when a dev-web build lands (the host is a plain static server and
          // does not push a rebuild signal to an open renderer).
          stopStampPoller = startDevReloadStampPoller(shutdownRequested)
        }
      }
      console.log(
        `dev-web: watching ${String(pluginDirs.length)} client plugin packages`
        + ` and ${String(libraryDirs.length)} statically linked library packages`
        + (options.pollInterval !== undefined ? ` (polling ${String(options.pollInterval)}ms)` : '')
        + `, plus tsc -b ${CLIENT_TYPE_PROGRAM} and the ${CONSOLE_PACKAGE} dist build`
        + (options.serve ? ', serving through aek web' : '')
        + ':\n  '
        + [...pluginDirs, ...libraryDirs].join('\n  '),
      )
    } else if (!shutdownRequested()) {
      // The watch child died before reporting ready, or the wait timed out:
      // stop the loop the way a stale stage would.
      console.error('dev-web: the tsdown watch child did not report ready within the deadline; stopping the loop')
      requestShutdown(1, 'SIGTERM')
    }
  }

  const exitCode = await shutdown.promise
  stopStampPoller?.()
  await supervisor.stop({ signal: requested.signal, graceMs: STOP_GRACE_MS })
  rmSync(readyFile, { force: true })
  process.exit(exitCode)
}
