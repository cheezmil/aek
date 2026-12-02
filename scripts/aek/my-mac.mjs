#!/usr/bin/env node
/**
 * my-mac.mjs — install / inspect the @cheezmil/my-mac personal plugin into a
 * slot profile.
 *
 * Usage:
 *   node scripts/aek/my-mac.mjs                    # read-only: show what would change
 *   node scripts/aek/my-mac.mjs --install --yes     # link + insert + pnpm install + plugin-roots.json
 *   node scripts/aek/my-mac.mjs --restart-host --yes # restart the web half of the slot host
 *   node scripts/aek/my-mac.mjs --slot next --install --yes
 *
 * Default slot = current. The script is idempotent: re-running --install
 * after a successful run is a no-op (it checks current state first).
 *
 * State changes are gated behind --yes (repo convention: no-arg = read-only).
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync, symlinkSync, rmSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execSync } from 'node:child_process'
import { slotHome } from '../../packages/aek/base/coraek/slots.mjs'

// ── constants ────────────────────────────────────────────────────────────────

const PLUGIN_NAME = 'my-mac'
const PKG_NAME = '@cheezmil/my-mac'
const PLUGIN_DIR_NAME = 'my-mac'
const API_PREFIX = '/api/aek/my-mac'
const UI_PREFIX = '/ui/my-mac/'
const CORDIS_ENTRY_ID = 'my-mac'

// ── arg parsing ──────────────────────────────────────────────────────────────

const argv = process.argv.slice(2)
const flag = (name) => argv.includes(name)
const yes = flag('--yes')
const install = flag('--install')
const restartHost = flag('--restart-host')
const slotArgIdx = argv.indexOf('--slot')
const slot = slotArgIdx !== -1 ? argv[slotArgIdx + 1] ?? 'current' : 'current'

if (!['current', 'next'].includes(slot)) {
  console.error(`unknown slot '${slot}' (use 'current' or 'next')`)
  process.exit(1)
}

// ── paths (all derived, no hardcoded absolutes in the logic) ───────────────

const aekSlotKey = slot === 'current' ? 'aek' : 'next' // SLOTS is keyed 'aek' (current) / 'next'
const aekHome = slotHome(aekSlotKey) // manifest-aware: <container>/aek.yaml slots[<key>] (verify-aek-home rule)
const profileDir = join(aekHome, 'profiles', 'web')
const profilePkg = join(profileDir, 'package.json')
const profilePatch = join(profileDir, 'cordis.patch.yml')
const pluginRootsFile = join(aekHome, 'plugin-roots.json')
// The private-plugins root lives alongside the aek repo tree; resolve it
// relative to this script's location (scripts/aek/ → repo root → parent).
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const privatePluginsRoot = resolve(dirname(repoRoot), 'aek-private-plugins')
const myMacDir = join(privatePluginsRoot, PLUGIN_DIR_NAME)

// Which source tree does this slot link to?
// Read the first link: dep to determine the tree.
function linkedSourceTree() {
  if (!existsSync(profilePkg)) return null
  const pkg = JSON.parse(readFileSync(profilePkg, 'utf8'))
  const deps = pkg.dependencies ?? {}
  const firstLink = Object.values(deps).find(d => typeof d === 'string' && d.startsWith('link:'))
  if (!firstLink) return null
  // link:../../../../MyDurio/aek-next/packages/aek/base/coraek-profile
  // → resolve relative to profileDir
  const linked = resolve(profileDir, firstLink.slice(5))
  // Walk up to find the tree root (the dir that has packages/aek)
  let dir = linked
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, 'packages', 'aek'))) return dir
    dir = dirname(dir)
  }
  return null
}

// ── helpers ──────────────────────────────────────────────────────────────────

function readJson(path, fallback = null) {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return fallback }
}

function log(msg) { console.log(`  ${msg}`) }
function header(msg) { console.log(`\n── ${msg} ──`) }

function printPlan() {
  header(`PLAN (slot=${slot}) — read-only`)
  const tree = linkedSourceTree()
  log(`profile:  ${profileDir}`)
  log(`source tree: ${tree ?? '(unknown — no link: deps found)'}`)
  log(`private-plugins root: ${privatePluginsRoot}`)
  log(`my-mac dir: ${myMacDir} ${existsSync(myMacDir) ? '' : '(MISSING)'}`)

  // What would change?
  const pkg = readJson(profilePkg)
  const deps = pkg?.dependencies ?? {}
  const hasLink = PKG_NAME in deps
  const patchExists = existsSync(profilePatch)
  const hasInsert = patchExists && readFileSync(profilePatch, 'utf8').includes(CORDIS_ENTRY_ID)
  const hasRoots = existsSync(pluginRootsFile)

  log('')
  log(`step 1: profile dep  ${hasLink ? '✓ already present' : 'ADD  ' + PKG_NAME + ': link:' + relativeFrom(profileDir, myMacDir)}`)
  log(`step 2: cordis insert ${hasInsert ? '✓ already present' : 'ADD  - id: ' + CORDIS_ENTRY_ID + ' / name: ' + JSON.stringify(PKG_NAME)}`)
  log(`step 3: pnpm install ${!hasLink || !hasInsert ? 'RUN' : 'SKIP (no changes)'} (in ${profileDir})`)
  log(`step 4: plugin-roots.json ${hasRoots ? '✓ exists (will verify)' : 'WRITE {roots:[...]} (panel discovery via extraPluginRoots)'}`)
  log(`step 5: restart host backend (web half, slot=${slot})`)
  log('')
  log('NOTE: panel auto-discovery in the console requires the source tree to have')
  log('extraPluginRoots in aek-websearch. If the linked tree lacks it, the panel')
  log('will NOT appear in the plugins roster (REST + UI still work via direct URL).')
  log('The source tree (aek-next or aek) must be rebuilt after syncing plugin-roots.')
}

function doInstall() {
  if (!yes) {
    console.error('--install requires --yes. Re-run with: node scripts/aek/my-mac.mjs --install --yes')
    printPlan()
    return
  }
  if (!existsSync(myMacDir)) {
    console.error(`my-mac plugin dir not found: ${myMacDir}`)
    console.error('Build it first (see aek-private-plugins/my-mac/)')
    process.exit(1)
  }

  header(`INSTALL (slot=${slot})`)

  // ── step 1: profile package.json link dep ─────────────────────────────
  const pkg = readJson(profilePkg)
  if (!pkg || !pkg.dependencies) {
    console.error(`profile package.json not found or malformed: ${profilePkg}`)
    process.exit(1)
  }
  const linkTarget = relativeLinkPath(profileDir, myMacDir)
  const needsDep = pkg.dependencies[PKG_NAME] !== linkTarget
  if (needsDep) {
    pkg.dependencies[PKG_NAME] = linkTarget
    writeFileSync(profilePkg, JSON.stringify(pkg, null, 2) + '\n')
    log(`✓ profile dep set: ${PKG_NAME} → ${linkTarget}`)
  } else {
    log(`✓ profile dep already correct`)
  }

  // ── step 2: cordis.patch.yml insert row ───────────────────────────────
  let patchText = existsSync(profilePatch) ? readFileSync(profilePatch, 'utf8') : ''
  if (!patchText.includes(CORDIS_ENTRY_ID)) {
    const insertBlock = `# my-mac (personal A2 plugin): local backup status + control
# (Time Machine + kopia). REST ${API_PREFIX}, UI ${UI_PREFIX}.
- insert:
    - id: ${CORDIS_ENTRY_ID}
      name: ${JSON.stringify(PKG_NAME)}
`
    if (patchText.trim()) {
      patchText = patchText.trimEnd() + '\n' + insertBlock
    } else {
      patchText = insertBlock
    }
    writeFileSync(profilePatch, patchText)
    log(`✓ cordis insert row added to ${profilePatch}`)
  } else {
    log(`✓ cordis insert row already present`)
  }

  // ── step 3: pnpm install ───────────────────────────────────────────────
  if (needsDep || !existsSync(join(profileDir, 'node_modules', '@cheezmil', PLUGIN_DIR_NAME))) {
    log(`running pnpm install in ${profileDir} …`)
    try {
      execSync('pnpm install --no-frozen-lockfile', { cwd: profileDir, stdio: 'pipe', timeout: 120_000 })
      log(`✓ pnpm install OK`)
    } catch (e) {
      console.error(`pnpm install failed: ${e.message}`)
      process.exit(1)
    }
  } else {
    log(`✓ node_modules/@cheezmil/my-mac already linked, skipping pnpm install`)
  }

  // ── step 4: plugin-roots.json (for panel discovery) ───────────────────
  const rootsDoc = readJson(pluginRootsFile)
  const rootsArr = Array.isArray(rootsDoc?.roots) ? rootsDoc.roots : []
  if (!rootsArr.includes(privatePluginsRoot)) {
    rootsArr.push(privatePluginsRoot)
    writeFileSync(pluginRootsFile, JSON.stringify({ roots: rootsArr }, null, 2) + '\n')
    log(`✓ plugin-roots.json written: ${pluginRootsFile}`)
    log(`  roots: ${JSON.stringify(rootsArr)}`)
  } else {
    log(`✓ plugin-roots.json already has ${privatePluginsRoot}`)
  }

  // ── step 5: verify source tree has extraPluginRoots ───────────────────
  const tree = linkedSourceTree()
  if (tree) {
    const consoleSrc = join(tree, 'packages', 'aek', 'coraek-plugins', 'aek-websearch', 'src', 'console.ts')
    const hasExtra = existsSync(consoleSrc) && readFileSync(consoleSrc, 'utf8').includes('extraPluginRoots')
    const coraekRoots = join(tree, 'packages', 'aek', 'base', 'coraek', 'plugin-roots.mjs')
    const hasRoots = existsSync(coraekRoots)
    if (hasExtra && hasRoots) {
      log(`✓ source tree ${tree} has extraPluginRoots — panel will appear in console roster`)
    } else {
      log(`⚠ source tree ${tree} LACKS extraPluginRoots (${hasRoots ? 'missing coraek/plugin-roots.mjs' : 'missing aek-websearch/src/console.ts patch'} + plugin-roots.mjs)`)
      log(`  Panel will NOT auto-appear in the console plugins section.`)
      log(`  REST ${API_PREFIX} and UI ${UI_PREFIX} still work (direct URL).`)
      log(`  To fix: sync plugin-roots + console.ts extraPluginRoots into ${tree} and rebuild aek-websearch.`)
      log(`  (Run from the dev tree: cd <dev-tree> && pnpm run build --filter @cheezmil/aek-websearch)`)
    }
  }

  console.log(`\n✓ my-mac installed into slot '${slot}'. Restart the host to load the plugin.`)
  console.log(`  REST:  ${API_PREFIX}  (GET status/tm/kopia, POST control)`)
  console.log(`  UI:    ${UI_PREFIX}  (single-page panel)`)
  console.log(`  To restart: node scripts/aek/my-mac.mjs --slot ${slot} --restart-host --yes`)
}

async function doRestart() {
  if (!yes) {
    console.error('--restart-host requires --yes.')
    return
  }
  header(`RESTART HOST (slot=${slot}, web half)`)
  // Use the coraek instance-ops API. The host is at 127.0.0.1:1685 (current)
  // or 127.0.0.1:1687 (next). The API's slot field uses 'aek' (production)
  // / 'next' (dev), not the CLI's 'current' / 'next'.
  const port = slot === 'current' ? 1685 : 1687
  const url = `http://127.0.0.1:${port}/api/aek/instances`
  const apiSlot = slot === 'current' ? 'aek' : 'next'
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slot: apiSlot, half: 'web', action: 'restart' }),
    })
    if (!res.ok) {
      console.error(`restart request failed: ${res.status} ${await res.text()}`)
      process.exit(1)
    }
    const body = await res.json()
    log(`✓ restart requested: ${JSON.stringify(body)}`)
    log(`  Waiting for the web half to come back up (polling ${API_PREFIX}) …`)
    // Poll until the API responds (up to 30s).
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 1000))
      try {
        const check = await fetch(`http://127.0.0.1:${port}${API_PREFIX}/tm`)
        if (check.ok) {
          log(`✓ ${API_PREFIX}/tm responding — host is back up (took ${i + 1}s)`)
          return
        }
      } catch { /* not up yet */ }
    }
    console.error(`host did not come back within 30s. Check the slot log.`)
    process.exit(1)
  } catch (e) {
    const launchSlot = slot === 'current' ? 'aek' : 'next' // launch.mjs SLOTS keys
    console.error(`could not reach the host at ${url}: ${e.message}`)
    console.error('Is the slot running? Start it with: node scripts/aek/launch.mjs --slot ' + launchSlot + ' web --no-open')
    process.exit(1)
  }
}

/** Compute the relative link: path from profileDir to myMacDir. */
function relativeLinkPath(from, to) {
  // pnpm link: expects a path relative to the profile dir.
  // e.g. profileDir = ~/.aek/current/profiles/web
  // myMacDir   = ~/MyDurio/aek-private-plugins/my-mac
  // relative = ../../../../MyDurio/aek-private-plugins/my-mac
  const rel = resolve(join(dirname(from), '../../..'), to)
  // pnpm link: uses the path as-is (relative to the package dir = profileDir).
  // Actually pnpm link:<path> resolves <path> relative to the CWD (profileDir).
  // But the existing deps use paths like link:../../../../MyDurio/aek-next/...
  // which are relative to profileDir. Let's match that convention.
  const fromDir = dirname(profilePkg) // = profileDir
  const relPath = relativeFrom(fromDir, myMacDir)
  return 'link:' + relPath
}

function relativeFrom(from, to) {
  // Both absolute. Compute relative.
  const fromParts = from.split('/')
  const toParts = to.split('/')
  let i = 0
  while (i < fromParts.length && i < toParts.length && fromParts[i] === toParts[i]) i++
  const ups = fromParts.length - i
  const rest = toParts.slice(i)
  return [...Array(ups).fill('..'), ...rest].join('/')
}

// ── main ────────────────────────────────────────────────────────────────────

async function main() {
  if (install) {
    doInstall()
  } else if (restartHost) {
    await doRestart()
  } else {
    printPlan()
  }
}

main()
