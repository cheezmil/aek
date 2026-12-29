#!/usr/bin/env node
/**
 * Re-anchor one slot's profile package links at a package tree.
 *
 * A slot's profiles (`<slot home>/profiles/<name>/`) are tiny pnpm
 * workspaces. Their `package.json` `link:` specs and their
 * `node_modules/<scope>/*` symlinks point at ONE specific package tree:
 * the next slot tracks the work 树 (dev); the aek (current) slot must track
 * the RELEASE 树 (`~/.aek/src/current`) — production must not depend on a
 * dev checkout that gets deleted under it.
 *
 * 犯过错 #39 (2026-12-30): after the aek-next work 树 was deleted, the
 * current slot's profile links still pointed at it and its node_modules had
 * no `@deepseek-ai` resolution entry at all, so the candidate web host
 * could not import `@deepseek-ai/dsh-web-app` from the profile dir and the
 * release smoke gate went blind for 90s before failing. `release.mjs` now
 * runs this step (slot `aek`, self-located release 树) right before the
 * smoke; rollback reuses the same bootstrap, so a rollback re-anchors too.
 *
 * What it re-anchors, per profile:
 *   - `node_modules/@deepseek-ai` — a single scope link into the tree's pnpm
 *     hidden-hoist store (`node_modules/.pnpm/node_modules/@deepseek-ai`),
 *     the same layout the next slot carries into the work 树.
 *   - `node_modules/<scope>/<pkg>` symlinks that name a tree package:
 *     re-pointed at that package inside THIS tree. Links that resolve to
 *     somewhere outside every tree (e.g. the exclusive A2 plugin dirs) are
 *     left alone — those packages never ship in a tree.
 *   - `package.json` `link:`/`file:` specs that disagree with the
 *     re-pointed links: rewritten to the new relative spec. The manifest is
 *     backed up to `package.json.bak.<stamp>-pre-relink` before the first
 *     edit (AGENTS.md §6 user-config backup convention).
 *
 * SAFETY: read-only by default (prints the plan); `--yes` applies.
 *
 * Usage:
 *   node scripts/aek/reanchor-slot-profile.mjs --slot aek [ --tree <dir> ] [ --yes ]
 */
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SLOTS, slotHome } from '../../packages/aek/base/coraek/slots.mjs'

const argv = process.argv.slice(2)
const flag = (name) => argv.includes(`--${name}`)
const value = (name) => {
  const i = argv.indexOf(`--${name}`)
  return i === -1 ? null : (argv[i + 1] ?? null)
}

const APPLY = flag('yes')
const SLOT = value('slot')
if (!SLOT || !(SLOT in SLOTS)) {
  console.error(`usage: reanchor-slot-profile.mjs --slot ${Object.keys(SLOTS).join('|')} [ --tree <dir> ] [ --yes ]`)
  process.exit(2)
}
const HERE = dirname(fileURLToPath(import.meta.url))

/** @param {string} start @returns {string} */
function findProjectRoot(start) {
  let dir = start
  for (let i = 0; i < 10; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return start
}

const TREE = resolve(value('tree') ?? findProjectRoot(HERE))

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage'])
/** @param {string} p @returns {boolean} */
function isDir(p) {
  try { return statSync(p).isDirectory() } catch { return false }
}
/** @param {string} p @returns {boolean} */
function isLink(p) {
  try { return lstatSync(p).isSymbolicLink() } catch { return false }
}
/** @param {string} p @returns {string | null} */
function resolvedTarget(linkPath) {
  try { return realpathSync(linkPath) } catch { return null }
}

/**
 * Walk the tree's packages/ and apps/ trees; return `package name -> dir`.
 * @returns {Map<string, string>}
 */
function packageIndex() {
  /** @type {Map<string, string>} */
  const index = new Map()
  /** @param {string} dir */
  const walk = (dir) => {
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    if (entries.some((e) => e.isFile() && e.name === 'package.json')) {
      try {
        const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
        if (typeof pkg.name === 'string') index.set(pkg.name, dir)
      } catch { /* unreadable manifest: not a package we can point at */ }
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue
      walk(join(dir, entry.name))
    }
  }
  for (const sub of ['packages', 'apps']) walk(join(TREE, sub))
  return index
}
const PACKAGES = packageIndex()

/** @param {string} dir @returns {string} */
function stamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}`
}

/** @type {string[]} */
const changes = []
/** @type {string[]} */
const problems = []

/**
 * Re-anchor one profile directory at the tree.
 * @param {string} profileDir - absolute profile path.
 * @param {string} label - slot/profile label for messages.
 */
function reanchorProfile(profileDir, label) {
  const nmDir = join(profileDir, 'node_modules')
  const manifestPath = join(profileDir, 'package.json')

  // ── node_modules/<scope>/<pkg> links ────────────────────────────────────
  if (isDir(nmDir)) {
    for (const scope of readdirSync(nmDir, { withFileTypes: true })) {
      if (!scope.name.startsWith('@') || !scope.isDirectory()) continue
      for (const entry of readdirSync(join(nmDir, scope.name), { withFileTypes: true })) {
        const linkPath = join(nmDir, scope.name, entry.name)
        if (!isLink(linkPath)) continue
        const name = `${scope.name}/${entry.name}`
        const target = PACKAGES.get(name)
        if (target === undefined) {
          // Not a tree package: keep it if it still resolves (exclusive A2
          // dirs, registry leftovers, …); flag it only when it is broken.
          if (resolvedTarget(linkPath) === null) problems.push(`${label}: broken link ${name} -> ${readlinkSync(linkPath)} (package not in ${relative(profileDir, TREE)})`)
          continue
        }
        const cur = resolvedTarget(linkPath)
        if (cur === target) continue
        const wanted = relative(dirname(linkPath), target).split(sep).join('/')
        changes.push(`${label}: symlink ${relative(profileDir, linkPath)}  ->  ${wanted}`)
        if (APPLY) {
          unlinkSync(linkPath)
          symlinkSync(wanted, linkPath)
        }
      }
    }

    // ── the @deepseek-ai scope link into the tree's pnpm hidden-hoist store
    const storeDir = join(TREE, 'node_modules', '.pnpm', 'node_modules', '@deepseek-ai')
    if (!isDir(storeDir)) {
      problems.push(`${label}: ${relative(profileDir, storeDir)} missing — run pnpm install in ${TREE} first`)
    } else {
      const scopeLink = join(nmDir, '@deepseek-ai')
      if (isDir(scopeLink) && !isLink(scopeLink)) {
        problems.push(`${label}: node_modules/@deepseek-ai is a real directory — refusing to touch it; delete it and re-run`)
      } else {
        const cur = isLink(scopeLink) ? resolvedTarget(scopeLink) : null
        if (cur === storeDir) {
          // no-op
        } else {
          changes.push(`${label}: symlink ${relative(profileDir, scopeLink)}  ->  ${storeDir} (absolute, pnpm hidden-hoist store)`)
          if (APPLY) {
            if (isLink(scopeLink)) unlinkSync(scopeLink)
            symlinkSync(storeDir, scopeLink)
          }
        }
      }
    }
  }

  // ── package.json link: specs that now disagree ─────────────────────────
  if (!existsSync(manifestPath)) return
  let manifest
  let original
  try {
    original = readFileSync(manifestPath, 'utf8')
    manifest = JSON.parse(original)
  } catch (error) {
    problems.push(`${label}: unreadable package.json (${/** @type {Error} */ (error).message})`)
    return
  }
  const deps = manifest.dependencies ?? {}
  /** @type {string[]} */
  const rewritten = []
  for (const [name, spec] of Object.entries(deps)) {
    if (typeof spec !== 'string' || !/^(?:link|file):/u.test(spec)) continue
    const target = PACKAGES.get(name)
    if (target === undefined) continue // exclusive / external: leave the spec alone
    const wanted = relative(profileDir, target).split(sep).join('/')
    if (spec === `link:${wanted}`) continue
    rewritten.push(`${name}: ${spec} -> link:${wanted}`)
    if (APPLY) deps[name] = `link:${wanted}`
  }
  if (rewritten.length > 0) {
    changes.push(`${label}: package.json ${rewritten.map((r) => r.replace(/:/u, ' :')).join(', ')}`)
    if (APPLY) {
      writeFileSync(`${manifestPath}.bak.${stamp()}-pre-relink`, original)
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    }
  }
}

for (const profile of readdirSync(join(slotHome(SLOT), 'profiles'), { withFileTypes: true })) {
  if (!profile.isDirectory() || profile.name.startsWith('.')) continue
  reanchorProfile(join(slotHome(SLOT), 'profiles', profile.name), `${SLOT}/${profile.name}`)
}

for (const line of changes) console.log(`${APPLY ? 'FIXED ' : 'WOULD '} ${line}`)
for (const line of problems) console.error(`PROBLEM  ${line}`)
console.log('')
if (changes.length === 0 && problems.length === 0) {
  console.log(`slot ${SLOT}: all profile links already resolve at ${TREE}; nothing to do.`)
} else if (APPLY) {
  console.log(`repaired ${String(changes.length)} link(s), ${String(problems.length)} problem(s).`)
  if (problems.length > 0) process.exitCode = 1
} else {
  console.log(`dry run: ${String(changes.length)} link(s) to repair, ${String(problems.length)} problem(s). Re-run with --yes to apply.`)
  if (problems.length > 0) process.exitCode = 1
}
