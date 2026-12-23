/**
 * The `config-llm.json5` store for the shared quick-prompt data root.
 *
 * Stateless on purpose: every read goes to disk. Both `aek-quick-prompt`
 * (which also seeds the file) and this package share the same data root, so
 * neither keeps a long-lived in-memory copy that the other would clobber.
 *
 * SENSITIVE: this file holds the user's LLM API keys. It is only ever read
 * or written on the host, resolved through `@cheezmil/coraek/home` (no
 * hardcoded paths), and never committed to the repository.
 *
 * @module @cheezmil/aek-translate/store
 */

import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import JSON5 from 'json5'
import { parse } from 'yaml'
import { aekHomePath } from '@cheezmil/coraek/home'
import { LLM_CONFIG_SEED_COMMENT, type LlmConfigDoc } from './engine.js'

/** Result of one seeding pass. */
export interface LlmSeedReport {
  createdLlmConfig: boolean
  createdDirs: string[]
}

/**
 * The `config-llm.json5` access bound to one data root.
 */
export class LlmTranslateStore {
  readonly dataRoot: string
  readonly #llmConfigPath: string

  /**
   * @param dataRoot - the shared quick-prompt data root (absolute). Defaults
   *   to `aekHomePath('quick-prompt')` (slot + manifest aware).
   */
  constructor(dataRoot?: string) {
    this.dataRoot = dataRoot ?? aekHomePath('quick-prompt')
    this.#llmConfigPath = join(this.dataRoot, 'config-llm.json5')
  }

  /** Pre-JSON5 twin of the LLM config (migrated on first read, then unlinked). */
  #legacyLlmConfigPath(): string {
    return join(this.dataRoot, 'config-llm.yml')
  }

  /** Create the data root + an empty `config-llm.json5` when missing. */
  ensureSeeded(): LlmSeedReport {
    mkdirSync(this.dataRoot, { recursive: true })
    const report: LlmSeedReport = { createdLlmConfig: false, createdDirs: [this.dataRoot] }
    if (!existsSync(this.#llmConfigPath)) {
      this.#writeLlmConfig({ defaultModelId: '', models: [] })
      report.createdLlmConfig = true
    }
    return report
  }

  /**
   * The live LLM backend config. Missing / corrupt file → the empty shape
   * (no keys, no models) rather than throwing. A pre-JSON5 `config-llm.yml`
   * twin is honored on the read path.
   */
  llmConfigOrEmpty(): LlmConfigDoc {
    try {
      if (existsSync(this.#llmConfigPath)) {
        const parsed: unknown = JSON5.parse(readFileSync(this.#llmConfigPath, 'utf8'))
        if (parsed === null || parsed === undefined || typeof parsed !== 'object') return {}
        return parsed as LlmConfigDoc
      }
      const legacy = this.#legacyLlmConfigPath()
      if (existsSync(legacy)) {
        const parsed: unknown = parse(readFileSync(legacy, 'utf8'))
        if (parsed === null || parsed === undefined || typeof parsed !== 'object') return {}
        return parsed as LlmConfigDoc
      }
      return {}
    } catch {
      return {}
    }
  }

  /** Replace and persist the LLM backend config. */
  setLlmConfig(doc: LlmConfigDoc): LlmConfigDoc {
    this.#writeLlmConfig(doc)
    return doc
  }

  #writeLlmConfig(doc: LlmConfigDoc): void {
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
