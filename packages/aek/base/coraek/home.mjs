/**
 * The single source of truth for the AEK data root.
 *
 * Every AEK package — plugins, CLIs, host halves and bin bootstraps — MUST
 * obtain its data directory from `resolveAekHome()` / `aekHomePath()`, or from
 * an explicit path supplied by the caller. Re-deriving `~/.aek` locally makes
 * a second installation (for example AEK Next with `~/.aek-next`) silently
 * read and write the first installation's data.
 *
 * Layout: `~/.aek` is a CONTAINER, not a data root. It holds one directory per
 * app slot (`current/`, `next/`), `backups/`, and the path manifest
 * `aek.yaml`. A slot's data root is declared in that manifest (default
 * `join(<container>, 'current')`), so the two apps stay fully independent — no
 * shared `skill-manager`, no shared `quick-git` — which is what makes isolated
 * testing possible.
 *
 * The manifest — not this file — decides where the folders are. Adding a parent
 * folder (`current/` → `v2/current/`) or moving a slot to another disk is an
 * edit to `<container>/aek.yaml`, with no code change anywhere. See
 * `paths.mjs` for the schema.
 *
 * Resolution order (first non-empty wins):
 *   1. `AEK_HOME` — the running slot's data root (set by the launcher).
 *   2. `<container>/aek.yaml` → `slots.aek` — the path manifest.
 *   3. `join(resolveAekRoot(env), 'current')` — the historical default, kept
 *      for installs that predate the manifest.
 *
 * The container itself comes from `AEK_ROOT`, else the default `~/.aek`.
 *
 * `DSH_HOME` is deliberately NOT an input. It is the environment variable of
 * the OUTER DSH product this fork descended from, and an AEK process — most
 * of all one running inside a coding-agent session — inherits that outer
 * home. Treating it as AEK's data root would make every AEK script, plugin
 * and CLI read and write the outer product's home, which AEK must never
 * touch. AEK's data root is exactly `AEK_HOME` or the default; the launcher
 * pins the spawned runtime's `DSH_HOME` to it explicitly (see
 * `applyAekHomeEnvironment`), so the native reader still finds the AEK home
 * without us ever reading the inherited variable.
 *
 * The literal default directory name lives in `paths.mjs` (`DEFAULT_SLOT_DIRS`)
 * and is re-exported here, so it is spelled exactly once. This file and
 * `paths.mjs` are the only ones allowed to build the data root;
 * `scripts/aek/verify-aek-home.mjs` enforces that as a compile-time gate. No
 * absolute path is hardcoded: every candidate is derived from the environment,
 * from the manifest, or from the OS home directory.
 *
 * Deliberately dependency-free plain ESM: bin bootstraps and installed
 * tarballs can import the `@cheezmil/coraek/home` subpath without loading the
 * cordis/oclif host half.
 *
 * @module @cheezmil/coraek/home
 */

import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { DEFAULT_BACKUPS_DIR, DEFAULT_SLOT_DIRS, findManifestFor, manifestFor, readAekManifest, resolveDir } from './paths.mjs'

/** Environment variable set by the AEK launcher for the running app slot. */
export const AEK_HOME_ENV = 'AEK_HOME'

/**
 * Environment variable naming the CONTAINER that holds every slot's data root.
 *
 * Separate from {@link AEK_HOME_ENV} on purpose: `AEK_HOME` is "where this
 * process reads its data", while `AEK_ROOT` is "where all slots live". A
 * process must be able to start or stop a SIBLING slot, which is only possible
 * when the container is known independently of the caller's own root.
 */
export const AEK_ROOT_ENV = 'AEK_ROOT'

/** Environment variable the harness runtime itself reads. */
export const DSH_HOME_ENV = 'DSH_HOME'

/** Default container directory name under the OS home directory. */
export const AEK_HOME_DIRNAME = '.aek'

/**
 * Directory name of the default (`aek`) slot inside the container.
 *
 * `current` is chosen for one reason: it is the only word that pairs with
 * `next` without extra meaning. `stable`/`prod` would wrongly imply the next
 * slot is unstable, and `aek` would read as `~/.aek/aek/`.
 *
 * Re-exported from `paths.mjs` (`DEFAULT_SLOT_DIRS`) so the literal spelling of
 * the default folder name exists exactly once in the tree — and so that the
 * manifest, not this constant, is what actually decides the location.
 */
export const AEK_DEFAULT_SLOT_DIRNAME = DEFAULT_SLOT_DIRS.aek

/**
 * Normalize a raw `AEK_HOME` / `AEK_ROOT` environment value into an absolute
 * path that is NEVER anchored to the caller's working directory.
 *
 * The launcher always pins these variables to an absolute path, so a *relative*
 * value can only arrive when a human typed one by hand (for example
 * `AEK_HOME=.aekws`). A bare `resolve(value)` would anchor that to
 * `process.cwd()`, which is the whole bug behind the stray `.aekws-home` folder
 * that showed up in an arbitrary working directory. Such a value is therefore
 * anchored to the OS HOME directory instead, and a leading `~` is expanded.
 * Absolute values are stable and CWD-independent, so they pass through
 * unchanged (canonicalized). An empty value stays empty for the caller to apply
 * its default to.
 * @param {string} value - the trimmed env value.
 * @returns {string} an absolute path (or `''` when the input was empty).
 */
export function normalizeAekHomeEnvValue(value) {
  const raw = String(value ?? '').trim()
  if (raw === '') return ''
  if (raw === '~') return homedir()
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return resolve(join(homedir(), raw.slice(2)))
  if (isAbsolute(raw)) return resolve(raw)
  // Bare relative value: anchor to $HOME, never to process.cwd().
  return resolve(join(homedir(), raw))
}

/**
 * Resolve the container that holds every slot's data root.
 * @param {Record<string, string | undefined>} [env] - environment override.
 * @returns {string} an absolute path to the container.
 */
export function resolveAekRoot(env = process.env) {
  const configured = normalizeAekHomeEnvValue(env[AEK_ROOT_ENV])
  return configured || join(homedir(), AEK_HOME_DIRNAME)
}

/**
 * Resolve the data root for the current process.
 *
 * `AEK_HOME` wins — unless it points at the container root itself. A slot's
 * data root is always *inside* the container (`<container>/current`,
 * `<container>/v2/current`, …), never the container; a value equal to the
 * container root (`resolveAekRoot()`) is a stale or mis-set `AEK_HOME` (for
 * example a shell that exported the old pre-container home). Returning that
 * verbatim would make every data folder — `websearch/`, `sessions/`, … — land
 * directly in the container. So such a value is dropped and the manifest /
 * historical default slot is used instead. Otherwise the container's path
 * manifest (`aek.yaml`, see `paths.mjs`) decides where the default slot lives;
 * only when there is no manifest is the historical `<container>/current` used.
 * That indirection is the whole point: inserting a parent folder
 * (`current/` → `v2/current/`) is a one-line manifest edit instead of a
 * repository-wide code change.
 * @param {Record<string, string | undefined>} [env] - environment override.
 * @returns {string} an absolute path to the AEK data root.
 */
export function resolveAekHome(env = process.env) {
  const root = resolveAekRoot(env)
  const configured = (env[AEK_HOME_ENV] || '').trim()
  if (configured) {
    const resolved = normalizeAekHomeEnvValue(configured)
    if (resolved !== root) return resolved
    // Degenerate: AEK_HOME === the container root. Fall through to the
    // manifest / default slot so data folders never scatter into the
    // container itself.
  }
  return readAekManifest(root)?.slots.aek ?? join(root, AEK_DEFAULT_SLOT_DIRNAME)
}

/**
 * Is this absolute path a data root a slot on THIS machine may actually use?
 *
 * A path is a legitimate slot root when any of these holds:
 *
 *   1. the CONTAINER's manifest (`<AEK_ROOT>/aek.yaml`) declares it as
 *      `slots.aek` or `slots.next` — this covers nested layouts
 *      (`v2/current`) and slots that live outside the container;
 *   2. a manifest found by walking up from the path claims it as a slot
 *      (the launcher sometimes pins only `AEK_HOME`, without `AEK_ROOT`);
 *   3. the historical pre-manifest layout of the container:
 *      `<container>/current` or `<container>/next`;
 *   4. a lane root `<container>/lanes/<name>` (`coraek/lanes`).
 *
 * This predicate is what lets the strict resolvers refuse FOREIGN values of
 * `AEK_HOME`. The bug it closes: a process started inside an unrelated
 * working directory with `AEK_HOME=$PWD/.aekws-home` used to silently create
 * a whole second data root there — empty key pools, "no API keys available" —
 * while the real pool stayed behind in the slot. No such path survives this
 * check, so every data folder (`websearch/`, …) stays in the slot it belongs
 * to. (A manifest deliberately planted next to a foreign directory WOULD
 * claim it; that is an intentional manifest edit, not the stray-env bug.)
 * @param {string} home - candidate data root.
 * @param {Record<string, string | undefined>} [env] - environment override.
 * @returns {boolean}
 */
export function isAekSlotRoot(home, env = process.env) {
  const abs = resolve(home)
  const container = resolveAekRoot(env)
  const manifest = readAekManifest(container)
  if (manifest && (manifest.slots.aek === abs || manifest.slots.next === abs)) return true
  if (findManifestFor(abs)) return true
  if (abs === join(container, AEK_DEFAULT_SLOT_DIRNAME) || abs === join(container, 'next')) return true
  if (abs.startsWith(join(container, 'lanes') + sep)) return true
  return false
}

/**
 * Data-root values already reported to the operator by
 * {@link resolveAekHomeStrict}; repeated identical values warn only once.
 * @type {Set<string>}
 */
const strictIgnoredValues = new Set()

/**
 * `resolveAekHome` with a foreign-root check: an `AEK_HOME` value is honored
 * ONLY when {@link isAekSlotRoot} accepts it. Anything else — a directory of
 * an unrelated project (`$PWD/.aekws-home`), a typo, a copied-over value from
 * another machine — is ignored with a one-time warning, and the container's
 * manifest default slot is used instead.
 *
 * Use this for data that MUST stay in the slot (`aekHomePath`'s strict twin
 * below), where scattering a second empty data root into a random directory
 * is worse than a wrong-but-visible default. Launcher-pinned values are
 * always slot roots, so normal host / slot launches never see the warning.
 * @param {Record<string, string | undefined>} [env] - environment override.
 * @returns {string} an absolute path to the AEK data root.
 */
export function resolveAekHomeStrict(env = process.env) {
  const root = resolveAekRoot(env)
  const fallback = readAekManifest(root)?.slots.aek ?? join(root, AEK_DEFAULT_SLOT_DIRNAME)
  const configured = (env[AEK_HOME_ENV] || '').trim()
  if (configured) {
    const resolved = normalizeAekHomeEnvValue(configured)
    if (resolved !== root && isAekSlotRoot(resolved, env)) return resolved
    if (resolved !== root && !strictIgnoredValues.has(configured)) {
      strictIgnoredValues.add(configured)
      console.error(
        `[aek] ignoring AEK_HOME="${configured}": not a declared AEK slot; using ${fallback} instead`
        + ' (data folders such as websearch/ stay in the slot home, never in that directory)',
      )
    }
    // `resolved === root`: the degenerate container-root case — fall through
    // silently, exactly like resolveAekHome().
  }
  return fallback
}

/**
 * `aekHomePath` on the STRICT root: manifest-aware folder resolution under
 * {@link resolveAekHomeStrict}, so renamed data folders (`dirs` table) are
 * followed AND foreign `AEK_HOME` values can never scatter data into the
 * caller's working directory.
 * @param {...string} segments - path segments below the data root.
 * @returns {string} an absolute path inside the AEK data root.
 */
export function strictAekHomePath(...segments) {
  const home = resolveAekHomeStrict()
  if (segments.length === 0) return home
  const [first, ...rest] = segments
  if (typeof first === 'string' && /^[A-Za-z0-9._-]+$/u.test(first)) {
    const manifest = manifestFor(home)
    if (manifest) return join(resolveDir(manifest.dirs, home, first), ...rest)
  }
  return join(home, ...segments)
}

/**
 * Resolve the data root of a slot named by its manifest slot key.
 *
 * Lives here (not in `slots.mjs`) so `resolveAekHome()` can answer without the
 * slot table and without a circular import.
 * @param {'aek' | 'next'} slot - manifest slot key.
 * @param {Record<string, string | undefined>} [env] - environment override.
 * @returns {string} the absolute data root of that slot.
 */
export function resolveDefaultSlotHome(slot, env = process.env) {
  const root = resolveAekRoot(env)
  const manifest = readAekManifest(root)
  if (manifest) return manifest.slots[slot]
  return join(root, slot === 'next' ? 'next' : AEK_DEFAULT_SLOT_DIRNAME)
}

/**
 * Join path segments under the resolved data root.
 *
 * The FIRST segment is looked up in the manifest `dirs` table, so
 * `aekHomePath('websearch', 'providers.yml')` follows a renamed or relocated
 * `websearch` folder automatically. This is what makes every existing call site
 * manifest-aware without being rewritten.
 * @param {...string} segments - path segments below the data root.
 * @returns {string} an absolute path inside the AEK data root.
 */
export function aekHomePath(...segments) {
  const home = resolveAekHome()
  if (segments.length === 0) return home
  const [first, ...rest] = segments
  if (typeof first === 'string' && /^[A-Za-z0-9._-]+$/u.test(first)) {
    const manifest = manifestFor(home)
    if (manifest) return join(resolveDir(manifest.dirs, home, first), ...rest)
  }
  return join(home, ...segments)
}

/**
 * Absolute path of the container's backups directory.
 * @param {...string} segments - extra segments inside it.
 * @returns {string} for example `<container>/backups`.
 */
export function aekBackupsPath(...segments) {
  const backups = manifestFor(resolveAekHome())?.backups ?? join(resolveAekRoot(), DEFAULT_BACKUPS_DIR)
  return segments.length === 0 ? backups : join(backups, ...segments)
}

/**
 * Pin the root variables. The pin is unconditional: an inherited `DSH_HOME`
 * (for example the outer DSH product's home, when AEK runs inside a
 * coding-agent session) must not leak into spawned children, because children'
 * native runtimes would then read the foreign home. An operator who wants a
 * custom data root sets `AEK_HOME`; that value wins and is what gets pinned.
 * `AEK_ROOT` is pinned alongside it so a child can still address the SIBLING
 * slot instead of guessing from its own path. Returns the root applied.
 * @param {Record<string, string | undefined>} [env] - environment override.
 * @returns {string} the resolved data root.
 */
export function applyAekHomeEnvironment(env = process.env) {
  const home = resolveAekHome(env)
  const root = env[AEK_ROOT_ENV]?.trim() ? normalizeAekHomeEnvValue(env[AEK_ROOT_ENV]) : resolveAekRoot(env)
  env[AEK_ROOT_ENV] = root
  env[AEK_HOME_ENV] = home
  env[DSH_HOME_ENV] = home
  return home
}
