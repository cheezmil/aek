#!/usr/bin/env node
/**
 * launch-shell.mjs — the SINGLE script entry point for starting the AEK desktop
 * shell from an agent/DSH session (BQ16-4, user m02049 "AEK 没运行起来").
 *
 * Root cause this script exists for: the shell is a pure thin client — it
 * ATTACHES to the slot's web port (1685 / 1687) and never binds one itself.
 * The DSH harness exports ELECTRON_RUN_AS_NODE=1 + NODE_OPTIONS into the
 * launchd session; a shell launched through LaunchServices (`open
 * ~/Applications/AEK.app`) inherits both, so the Electron binary boots
 * headless as a plain node CLI and silently exits (rc 0) — the "prod shell
 * dies in 1s" symptom. A user's own clean terminal has no such pollution, so
 * `open` works fine there; this script fixes the polluted-env path.
 *
 * What it does, in order:
 *   1. Single-instance rule: run `shell-instances.mjs --stop --slot <slot>`
 *      — ps-based sweep of every shell main for this slot + pid-lock clear.
 *      A launch never leaves a duplicate behind (user principle: 启动新实例
 *      必须终结旧实例).
 *   2. Web server: reuse whatever already listens on the slot's port, or
 *      spawn one detached (logs to the slot's web-arbiter.log).
 *   3. Spawn the installed bundle's main executable DIRECTLY with a
 *      sanitized electronEnv() (ELECTRON_RUN_AS_NODE + NODE_OPTIONS stripped),
 *      detached by default so the calling session can move on.
 *
 * Usage:
 *   node scripts/aek/launch-shell.mjs [aek|next] [--foreground] [--no-web]
 *
 *   aek         prod AEK, ~/Applications/AEK.app, web 1685 (default)
 *   next        AEK Next, ~/Applications/AEK Next.app, web 1687
 *   --foreground attach stdio to this session (default: detached + unref)
 *   --no-web    skip web-server management (it is already managed elsewhere)
 *
 * Acceptance (printed by the script in detached mode):
 *   pgrep -fl "MacOS/AEK" lists 5 processes and http://aek.localhost:1685 = 200
 *   (kill -0 on the main pid is NOT a reliable liveness probe — electron
 *   relaunch swaps pids; the process-table scan is the one).
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  prodAppDirForSlot,
  electronBin,
  bundleExecutable,
  electronEnv,
  spawnWebServerForSlot,
  waitForWebReady,
  listenPids,
  slotHome,
  SLOTS,
  slotConfig,
} from './shared-logic.mjs'

const argv = process.argv.slice(2)
const flags = new Set(argv.filter((a) => a.startsWith('--')))
const slot = argv.find((a) => !a.startsWith('--')) ?? 'aek'
const FOREGROUND = flags.has('--foreground')
const NO_WEB = flags.has('--no-web')

let cfg
try {
  cfg = slotConfig(slot)
} catch {
  cfg = undefined
}
if (!cfg) {
  console.error(`[launch] unknown slot: ${slot} (expected one of ${Object.keys(SLOTS).join(', ')})`)
  process.exit(2)
}

console.log(
  `[launch] AEK Desktop  slot=${slot}  app=${prodAppDirForSlot(slot)}  ` +
  `mode=${FOREGROUND ? 'foreground' : 'detached'}${NO_WEB ? '  (no web mgmt)' : ''}`
)

// 1. Single-instance rule — terminate this slot's previous shell mains FIRST.
{
  const here = dirname(fileURLToPath(import.meta.url))
  const r = spawnSync(process.execPath, [join(here, 'shell-instances.mjs'), '--stop', '--slot', slot], {
    encoding: 'utf8',
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  if (r.status !== 0) {
    console.error(`[launch] previous shell instance(s) for slot ${slot} could not be terminated — aborting (single-instance rule)`)
    process.exit(3)
  }
}

// 2. Web server — reuse the existing listener, else spawn one detached.
if (!NO_WEB) {
  if (listenPids(cfg.webPort).length > 0) {
    console.log(`[launch] web already listening on :${cfg.webPort} — reusing it`)
  } else {
    console.log(`[launch] web :${cfg.webPort} is down — spawning a detached web server`)
    spawnWebServerForSlot(slot, { detached: true })
  }
  const ready = await waitForWebReady(20000, cfg.webPort)
  if (ready) console.log(`[launch] web ready at ${cfg.webHost}:${cfg.webPort}`)
  else console.warn(`[launch] web :${cfg.webPort} not ready in 20s — launching the shell anyway (it retries attach)`)
}

// 3. Direct spawn of the installed bundle, sanitized env.
const appPath = prodAppDirForSlot(slot)
if (!existsSync(appPath)) {
  console.error(`[launch] ${appPath} is not installed — run a release first (node scripts/aek/release.mjs)`)
  process.exit(4)
}
const exe = bundleExecutable(appPath) ?? cfg.productName
const bin = electronBin(appPath, exe)
const env = electronEnv({
  DSH_HOME: slotHome(slot),
  AEK_HOME: slotHome(slot),
  AEK_SLOT: slot,
  AEK_WEB_PORT: String(cfg.webPort),
  AEK_CDP_PORT: String(cfg.cdpPort),
})
console.log(`[launch] spawning ${bin} (direct exec; ELECTRON_RUN_AS_NODE / NODE_OPTIONS stripped)`)

const child = spawn(bin, [], {
  env,
  detached: !FOREGROUND,
  stdio: FOREGROUND ? 'inherit' : 'ignore',
})
if (!FOREGROUND) child.unref?.()

if (FOREGROUND) {
  child.on('close', (code) => process.exit(code ?? 0))
}

// Acceptance poll (detached mode only): the process-table scan is the reliable
// liveness probe — kill -0 is not (electron relaunch swaps the main pid).
if (!FOREGROUND) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const pattern = `MacOS/${exe}`
  let ok = false
  for (let i = 0; i < 15; i++) {
    await sleep(2000)
    const g = spawnSync('pgrep', ['-fl', pattern], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const out = typeof g.stdout === 'string' ? g.stdout.trim() : ''
    const lines = out.split('\n').filter(Boolean)
    let res
    try {
      res = await fetch(`http://127.0.0.1:${cfg.webPort}`)
    } catch {
      res = null
    }
    if (lines.length >= 5 && res?.ok === true) {
      ok = true
      console.log(`[launch] acceptance OK — ${lines.length} processes (${exe}), web :${cfg.webPort} = ${res.status}`)
      console.log(out)
      break
    }
  }
  if (!ok) {
    console.error(`[launch] WARNING: could not confirm 5 processes + web 200 within 30s — open ${cfg.webHost}:${cfg.webPort} to inspect`)
    process.exitCode = 5
  } else {
    console.log(`[launch] done — console at ${cfg.webHost}:${cfg.webPort} (main pid ${child.pid}, detached)`)
  }
}
