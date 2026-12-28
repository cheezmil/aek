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
 *     = blocking read from the agent's last-seen marker, so parallel
 *     agents get woken on each other's new/note/merge/remove events.
 *   - `watch` resource profile (user asked m01337; m01409 订正——第一版答复
 *     把「常驻进程 RSS 50–80MB」当成真成本，数字没实测过、「常驻」也定性
 *     错了，别再照那个说法设计/解释): 没有 busy loop —— fs.watch
 *     (FSEvents/inotify) 推 + 轮询兜底。等待期间的成本 = 一个小 node 进程、
 *     CPU ≈ 0；它是**瞬态**的：--timeout（默认 30min）到点或进程被杀就退出，
 *     不是常驻挂载。3 个 agent 同时等 = 至多 3 个小瞬态进程，对开发机可忽略。
 *     `inbox` 是一次性读取（打印未读 + 推进标记即退出）的便捷形态，
 *     不是资源优化——别把 watch 当贵的东西。
 *   - All trees share ONE .git object store: a merge notice carries the
 *     pre..head range, so any tree can inspect what landed:
 *     `git diff --stat <pre>..<head>`.
 *
 * This script is repo-local: run it from inside any worktree of this repo
 * (the agents live in `~/MyDurio/aek` or one of the dev trees).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, watch as watchFs, writeFileSync } from 'node:fs'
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
const POLL_DEFAULT_MS = 2000
const POLL_MIN_MS = 500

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
  const root = devTreesRoot()
  mkdirSync(root, { recursive: true })
  // Stringify EVERY line uniformly: readNotices() returns parsed objects, and
  // mixing them with strings in one join('\n') String()es the objects into
  // `[object Object]`, corrupting every older notice on the next append.
  const lines = [...readNotices().map((n) => JSON.stringify(n)), JSON.stringify(entry)]
  writeFileSync(join(root, 'notices.jsonl'), lines.slice(-NOTICES_MAX).join('\n') + '\n', 'utf8')
  return entry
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
  node scripts/aek/dev-trees.mjs watch [--agent <label>] [--timeout <ms>] [--poll <ms>]  # block until woken (fs.watch push, CPU ~0, exits on --timeout)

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
  console.log('cross-agent: `dev-trees note <name> <msg> --yes` says what you are doing; `dev-trees inbox` = one-shot read + ack;')
  console.log('             `dev-trees watch` = block until woken (fs.watch push, CPU ~0, exits on --timeout); merges carry pre..head + file list.')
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

/** Blocking form: fs.watch (FSEvents/inotify) push on the board file,
 * plus a poll backstop every `pollMs` in case an event is missed.
 * While waiting: one small node process, CPU ≈ 0 (no busy loop). It is
 * TRANSIENT — exits on --timeout (default 30 min) or when killed; it is not
 * a persistent mount, and its cost is not a design constraint. */
function cmdWatch(rest) {
  const agent = agentLabelFrom(rest)
  const tIdx = rest.indexOf('--timeout')
  const timeoutMs = tIdx >= 0 && rest[tIdx + 1] !== undefined ? Number(rest[tIdx + 1]) : 30 * 60 * 1000
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    console.error('bad --timeout value (milliseconds; 0 = run until killed)')
    process.exit(1)
  }
  const pIdx = rest.indexOf('--poll')
  const pollMs = pIdx >= 0 && rest[pIdx + 1] !== undefined ? Number(rest[pIdx + 1]) : POLL_DEFAULT_MS
  if (!Number.isFinite(pollMs) || pollMs < POLL_MIN_MS) {
    console.error(`bad --poll value (milliseconds, >= ${POLL_MIN_MS})`)
    process.exit(1)
  }
  const root = devTreesRoot()
  mkdirSync(root, { recursive: true })
  let since = lastSeen(agent)
  let pending = since ? readNotices().filter((n) => n.ts > since) : readNotices().slice(-10)
  console.log(`watching dev-trees notice board (agent="${agent}", fs.watch push + ${pollMs / 1000}s poll backstop, ${timeoutMs === 0 ? 'until killed' : `timeout ${Math.round(timeoutMs / 1000)}s`})${since ? '' : ' — no marker, showing last 10'}`)
  const sweep = () => {
    pending = readNotices().filter((n) => n.ts > since)
    if (pending.length === 0) return
    for (const n of pending) {
      console.log(noticeLine(n))
      since = n.ts
      writeFileSync(watchMarkerPath(agent), since + '\n', 'utf8')
    }
    pending = []
  }
  sweep()
  const deadline = timeoutMs === 0 ? Infinity : Date.now() + timeoutMs
  let watcher = null
  let pollTimer = null
  const reschedule = () => {
    if (pollTimer) clearTimeout(pollTimer)
    pollTimer = setTimeout(tick, pollMs)
  }
  const tick = () => {
    pollTimer = null
    if (Date.now() >= deadline) {
      if (watcher) watcher.close()
      if (timeoutMs !== 0) console.log(`(watch timed out after ${Math.round(timeoutMs / 1000)}s — re-run to keep watching)`)
      process.exit(0)
    }
    sweep()
    reschedule()
  }
  try {
    watcher = watchFs(root, (_event, filename) => {
      // Only the board file matters; .watched.* markers belong to the other
      // agents' sweeps and carry no new content for us.
      if (filename === 'notices.jsonl') {
        sweep()
        reschedule()
      }
    })
    watcher.on('error', (err) => {
      console.log(`(fs.watch error: ${err.message} — falling back to pure ${pollMs / 1000}s polling)`)
      if (watcher) { watcher.close(); watcher = null }
    })
  } catch {
    console.log(`(fs.watch unavailable — pure ${pollMs / 1000}s polling)`)
  }
  reschedule()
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
