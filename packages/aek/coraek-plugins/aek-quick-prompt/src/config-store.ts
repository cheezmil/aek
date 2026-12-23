/**
 * The live quick-prompt config + prompt file operations, bound to one data
 * root.
 *
 * The `config.json5` document is disk-backed on EVERY access (read on get,
 * read-merge-write on set). This is deliberate: two independent packages
 * (`aek-quick-prompt` and `aek-translate`) both read and write the same
 * `config.json5` under the shared `quick-prompt` data root, and neither keeps
 * a long-lived in-memory copy that the other would silently overwrite. The
 * files are small (settings + a few KB of prompts), so per-access I/O is
 * cheap and keeps every caller consistent.
 *
 * @module @cheezmil/aek-quick-prompt/config-store
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import JSON5 from 'json5'
import { parse } from 'yaml'
import {
  DEFAULT_QUICK_PROMPT_CONFIG,
  LLM_CONFIG_SEED_COMMENT,
  type LlmConfig,
  type QuickPromptConfig,
} from './defaults.js'
import { resolvePromptPath } from './paths.js'

/** Result of one seeding pass (reported by the `/meta` route). */
export interface SeedReport {
  createdConfig: boolean
  createdLlmConfig: boolean
  createdDirs: string[]
  /**
   * BQ33-4: when the container manifest redirects `quick-prompt` into a
   * versioned subdir (`…/quick-prompt/v1`), a `config.json5` left in the
   * PARENT dir is no longer read by any live code — edits there silently
   * do nothing. Set when such a legacy file exists, so the host can warn.
   */
  legacyConfigPath?: string
}

export class QuickPromptConfigStore {
  readonly dataRoot: string
  readonly #configPath: string
  readonly #llmConfigPath: string

  /**
   * @param dataRoot - the quick-prompt data root (absolute).
   * @param initial - when set, used as the merge base for reads until the
   *   file exists (tests / first-run seeding); never written on its own.
   */
  constructor(
    dataRoot: string,
    /** @internal test/seed base — see {@link QuickPromptConfigStore}. */ private readonly initial?: QuickPromptConfig,
  ) {
    this.dataRoot = dataRoot
    this.#configPath = join(dataRoot, 'config.json5')
    this.#llmConfigPath = join(dataRoot, 'config-llm.json5')
  }

  /** Pre-JSON5 twins (migrated on first read / unlinked on write). */
  readonly #legacyConfigPath = () => join(dirname(this.#configPath), 'config.yaml')
  readonly #legacyLlmConfigPath = () => join(dirname(this.#llmConfigPath), 'config-llm.yml')

  /** Create missing dirs + files without touching existing user data. */
  ensureSeeded(): SeedReport {
    mkdirSync(this.dataRoot, { recursive: true })
    const report: SeedReport = { createdConfig: false, createdLlmConfig: false, createdDirs: [] }
    const dirs = ['pages/quick-prompt-in-any-program/md', 'prompts']
    for (const dir of dirs) {
      mkdirSync(join(this.dataRoot, dir), { recursive: true })
      report.createdDirs.push(dir)
    }
    if (!existsSync(this.#configPath)) {
      this.#writeConfig(this.#configOrDefault())
      report.createdConfig = true
    }
    if (!existsSync(this.#llmConfigPath)) {
      this.#writeLlmConfig({ defaultModelId: '', models: [] })
      report.createdLlmConfig = true
    }
    // BQ33-4: surface a pre-migration config trap (only in the versioned
    // layout, `…/quick-prompt/vN` — never in a plain data root). A config left
    // in the PARENT dir is no longer read by any live code.
    if (/^v\d+$/.test(basename(this.dataRoot))) {
      for (const orphan of ['config.json5', 'config.yaml']) {
        const legacy = join(dirname(this.dataRoot), orphan)
        if (existsSync(legacy)) { report.legacyConfigPath = legacy; break }
      }
    }
    return report
  }

  /**
   * The current config document: read fresh from disk, merged over the
   * shipping defaults. Never a stale in-memory copy.
   */
  get config(): QuickPromptConfig {
    return this.#configOrDefault()
  }

  /**
   * Merge a patch over the on-disk document and persist (aekqp `set-config`).
   * Reads the file, merges, writes — so concurrent writers from the sibling
   * llm-translate package are never clobbered with a stale base.
   * @returns the merged document that was written.
   */
  set(patch: Partial<QuickPromptConfig>): QuickPromptConfig {
    const merged: QuickPromptConfig = { ...this.#configOrDefault(), ...patch }
    this.#writeConfig(merged)
    return merged
  }

  // ---------- prompt files (read / write / delete, aekqp semantics) ----------

  /**
   * Read a prompt file. Relative paths stay inside the data root; absolute
   * user paths pass through. @returns the text, or null when missing.
   */
  readPromptFile(targetPath: string): string | null {
    const resolved = resolvePromptPath(targetPath, this.dataRoot)
    if (!existsSync(resolved)) return null
    return readFileSync(resolved, 'utf8')
  }

  /**
   * Write a prompt file (creates parent dirs). Relative paths stay inside the
   * data root; absolute user paths pass through.
   */
  writePromptFile(targetPath: string, content: string): boolean {
    const resolved = resolvePromptPath(targetPath, this.dataRoot)
    mkdirSync(dirname(resolved), { recursive: true })
    writeFileSync(resolved, content, 'utf8')
    return true
  }

  /** Delete a prompt file. Missing file → false, error-free. */
  deletePromptFile(targetPath: string): boolean {
    const resolved = resolvePromptPath(targetPath, this.dataRoot)
    if (!existsSync(resolved)) return false
    rmSync(resolved)
    return true
  }

  /** List the `.md` files directly under a data-root-relative dir. */
  listPromptDir(targetPath: string): { exists: boolean; files: string[] } {
    const resolved = resolvePromptPath(targetPath, this.dataRoot)
    if (!existsSync(resolved)) return { exists: false, files: [] }
    try {
      const files = readdirSync(resolved).filter(name => name.endsWith('.md')).sort()
      return { exists: true, files }
    } catch {
      return { exists: true, files: [] }
    }
  }

  /**
   * The next numbered prompt filename `N.md` under a data-root-relative dir
   * (aekqp get-next-prompt-filename): a plain number, or a
   * `YYYYMMDD_HHMMSS.md` timestamp name when `tsName` is set.
   */
  nextPromptFilename(dirPath: string, tsName: boolean): string {
    if (tsName) {
      const now = new Date()
      const pad = (n: number) => String(n).padStart(2, '0')
      return join(dirPath, `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.md`)
    }
    const files = this.listPromptDir(dirPath).files ?? []
    let max = 0
    for (const name of files) {
      const match = /^(\d+)\.md$/u.exec(name)
      if (match) max = Math.max(max, Number(match[1]))
    }
    return join(dirPath, `${max + 1}.md`)
  }

  /** The newest numbered prompt filename in a dir (aekqp get-latest-filename). */
  latestPromptFilename(dirPath: string): string | null {
    const files = this.listPromptDir(dirPath).files ?? []
    if (files.length === 0) return null
    let best = files[0]
    let bestNum = 0
    for (const name of files) {
      const match = /^(\d+)\.md$/u.exec(name)
      if (match && Number(match[1]) > bestNum) {
        bestNum = Number(match[1])
        best = name
      }
    }
    return best
  }

  // ---------- llm config (config-llm.json5) ----------

  /**
   * The live LLM backend config. Missing / corrupt file → the empty shipping
   * shape (no keys). SENSITIVE: contains user API keys — served host-side
   * only, never committed to this repository.
   */
  llmConfigOrEmpty(): LlmConfig {
    try {
      if (existsSync(this.#llmConfigPath)) {
        const parsed: unknown = JSON5.parse(readFileSync(this.#llmConfigPath, 'utf8'))
        if (parsed === null || parsed === undefined || typeof parsed !== 'object') return {}
        return parsed as LlmConfig
      }
      const legacy = this.#legacyLlmConfigPath()
      if (existsSync(legacy)) {
        const parsed: unknown = parse(readFileSync(legacy, 'utf8'))
        if (parsed === null || parsed === undefined || typeof parsed !== 'object') return {}
        return parsed as LlmConfig
      }
      return {}
    } catch {
      return {}
    }
  }

  /** Replace the LLM backend config and persist. */
  setLlmConfig(doc: LlmConfig): LlmConfig {
    this.#writeLlmConfig(doc)
    return doc
  }

  /** Seed text for a fresh `config-llm.json5` (structure + shape comments). */
  static llmConfigSeedText(): string {
    return LLM_CONFIG_SEED_COMMENT + JSON.stringify({ defaultModelId: '', models: [] }) + '\n'
  }

  // ---------- internals ----------

  /**
   * Read the current document from disk, merged over the defaults (and, when
   * no file exists yet, over the `initial` seed base supplied at construction
   * for first-run / tests). A missing or corrupt file degrades to the base
   * rather than throwing. A pre-JSON5 `config.json5` twin is honored on the
   * read path.
   */
  #configOrDefault(): QuickPromptConfig {
    const base = this.initial !== undefined ? this.initial : { ...DEFAULT_QUICK_PROMPT_CONFIG }
    try {
      if (existsSync(this.#configPath)) {
        const parsed: unknown = JSON5.parse(readFileSync(this.#configPath, 'utf8'))
        const doc =
          parsed === null || parsed === undefined || typeof parsed !== 'object'
            ? {}
            : (parsed as QuickPromptConfig)
        return { ...DEFAULT_QUICK_PROMPT_CONFIG, ...doc }
      }
      const legacy = this.#legacyConfigPath()
      if (existsSync(legacy)) {
        const parsed: unknown = parse(readFileSync(legacy, 'utf8'))
        const doc =
          parsed === null || parsed === undefined || typeof parsed !== 'object'
            ? {}
            : (parsed as QuickPromptConfig)
        return { ...DEFAULT_QUICK_PROMPT_CONFIG, ...doc }
      }
      return { ...base }
    } catch {
      return { ...base }
    }
  }

  #writeConfig(doc: QuickPromptConfig): void {
    mkdirSync(dirname(this.#configPath), { recursive: true })
    writeFileSync(this.#configPath, JSON.stringify(doc, null, 2) + '\n', 'utf8')
    try {
      const legacy = this.#legacyConfigPath()
      if (existsSync(legacy)) unlinkSync(legacy)
    } catch {
      // best effort: the .json5 store is the truth now
    }
  }

  #writeLlmConfig(doc: LlmConfig): void {
    mkdirSync(dirname(this.#llmConfigPath), { recursive: true })
    writeFileSync(this.#llmConfigPath, LLM_CONFIG_SEED_COMMENT + JSON.stringify(doc, null, 2) + '\n', 'utf8')
    try {
      const legacy = this.#legacyLlmConfigPath()
      if (existsSync(legacy)) unlinkSync(legacy)
    } catch {
      // best effort: the .json5 store is the truth now
    }
  }
}
