#!/usr/bin/env node
// trash.mjs — move paths to the macOS Trash via Finder (undoable), never rm -rf.
//
// Usage (AGENTS.md §6: no-arg form is read-only, zero side effects):
//   node scripts/aek/trash.mjs <path>...          # dry-run: print the plan
//   node scripts/aek/trash.mjs <path>... --yes    # move via Finder (osascript)
//
// Guards:
//   * a path with any git-tracked file underneath is REFUSED (git rm first) —
//     trashing is only for untracked husk (build residue, dead package dirs).
//   * macOS only (Finder delete-with-undo); refuses on other platforms.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

const argv = process.argv.slice(2)
const yes = argv.includes('--yes')
const targets = argv.filter((a) => a !== '--yes').map((a) => path.resolve(a))

if (targets.length === 0) {
  console.log('trash.mjs — move paths to the macOS Trash (Finder delete, undoable).')
  console.log('  dry-run: node scripts/aek/trash.mjs <path>...')
  console.log('  apply:   node scripts/aek/trash.mjs <path>... --yes')
  process.exit(0)
}

if (process.platform !== 'darwin') {
  console.error(`trash.mjs: macOS only (Finder delete); this platform is ${process.platform}`)
  process.exit(2)
}

let blocked = false
for (const t of targets) {
  if (!existsSync(t)) {
    console.log(`skip (not found): ${t}`)
    continue
  }
  let tracked = ''
  try {
    tracked = execFileSync('git', ['ls-files', '--', t], { encoding: 'utf8' }).trim()
  } catch {
    // not a git checkout — operator's machine, allow the move
  }
  const n = tracked ? tracked.split('\n').length : 0
  if (n > 0) {
    console.error(`REFUSED ${t}: ${n} git-tracked file(s) underneath — git rm those first; trash.mjs is for untracked husk only.`)
    blocked = true
    continue
  }
  if (!yes) {
    console.log(`plan: trash ${t} (0 tracked files underneath)`)
    continue
  }
  // JSON.stringify emits a valid AppleScript string literal ("..." with \ escapes).
  const script = `tell application "Finder" to delete POSIX file ${JSON.stringify(t)}`
  const out = execFileSync('osascript', ['-e', script], { encoding: 'utf8' }).trim()
  console.log(`trashed ${t} -> ${out}`)
}
if (blocked) process.exit(1)
console.log(yes ? 'done' : 'dry-run complete (add --yes to move to Trash)')
