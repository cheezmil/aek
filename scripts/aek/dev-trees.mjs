#!/usr/bin/env node
/**
 * dev-trees.mjs — parallel agent dev trees (m00284 round, replacing the retired
 * lane mechanism).
 *
 * What this is
 *   A linked git worktree per agent under ONE shared code-tree area:
 *
 *     <AEK_ROOT>/src/dev-trees/<name>/   (default; env AEK_DEV_TREES_DIR wins)
 *
 *   The release tree lives alongside it (`<AEK_ROOT>/src/current`, detached).
 *   Both are plain directories in the container, invisible to AEK itself —
 *   the `aek.json5` dirs table never lists them, so AEK stays inert.
 *
 * The flow (zero ports)
 *   1. `new <name>`     agent gets its own tree on branch `dev/<name>` (base =
 *                       the main worktree's HEAD). It edits, builds and tests
 *                       INSIDE its tree — no backend, no CDP, no ports of its
 *                       own. The port table stays exactly 4 ports
 *                       (1685/1686 + 1687/1688) for the whole machine.
 *   2. commit, then `merge <name>` — under a machine-wide merge lock (an
 *                       atomic mkdir lock, claim-style) the branch is merged
 *                       into the MAIN worktree (the next tree, branch `main`).
 *                       Serial: one merge at a time, no two agents racing the
 *                       same tree.
 *   3. the shared next backend (1687) picks the merge up on its reconnect
 *                       watcher (or restart it: `launch.mjs --slot next
 *                       dev-web`); acceptance happens on the single global
 *                       shell (1688 CDP), which is naturally serial.
 *
 * Rules
 *   - No-arg invocation = `list` (read-only, zero side effects).
 *   - `new` / `merge` / `remove` are state-changing: without `--yes` they
 *     print the plan and exit 0; with `--yes` they execute.
 *   - At most 3 dev trees at once (MAX_DEV_TREES).
 *   - Branch names are `dev/<name>`; `<name>` is kebab-case, 1-32 chars.
 *   - The merge lock lives at `<AEK_ROOT>/.dev-trees.lock.d/` (pid + ts);
 *     a lock whose pid is dead OR older than 5 minutes is stolen.
 *
 * Cross-agent notice board (m01313)
 *   - Every state-changing verb auto-broadcasts a notice to
 *     `<root>/notices.jsonl` (a plain JSONL sibling of the tree dirs —
 *     invisible to the git worktree registry and to AEK itself).
 *   - `note <name> <msg>` = "here is what I am working on" (per-tree file,
 *     shown in `list`); `announce <msg>` = free-form broadcast; `watch`
 *     = ONE-SHOT arm (print pending + advance the marker + set the fan-out
 *     cursor, exit in <0.5s); the BLOCKING half is `dev-trees-wait.sh`,
 *     which is ZERO-NODE — `tail -F` on `<root>/.broker/events.<agent>`
 *     plus `sleep`, ~1MB RSS each (measured 2026-12-29). Parallel agents
 *     get woken on each other's new/note/merge/remove events by the
 *     WRITE-side fan-out: every appendNotice synchronously appends the
 *     fresh lines into each armed watcher's event file. No broker process.
 *   - Resource profile, three user corrections (m01337 → m01409 →
 *     m01501/m01503, each wider than the last; do NOT design from any of
 *     the earlier numbers — all three are wrong in their own era):
 *       v1 "one RESIDENT node per watcher, RSS 50–80MB" — UNMEASURED and
 *         mislabeled resident (m01409「完全错误」); actually transient,
 *         48MB measured.
 *       v2 "transient, 3 agents ≈ negligible" — fixed the TIME axis,
 *         missed the CONCURRENCY axis (m01501「100 个 agent 岂不是瞬间要
 *         几个 G」): 100 watchers × 48MB node = 4.7GB.
 *       NOW v3 (m01503「方案不合理」→ 重做): the blocking half is non-node —
 *         `tail -F` measured 1MB, so 100 watchers ≈ 100MB (48× better).
 *         Node only appears in one-shot verbs (<0.5s, then exits).
 *       v4 (m01617「为啥还要100MB」→ 地板分析): 100MB is only the floor of
 *         the "one watcher process per waiting side" model. The TRUE floor
 *         is ZERO extra processes: the waiting side is usually a LIVE
 *         agent runtime — absorb the block into it (its own in-process wait
 *         on the event file, or an agent-messaging push that pokes its
 *         turn) and waiting is free. That is the PRIMARY path; `dev-trees-
 *         wait.sh` is the portable fallback for shell-only waiters.
 *         Measured 2026-12-29: in-process = 0, sh+tail floor ≈ 1MB/waiter,
 *         node = 48MB/waiter.
 *   - All trees share ONE .git object store: a merge notice carries the
 *     pre..head range, so any tree can inspect what landed:
 *     `git diff --stat <pre>..<head>`.
 *
 * This script is repo-local: run it from inside any worktree of this repo
 * (the agents live in `~/MyDurio/aek` or one of the dev trees).
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import process from 'node:process'
import os from 'node:os'
import { resolveAekRoot } from '../../packages/aek/base/coraek/home.mjs'
import { isPidAlive } from '../../packages/aek/base/coraek/slot-lock.mjs'

const MAX_DEV_TREES = 3
const LOCK_STALE_MS = 5 * 60 * 1000
const NAME_RE = /^[a-z][a-z0-9-]{0,31}$/

// ---------------------------------------------------------------------------
// location resolution (no machine-specific values in source)
// ---------------------------------------------------------------------------

/** Normalize an env path value: absolute passes through, `~/x` expands. */
function normalizeEnvPath(value, fallback) {
  const raw = String(value ?? '').trim()
  if (raw === '') return fallback
  if (raw === '~') return os.homedir()
  if (raw.startsWith('~/')) return resolve(join(os.homedir(), raw.slice(2)))
  if (isAbsolute(raw)) return resolve(raw)
  throw new Error(`AEK_DEV_TREES_DIR must be absolute (got "${raw}")`)
}

/** Root directory holding every dev tree. */
function devTreesRoot(env = process.env) {
  if (env.AEK_DEV_TREES_DIR) return normalizeEnvPath(env.AEK_DEV_TREES_DIR, '')
  return join(resolveAekRoot(env), 'src', 'dev-trees')
}

/** Container-level merge lock dir (sibling of `src/`, never inside a tree). */
function lockDirPath(env = process.env) {
  return join(resolveAekRoot(env), '.dev-trees.lock.d')
}

// ---------------------------------------------------------------------------
// git plumbing
// ---------------------------------------------------------------------------

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function gitOk(cwd, ...args) {
  try {
    git(cwd, ...args)
    return true
  } catch {
    return false
  }
}

/**
 * `git worktree list --porcelain` → { main, dev, prunable }:
 *   main     the worktree on branch `refs/heads/main` (the next tree)
 *   dev      valid worktrees under devTreesRoot (one per dev tree)
 *   prunable dead registrations `git worktree prune` would clean
 */
function worktrees(cwd) {
  const out = git(cwd, 'worktree', 'list', '--porcelain')
  const blocks = out.split(/\n\n+/).map((b) => b.trim()).filter(Boolean)
  const parsed = []
  for (const block of blocks) {
    const lines = block.split('\n')
    const entry = {}
    for (const line of lines) {
      if (line.startsWith('worktree: ')) entry.path = line.slice('worktree: '.length)
      else if (line.startsWith('worktree ')) entry.path = line.slice('worktree '.length)
      else if (line.startsWith('branch ')) entry.branch = line.replace(/^branch /, '').replace(/[()]/g, '')
      else if (line.startsWith('detached')) entry.detached = true
      else if (line.startsWith('prunable')) entry.prunable = true
      else if (line.startsWith('HEAD ')) entry.head = line.slice('HEAD '.length).trim().slice(0, 8)
    }
    if (entry.path) parsed.push(entry)
  }
  const root = devTreesRoot()
  const inRoot = (p) => p === root || p.startsWith(root + sep)
  const main = parsed.find((w) => w.branch === 'refs/heads/main' && !inRoot(w.path))
  const dev = parsed.filter((w) => inRoot(w.path) && !w.prunable)
  const prunable = parsed.filter((w) => w.prunable && inRoot(w.path))
  return { main, dev, prunable, all: parsed }
}

// ---------------------------------------------------------------------------
// merge lock (atomic mkdir, claim-style steal)
// ---------------------------------------------------------------------------

function acquireLock() {
  const dir = lockDirPath()
  const stamp = () => {
    writeFileSync(join(dir, 'pid'), String(process.pid))
    writeFileSync(join(dir, 'ts'), String(Date.now()))
  }
  try {
    mkdirSync(dir) // atomic: EEXIST means someone else holds it
    stamp()
    return { stolen: false, holder: null }
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
    let pid = null
    let ts = 0
    try { pid = Number(readFileSync(join(dir, 'pid'), 'utf8')) } catch { /* fresh lock */ }
    try { ts = Number(readFileSync(join(dir, 'ts'), 'utf8')) } catch { /* fresh lock */ }
    const alive = pid > 0 && isPidAlive(pid)
    const stale = ts > 0 && Date.now() - ts > LOCK_STALE_MS
    if (alive && !stale) {
      throw new Error(`merge lock is held by pid ${pid} — one merge at a time; retry when it is done`)
    }
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir)
    stamp()
    return { stolen: true, holder: alive ? `dead pid ${pid}` : `stale lock (${Math.round((Date.now() - ts) / 60000)} min old)` }
  }
}

function releaseLock() {
  try {
    rmSync(lockDirPath(), { recursive: true, force: true })
  } catch { /* already gone */ }
}

function lockStatus() {
  const dir = lockDirPath()
  if (!existsSync(dir)) return { held: false }
  let pid = null
  let ts = 0
  try { pid = Number(readFileSync(join(dir, 'pid'), 'utf8')) } catch { /* */ }
  try { ts = Number(readFileSync(join(dir, 'ts'), 'utf8')) } catch { /* */ }
  const alive = pid > 0 && isPidAlive(pid)
  const stale = ts > 0 && Date.now() - ts > LOCK_STALE_MS
  return { held: alive && !stale, pid, ageMin: ts > 0 ? Math.round((Date.now() - ts) / 60000) : null, alive, stale }
}

// ---------------------------------------------------------------------------
// notice board (cross-agent coordination, 2026-12-29 m01313)
//
// Plain-file JSONL at <root>/notices.jsonl — a sibling of the tree dirs, so
// the git worktree registry and AEK itself stay inert. Concurrency is
// best-effort (read-all → append → rewrite; the merge lock already serializes
// the only heavy event, merges). Per-agent last-seen markers: .watched.<agent>
// ---------------------------------------------------------------------------

const NOTICES_MAX = 500

function noticesPath() {
  return join(devTreesRoot(), 'notices.jsonl')
}

function readNotices() {
  try {
    return readFileSync(noticesPath(), 'utf8')
      .split('\n').filter(Boolean)
      .map((line) => { try { return JSON.parse(line) } catch { return null } })
      .filter(Boolean)
  } catch {
    return []
  }
}

function appendNotice(fields) {
  const entry = { ts: new Date().toISOString(), ...fields }
  entry.seq = boardMaxSeq() + 1 // monotonic, trim-safe (the 500-line cap shifts line counts)
  const root = devTreesRoot()
  mkdirSync(root, { recursive: true })
  // Stringify EVERY line uniformly: readNotices() returns parsed objects, and
  // mixing them with strings in one join('\n') String()es the objects into
  // `[object Object]`, corrupting every older notice on the next append.
  const lines = [...readNotices().map((n) => JSON.stringify(n)), JSON.stringify(entry)]
  writeFileSync(join(root, 'notices.jsonl'), lines.slice(-NOTICES_MAX).join('\n') + '\n', 'utf8')
  fanOutEvents()
  return entry
}

function boardMaxSeq() {
  return readNotices().reduce((m, n) => Math.max(m, Number(n.seq) || 0), 0)
}

/** Write-side fan-out (m01503): deliver every new notice into each armed
 * watcher's event file `<root>/.broker/events.<agent>`. Armed set =
 * `<root>/.broker/watching/<agent>` files (cursor = last delivered seq,
 * written by `watch`). The durable record stays in notices.jsonl + the
 * `.watched.<agent>` markers; the event file is only the nudge channel the
 * zero-node `dev-trees-wait.sh` tails. Event files are append-only (never
 * trimmed), so `tail -F` never replays. */
function fanOutEvents() {
  const root = devTreesRoot()
  const watchDir = join(root, '.broker', 'watching')
  if (!existsSync(watchDir)) return
  const fresh = readNotices()
  const maxSeq = fresh.reduce((m, n) => Math.max(m, Number(n.seq) || 0), 0)
  for (const f of readdirSync(watchDir)) {
    if (!/^[a-zA-Z0-9._-]{1,32}$/.test(f)) continue
    const cursor = Number(readFileSync(join(watchDir, f), 'utf8').trim() || 0)
    const due = fresh.filter((n) => (Number(n.seq) || 0) > cursor)
    if (due.length === 0) continue
    appendFileSync(join(root, '.broker', `events.${f}`), due.map((n) => JSON.stringify(n)).join('\n') + '\n', 'utf8')
    writeFileSync(join(watchDir, f), String(maxSeq) + '\n', 'utf8')
  }
}

function watchMarkerPath(agent) {
  return join(devTreesRoot(), `.watched.${agent}`)
}

function lastSeen(agent) {
  try { return readFileSync(watchMarkerPath(agent), 'utf8').trim() } catch { return null }
}

function noticeLine(n) {
  return `${n.ts.slice(11, 19)}  ${n.kind.padEnd(7)} ${n.agent ? `${n.agent}: ` : ''}${n.message}`
}

/** Who is running THIS invocation: the owning tree's name, `main`, or a fallback. */
function callerAgent() {
  const cwd = resolve(process.cwd())
  const { dev, main } = worktrees(process.cwd())
  const root = devTreesRoot()
  for (const t of dev) {
    if (resolve(t.path) === cwd) return t.path.slice(root.length + 1).split(sep)[0]
  }
  if (main && resolve(main.path) === cwd) return 'main'
  return 'unknown-' + os.hostname()
}

// ---------------------------------------------------------------------------
// commands
// ---------------------------------------------------------------------------

function usage() {
  console.log(`usage:
  node scripts/aek/dev-trees.mjs [list] [--prune]
  node scripts/aek/dev-trees.mjs new <name> --yes [--install]
  node scripts/aek/dev-trees.mjs merge <name> --yes
  node scripts/aek/dev-trees.mjs remove <name> --yes [--force]
  node scripts/aek/dev-trees.mjs note <name> <message…> --yes      # what I am working on
  node scripts/aek/dev-trees.mjs announce <message…> [--as <label>] --yes
  node scripts/aek/dev-trees.mjs inbox [--agent <label>]           # one-shot: print + ack pending, exit
   node scripts/aek/dev-trees.mjs watch [--agent <label>]            # one-shot arm: print pending + set fan-out cursor, exit
   # block until woken — pick by waiting-side context (v4, m01617):
   #   live agent / harness (PRIMARY, 0 extra processes): wait on the fan-out
   #     file IN-PROCESS — DSH: wait_until kind=log path=<root>/.broker/events.<agent>
   #     matches=/.*/ (≤2s poll) — or just be poked by an agent-messaging push;
   #     <root> = 'node scripts/aek/dev-trees.mjs root'
   #   shell-only (FALLBACK, ~1MB per waiter):  sh scripts/aek/dev-trees-wait.sh <agent> [timeout_ms]
   node scripts/aek/dev-trees.mjs unwatch [--agent <label>]           # disarm: drop cursor + event file
   node scripts/aek/dev-trees.mjs root                                # print the dev-trees root

  no args = list (read-only). State-changing verbs need --yes, else they
  print the plan and exit 0.
  <name> is kebab-case 1-32; branches are dev/<name>; max ${MAX_DEV_TREES} trees.`)
}

function cmdList(args) {
  const cwd = process.cwd()
  const { main, dev, prunable } = worktrees(cwd)
  const root = devTreesRoot()
  const lock = lockStatus()
  console.log(`dev trees: ${dev.length}/${MAX_DEV_TREES} (root: ${root})`)
  for (const t of dev) {
    const name = t.path.slice(root.length + 1).split(sep)[0]
    const branch = (t.branch ?? 'detached').replace('refs/heads/', '')
    const noteFile = join(root, `${name}.note`)
    const note = existsSync(noteFile) ? readFileSync(noteFile, 'utf8').trim().split('\n')[0] : null
    console.log(`  ${name.padEnd(12)} ${t.path}  [${branch}${t.head ? `, HEAD ${t.head}` : ''}]${note ? `  note: ${note}` : ''}`)
  }
  for (const t of prunable) {
    console.log(`  (prunable registration: ${t.path} — run with --prune to clean)`)
  }
  if (dev.length === 0) console.log('  (none — create one: node scripts/aek/dev-trees.mjs new <name> --yes)')
  console.log(`main worktree: ${main ? main.path : '(NOT FOUND on branch main — merges disabled)'}`)
  console.log(`merge lock: ${lock.held ? `held (pid ${lock.pid}, ${lock.ageMin} min)` : lock.stale ? 'stale (stealable)' : 'free'}`)
  console.log('ports: dev trees allocate NONE (build/test in-tree); acceptance on the shared next backend 1687 + shell 1688.')
  const recent = readNotices().slice(-5)
  if (recent.length > 0) {
    console.log('recent notices (last 5):')
    for (const n of recent) console.log('  ' + noticeLine(n))
  }
  console.log('cross-agent: `dev-trees note <name> <msg> --yes` says what you are doing; `dev-trees inbox` = one-shot catch-up;')
  console.log('             `dev-trees watch --agent X` arms, then block on notices — PRIMARY (live agent, 0 extra processes):')
  console.log('             your in-process wait on <root>/.broker/events.X (DSH: wait_until kind=log matches=/.*/); FALLBACK (shell-only, ~1MB):')
  console.log('             `sh scripts/aek/dev-trees-wait.sh X [ms]`. `dev-trees unwatch --agent X` disarms. Merges carry pre..head + file list.')
  if (args.includes('--prune') && prunable.length > 0) {
    if (args.includes('--yes')) {
      git(cwd, 'worktree', 'prune')
      console.log(`pruned ${prunable.length} dead registration(s)`)
    } else {
      console.log(`--prune would remove ${prunable.length} dead registration(s); add --yes to run`)
    }
  }
}

function cmdNew(name, args) {
  const cwd = process.cwd()
  if (!NAME_RE.test(name)) {
    console.error(`bad tree name "${name}" — kebab-case, 1-32 chars, no branch/slot collisions`)
    process.exit(1)
  }
  const { main, dev } = worktrees(cwd)
  if (!main) {
    console.error('no main worktree found on branch main — cannot anchor a dev tree')
    process.exit(1)
  }
  const path = join(devTreesRoot(), name)
  if (dev.length >= MAX_DEV_TREES) {
    console.error(`dev tree cap reached (${MAX_DEV_TREES}) — remove one first: node scripts/aek/dev-trees.mjs remove <name> --yes`)
    process.exit(1)
  }
  if (existsSync(path)) {
    console.error(`target already exists: ${path}`)
    process.exit(1)
  }
  if (!args.includes('--yes')) {
    console.log(`plan: git worktree add ${path} -b dev/${name} (base: ${main.path} @ HEAD)`)
    if (args.includes('--install')) console.log('plan: pnpm install --frozen-lockfile in the new tree')
    console.log('add --yes to run')
    return
  }
  mkdirSync(dirname(path), { recursive: true })
  // Anchor the new branch at the MAIN worktree's HEAD, no matter which
  // worktree this invocation runs from.
  git(main.path, 'worktree', 'add', path, '-b', `dev/${name}`)
  console.log(`created dev tree: ${path}  [dev/${name}]`)
  appendNotice({ kind: 'new', agent: name, message: `created dev tree ${name} [dev/${name}] (base ${main.head ?? git(main.path, 'rev-parse', '--short', 'HEAD').trim()})` })
  if (args.includes('--install')) {
    console.log('installing deps in the new tree (pnpm global store, hardlinks)…')
    try {
      execFileSync('pnpm', ['install', '--frozen-lockfile'], { cwd: path, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      console.log('deps installed')
    } catch (err) {
      console.error(`pnpm install failed: ${String(err.message).split('\n')[0]}`)
      process.exitCode = 1
    }
  } else {
    console.log('hint: pnpm install in the tree (or re-run with --install); no backend, no ports.')
  }
  console.log('next steps for the agent: edit + build + test in-tree → git add/commit → node scripts/aek/dev-trees.mjs merge ' + name + ' --yes')
}

function cmdMerge(name, args) {
  const cwd = process.cwd()
  if (!args.includes('--yes')) {
    console.log(`plan: under the machine-wide merge lock, git merge --no-ff dev/${name} into the main worktree (next tree)`)
    console.log('add --yes to run')
    return
  }
  const { main } = worktrees(cwd)
  if (!main) {
    console.error('no main worktree found on branch main — nothing to merge into')
    process.exit(1)
  }
  const branch = `dev/${name}`
  if (!gitOk(main.path, 'show-ref', '--verify', `refs/heads/${branch}`)) {
    console.error(`branch ${branch} does not exist (run: node scripts/aek/dev-trees.mjs list)`)
    process.exit(1)
  }
  // Tracked changes only: untracked scratch files in the main worktree must not
  // block a merge — git itself still refuses to clobber an untracked file that an
  // incoming commit would overwrite.
  const dirty = git(main.path, 'status', '--porcelain', '--untracked=no').trim()
  if (dirty !== '') {
    console.error(`main worktree has uncommitted tracked changes — commit or stash first:\n${dirty}`)
    process.exit(1)
  }
  const lock = acquireLock()
  if (lock.stolen) console.log(`(stole merge lock: ${lock.holder})`)
  const preSha = git(main.path, 'rev-parse', 'HEAD').trim()
  try {
    const out = git(main.path, 'merge', '--no-ff', branch, '-m', `merge dev tree: ${name}`)
    console.log(out.trim())
    console.log(`merged ${branch} → main worktree (${main.path})`)
    const headSha = git(main.path, 'rev-parse', 'HEAD').trim()
    let files = 0
    let topFiles = []
    if (preSha !== headSha) {
      const changed = git(main.path, 'diff', '--name-only', preSha, headSha).split('\n').filter(Boolean)
      files = changed.length
      topFiles = changed.slice(0, 5)
    }
    appendNotice({
      kind: 'merge', agent: name, pre: preSha.slice(0, 8), head: headSha.slice(0, 8), files,
      message: preSha === headSha
        ? `dev/${name} already up to date with main — nothing merged`
        : `merged dev/${name} → main (${preSha.slice(0, 8)}..${headSha.slice(0, 8)}, ${files} file${files === 1 ? '' : 's'}${topFiles.length ? `: ${topFiles.join(', ')}${files > topFiles.length ? ' …' : ''}` : ''}) — inspect: git diff --stat ${preSha.slice(0, 8)}..${headSha.slice(0, 8)}`,
    })
  } catch (err) {
    // A failed merge leaves the index mid-merge (MERGE_HEAD set) — back it out
    // so the tree is left clean, then say WHY it failed. Classify by the actual
    // index state, not by grepping stderr: a lefthook pre-merge-commit crash
    // mentions "pre-merge-commit" and would masquerade as a conflict otherwise.
    const unmerged = git(main.path, 'ls-files', '--unmerged').trim()
    if (gitOk(main.path, 'rev-parse', '--verify', 'MERGE_HEAD')) git(main.path, 'merge', '--abort')
    if (unmerged !== '') {
      console.error(`merge conflicted — aborted cleanly. Resolve manually in ${main.path}, then re-run the merge:\n${unmerged}`)
    } else {
      const raw = String(err.stderr ?? err.message)
      console.error(`merge did not commit (no file conflicts). Most likely a git hook failure (lefthook pre-merge-commit) or a dirty worktree.\n${raw}`)
      console.error(`fix the cause, then re-run: node scripts/aek/dev-trees.mjs merge ${name} --yes`)
    }
    process.exitCode = 1
  } finally {
    releaseLock()
  }
  if (process.exitCode !== 1) {
    console.log('next backend (1687) picks this up on its reconnect watcher — or restart: node scripts/aek/launch.mjs --slot next dev-web')
    console.log('then run the gates in the main worktree before shipping (lint / typecheck / relevant specs).')
  }
}

function cmdRemove(name, args) {
  const cwd = process.cwd()
  const { dev } = worktrees(cwd)
  const tree = dev.find((t) => t.path === join(devTreesRoot(), name))
  if (!tree) {
    console.error(`no dev tree named "${name}" (run: node scripts/aek/dev-trees.mjs list)`)
    process.exit(1)
  }
  const branch = `dev/${name}`
  const forceBranch = args.includes('--force')
  if (!args.includes('--yes')) {
    console.log(`plan: git worktree remove ${tree.path}${args.includes('--force') ? ' --force' : ''}`)
    console.log(`plan: ${forceBranch ? 'git branch -D' : 'git branch -d'} ${branch} (safe -d keeps unmerged work)`)
    console.log('add --yes to run')
    return
  }
  const wtArgs = ['worktree', 'remove', tree.path]
  if (args.includes('--force')) wtArgs.push('--force')
  let branchDeleted = false
  try {
    git(cwd, ...wtArgs)
    console.log(`removed worktree ${tree.path}`)
  } catch (err) {
    console.error(String(err.message).split('\n')[0])
    console.error('hint: a dirty tree refuses — commit the work first (or pass --force to discard it)')
    process.exit(1)
  }
  branchDeleted = gitOk(cwd, 'branch', forceBranch ? '-D' : '-d', branch)
  if (branchDeleted) {
    console.log(`deleted branch ${branch}`)
  } else {
    console.log(`branch ${branch} kept (not fully merged — use --force to discard it)`)
  }
  rmSync(join(devTreesRoot(), `${name}.note`), { force: true })
  appendNotice({ kind: 'remove', agent: name, message: `removed dev tree ${name} (branch ${branch} ${branchDeleted ? 'deleted' : 'kept'})` })
}

// ---------------------------------------------------------------------------
// notice-board verbs (m01313)
// ---------------------------------------------------------------------------

function cmdNote(name, rest) {
  if (!NAME_RE.test(name)) {
    console.error(`bad tree name "${name}" — kebab-case, 1-32 chars`)
    process.exit(1)
  }
  const msg = rest.filter((a) => !a.startsWith('--')).join(' ')
  const { dev } = worktrees(process.cwd())
  if (!dev.some((t) => t.path === join(devTreesRoot(), name))) {
    console.error(`no dev tree named "${name}" (run: node scripts/aek/dev-trees.mjs list)`)
    process.exit(1)
  }
  if (msg === '') {
    console.error('note: empty message — give the other agents something to read')
    process.exit(1)
  }
  if (!rest.includes('--yes')) {
    console.log(`plan: write ${join(devTreesRoot(), `${name}.note`)}: "${msg}" + broadcast a notice to the board`)
    console.log('add --yes to run')
    return
  }
  mkdirSync(devTreesRoot(), { recursive: true })
  writeFileSync(join(devTreesRoot(), `${name}.note`), msg.slice(0, 500) + '\n', 'utf8')
  appendNotice({ kind: 'note', agent: name, message: `note: ${msg.slice(0, 80)}${msg.length > 80 ? '…' : ''}` })
  console.log(`note written for ${name}; every watching agent gets woken`)
}

function cmdAnnounce(rest) {
  const asIdx = rest.indexOf('--as')
  const agent = asIdx >= 0 && rest[asIdx + 1] ? rest[asIdx + 1] : callerAgent()
  const msg = []
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--as') { i++; continue }
    if (rest[i] === '--yes') continue
    msg.push(rest[i])
  }
  const text = msg.join(' ').trim()
  if (text === '') {
    console.error('announce: empty message')
    process.exit(1)
  }
  if (!rest.includes('--yes')) {
    console.log(`plan: broadcast to the notice board (agent="${agent}"): "${text}"`)
    console.log('add --yes to run')
    return
  }
  appendNotice({ kind: 'announce', agent, message: text })
  console.log(`announced (agent="${agent}"); every watching agent gets woken`)
}

function agentLabelFrom(rest) {
  const agentIdx = rest.indexOf('--agent')
  const agent = agentIdx >= 0 && rest[agentIdx + 1] ? rest[agentIdx + 1] : callerAgent()
  if (!/^[a-zA-Z0-9._-]{1,32}$/.test(agent)) {
    console.error(`bad agent label "${agent}" — [A-Za-z0-9._-], 1-32 chars (unique per agent)`)
    process.exit(1)
  }
  return agent
}

/** One-shot: print pending notices, advance the marker, exit.
 * Run this at natural checkpoints (after your own merges, before task
 * switches); `watch` is the blocking form for "wait until a peer's event
 * lands" — it exits on --timeout, it is never a persistent mount. */
function cmdInbox(rest) {
  const agent = agentLabelFrom(rest)
  const all = readNotices()
  const since = lastSeen(agent)
  const pending = since ? all.filter((n) => n.ts > since) : all.slice(-10)
  if (pending.length === 0) {
    console.log(`inbox: no new notices (agent="${agent}"${since ? '' : ' — first run, board empty'})`)
    return
  }
  mkdirSync(devTreesRoot(), { recursive: true })
  for (const n of pending) {
    console.log(noticeLine(n))
    writeFileSync(watchMarkerPath(agent), n.ts + '\n', 'utf8')
  }
  console.log(`(agent="${agent}" marker advanced to ${pending[pending.length - 1].ts} — ${pending.length} notice(s) ack'd)`)
}

/** ONE-SHOT arm (m01503): print pending, ack the marker, set this agent's
 * fan-out cursor, exit. No --poll: the write side pushes, there is nothing
 * left to poll. The blocking half, by waiting-side context (v4, m01617):
 * PRIMARY = absorb the block into the waiting side's OWN live runtime
 * (agent / harness in-process wait on the event file, or an agent-
 * messaging push) — ZERO extra processes, 0MB marginal; FALLBACK =
 * `scripts/aek/dev-trees-wait.sh` (tail -F, ZERO node, ~1MB RSS measured —
 * 100 shell waiters ≈ 100MB, ~4.7GB if each held a 48MB node watcher). */
function cmdWatch(rest) {
  const agent = agentLabelFrom(rest)
  const all = readNotices()
  const since = lastSeen(agent)
  const pending = since ? all.filter((n) => n.ts > since) : all.slice(-10)
  if (pending.length > 0) {
    for (const n of pending) console.log(noticeLine(n))
    writeFileSync(watchMarkerPath(agent), pending[pending.length - 1].ts + '\n', 'utf8')
  }
  const cursor = boardMaxSeq()
  const watchDir = join(devTreesRoot(), '.broker', 'watching')
  mkdirSync(watchDir, { recursive: true })
  writeFileSync(join(watchDir, agent), String(cursor) + '\n', 'utf8')
  const events = join(devTreesRoot(), '.broker', `events.${agent}`)
  if (!existsSync(events)) writeFileSync(events, '', 'utf8')
  console.log(`armed agent="${agent}" (fan-out cursor=${cursor}, ${pending.length} pending notice(s) printed + ack'd)`)
  console.log(`block until woken — PRIMARY (live agent/harness, 0 extra processes): your in-process wait on`)
  console.log(`  <root>/.broker/events.${agent}   (DSH: wait_until kind=log path=<root>/.broker/events.${agent} matches=/.*/)`)
  console.log(`FALLBACK (shell-only, ~1MB RSS):  sh scripts/aek/dev-trees-wait.sh ${agent} [timeout_ms]   # default 30min, 0 = until killed`)
  console.log(`catch up without blocking: node scripts/aek/dev-trees.mjs inbox --agent ${agent}`)
}

/** Disarm: drop this agent's fan-out cursor + event file. The durable
 * `.watched.` marker is kept for `inbox` catch-up. */
function cmdUnwatch(rest) {
  const agent = agentLabelFrom(rest)
  const root = devTreesRoot()
  rmSync(join(root, '.broker', 'watching', agent), { force: true })
  rmSync(join(root, '.broker', `events.${agent}`), { force: true })
  console.log(`disarmed agent="${agent}" (cursor + event file removed; .watched.${agent} kept for inbox catch-up)`)
}

// ---------------------------------------------------------------------------
// dispatch
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2)
const cmd = argv.length > 0 && !argv[0].startsWith('-') ? argv[0] : 'list'
const rest = argv.slice(cmd === 'list' ? 0 : 1)
// `list` keeps its own flags (--prune/--yes); other commands pass everything.
const name = cmd !== 'list' ? rest[0] : undefined

try {
  switch (cmd) {
    case 'list': cmdList(rest); break
    case 'new':
      if (!name || !/^[\w-]+$/.test(name)) { usage(); process.exit(1) }
      cmdNew(name, rest.slice(1)); break
    case 'merge':
      if (!name || !/^[\w-]+$/.test(name)) { usage(); process.exit(1) }
      cmdMerge(name, rest.slice(1)); break
    case 'remove':
      if (!name || !/^[\w-]+$/.test(name)) { usage(); process.exit(1) }
      cmdRemove(name, rest.slice(1)); break
    case 'note':
      if (!name || !/^[\w-]+$/.test(name)) { usage(); process.exit(1) }
      cmdNote(name, rest.slice(1)); break
    case 'announce':
      cmdAnnounce(rest); break
    case 'watch':
      cmdWatch(rest); break
    case 'inbox':
      cmdInbox(rest); break
    case 'unwatch':
      cmdUnwatch(rest); break
    case 'root':
      console.log(devTreesRoot())
      break
    default:
      console.error(`unknown command: ${cmd}`)
      usage()
      process.exit(1)
  }
} catch (err) {
  const detail = String(err.stderr ?? err.message ?? '')
  if (err.code === 'ENOENT') {
    console.error('git not found on PATH — install git and retry')
  } else if (/not a git repository/i.test(detail)) {
    console.error(`git error: ${detail.split('\n')[0]}`)
    console.error('run this from inside a worktree of this repo (cd to the main worktree or a dev tree first)')
  } else {
    console.error(detail)
  }
  process.exit(1)
}
