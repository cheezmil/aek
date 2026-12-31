#!/usr/bin/env node
/**
 * Prune zero-tracked package residue (husk) directories in a package tree.
 *
 * 犯过错 #62 (2026-12-31): after the del-75 剔包 release, the RELEASE 树 kept
 * 55 husk directories — `packages/<top>/<name>` trees whose tracked files
 * (`src/`, `package.json`, …) git deleted at checkout, while the gitignored
 * leftovers (`lib/` build output, `node_modules/`, `*.tsbuildinfo`) survived,
 * 14 MB of dead bytes that made the physical tree mislead post-release
 * triage ("75 dirs all present" → false alarm). The census went further: the
 * tree carried ~196 such husk dirs (~54 MB) accumulated across ALL slim 轮
 * (r1/r2/r3 leftovers too), all gitignored → invisible to `git status`.
 * `git checkout <tag>` only ever manages TRACKED content; untracked/ignored
 * residue is its blind spot.
 *
 * This script closes the blind spot: it scans a package tree for on-disk
 * package directories matching the HUSK SIGNATURE and removes them.
 * Husk signature (BOTH required; anything else is kept and reported):
 *   1. zero `git ls-files` entries for the dir (no tracked content);
 *   2. every on-disk file is a known build artifact — under `lib/`,
 *      `node_modules/`, `dist/`, `.dsh-build/`, or a `*.tsbuildinfo`
 *      (top-level relative to the package dir), so an operator's untracked
 *      work (a stray .ts edit, a scratch json) can never be auto-removed.
 *
 * `release.mjs` runs it in the bootstrap (post re-anchor), so every
 * release/rollback re-prunes: a tree checked out at an OLDER tag that
 * re-adds a package's tracked files is a prune no-op (tracked > 0), and a
 * rollback to a leaner tag prunes the newly-deleted ones.
 *
 * Scope: leaf package dirs only — `packages/<top>/<name>` and
 * `apps/<name>`. Intermediate `<top>` folders and gitignored build roots
 * inside still-tracked packages are never touched.
 *
 * SAFETY: read-only by default (prints the plan, exit 1 when residue
 * found); `--yes` writes a manifest to /tmp/aek-prune-residue.<stamp>.txt
 * then rm -rf's each husk dir and verifies.
 *
 * Usage:
 *   node scripts/aek/prune-pkg-residue.mjs [ --tree <dir> ] [ --yes ]
 * Default tree: ~/.aek/src/current (the RELEASE 树; the work 树 is explicit
 * via --tree and normally carries no husk because del 轮 rm -rf's there).
 */
import {
  existsSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { aekHomePath } from '../../packages/aek/base/coraek/home.mjs'

const arg = (name) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const YES = process.argv.includes('--yes')
// Default tree: the RELEASE 树 (`aekHomePath('src','current')` = `~/.aek/src/current`
// manifest-aware). The work 树 is explicit via --tree and normally carries no
// husk because del 轮 rm -rf's there.
const TREE = arg('--tree') ?? aekHomePath('src', 'current')

function gitLsFilesCount(rel) {
  const r = spawnSync('git', ['-C', TREE, 'ls-files', '--', rel], {
    encoding: 'utf8',
  })
  if (r.status !== 0) return -1 // tree not a git repo / git unavailable
  return r.stdout.split('\n').filter((l) => l.length > 0).length
}

// Known build-artifact prefixes, relative to the package dir root.
const ARTIFACT_TOP_RE = /^(lib|node_modules|dist|\.dsh-build)\//
function fileStats(root, rel) {
  let files = 0
  let bytes = 0
  let nonArtifact = 0
  const rootAbs = join(root, rel)
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(p)
      } else if (entry.isFile()) {
        files++
        const relPath = p.slice(rootAbs.length + 1)
        if (!ARTIFACT_TOP_RE.test(relPath) && !relPath.endsWith('.tsbuildinfo'))
          nonArtifact++
        try {
          bytes += statSync(p).size
        } catch {
          /* gone mid-scan */
        }
      }
    }
  }
  try {
    walk(rootAbs)
  } catch {
    /* dir gone */
  }
  return { files, bytes, nonArtifact }
}

// Collect leaf package dirs that exist on disk.
const rels = []
const pkgsDir = join(TREE, 'packages')
const appsDir = join(TREE, 'apps')
if (existsSync(pkgsDir)) {
  for (const top of readdirSync(pkgsDir, { withFileTypes: true })) {
    if (!top.isDirectory()) continue
    for (const name of readdirSync(join(pkgsDir, top.name), {
      withFileTypes: true,
    })) {
      if (name.isDirectory() && name.name !== 'node_modules')
        rels.push(`packages/${top.name}/${name.name}`)
    }
  }
}
if (existsSync(appsDir)) {
  for (const name of readdirSync(appsDir, { withFileTypes: true }))
    if (name.isDirectory() && name.name !== 'node_modules')
      rels.push(`apps/${name.name}`)
}

const husk = []
const kept = []
for (const rel of rels) {
  const tracked = gitLsFilesCount(rel)
  if (tracked > 0) continue // live (tracked) package — never a husk
  const { files, nonArtifact } = fileStats(TREE, rel)
  if (files === 0) continue // empty folder: git ignores it, rm is a no-op
  if (nonArtifact > 0) {
    kept.push({ rel, files, nonArtifact })
    continue
  }
  husk.push({ rel, files })
}

for (const k of kept)
  console.log(
    `[prune-pkg-residue] KEPT ${k.rel} (zero-tracked but ${k.nonArtifact} non-artifact file(s) — not a husk)`,
  )
if (husk.length === 0 && kept.length === 0) {
  console.log(
    `[prune-pkg-residue] ${TREE}: clean (no zero-tracked residue among ${rels.length} package dirs)`,
  )
  process.exit(0)
}
if (husk.length === 0) {
  console.log(
    `[prune-pkg-residue] ${TREE}: nothing to prune (${rels.length} package dirs; ${kept.length} kept)`,
  )
  process.exit(0)
}

const totalKB = Math.round(
  husk.reduce((s, h) => s + fileStats(TREE, h.rel).bytes / 1024, 0),
)
console.log(
  `[prune-pkg-residue] ${TREE}: ${husk.length} zero-tracked husk dir(s), ~${totalKB} KB:`
)
for (const h of husk) console.log(`  ${h.rel}  (${h.files} files)`)

if (!YES) {
  console.log(
    `[prune-pkg-residue] plan only — re-run with --yes to remove (manifest to /tmp)`,
  )
  process.exit(1)
}

const stamp = new Date().toISOString().replace(/[:T]/g, '').slice(0, 15)
const manifest = join('/tmp', `aek-prune-residue.${stamp}.txt`)
writeFileSync(
  manifest,
  husk.map((h) => `${h.rel}  files=${h.files}`).join('\n') + '\n',
)
for (const h of husk) rmSync(join(TREE, h.rel), { recursive: true, force: true })
const left = husk.filter((h) => existsSync(join(TREE, h.rel)))
console.log(
  `[prune-pkg-residue] removed ${husk.length - left.length}/${husk.length}; manifest ${manifest}`,
)
if (left.length > 0) {
  for (const l of left) console.log(`  FAILED: ${l.rel}`)
  process.exit(1)
}
