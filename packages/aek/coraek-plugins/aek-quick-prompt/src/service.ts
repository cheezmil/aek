/**
 * `ctx.quickPrompt` — the in-process host service for the quick-prompt data.
 *
 * This is the host face of the aekqp quick-prompt/translate/settings pages:
 * the SPA (served at `/ui/quick-prompt`, see the plugin root README) and the
 * desktop aux-window talk to the host over the REST routes in `routes.ts`,
 * which drive this service. The service owns:
 *   - the slot data root (`aekHomePath('quick-prompt')`, manifest-aware);
 *   - the live `config.json5` document + prompt file operations (the aekqp
 *     `get-config` / `set-config` / `read-file` / `write-file` IPC surface,
 *     minus the out-of-scope diagram/text-expansion/espanso handlers);
 *   - the `config-llm.json5` LLM backend config (SENSITIVE — host-side only).
 *
 * It extends the cordis `Service` so it self-registers on the context and
 * auto-disposes with the owning fiber (same shape as
 * `@cheezmil/aek-prompt-manager`'s `PromptManagerService`).
 *
 * @module @cheezmil/aek-quick-prompt/service
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import { QuickPromptConfigStore, type SeedReport } from './config-store.js'
import type { LlmConfig, QuickPromptConfig } from './defaults.js'
import { quickPromptDataRoot } from './paths.js'

/**
 * The quick-prompt host service. Registered as `ctx.quickPrompt`.
 */
export class QuickPromptService extends Service {
  /** The live config + file store for this slot's data root. */
  readonly store: QuickPromptConfigStore
  /** Reserved for future host-resolved plugin config (v1: empty). */
  #config: object

  /**
   * @param ctx - the host plugin context.
   * @param config - the host-resolved plugin config (v1: empty object).
   * @param dataRoot - override the data root (tests); defaults to the slot
   *   quick-prompt dir via `aekHomePath('quick-prompt')`.
   */
  constructor(ctx: Context, config: object, dataRoot?: string) {
    // Registers itself as `ctx.quickPrompt` and auto-disposes with the fiber.
    super(ctx, 'quickPrompt')
    this.#config = config
    this.store = new QuickPromptConfigStore(dataRoot ?? quickPromptDataRoot())
  }

  /** The live-resolved plugin config (v1: the empty object). */
  get config(): object {
    return this.#config
  }

  // ---------- meta ----------

  /** The absolute data root of the active slot. */
  dataRoot(): string {
    return this.store.dataRoot
  }

  /** First-run seeding: create dirs + files without overwriting user data. */
  ensureSeeded(): SeedReport {
    return this.store.ensureSeeded()
  }

  // ---------- config (aekqp get-config / set-config) ----------

  /** The live config document. */
  getConfig(): QuickPromptConfig {
    return this.store.config
  }

  /** Merge a patch over the live document and persist (aekqp set-config). */
  setConfig(patch: Partial<QuickPromptConfig>): QuickPromptConfig {
    return this.store.set(patch)
  }

  // ---------- prompt files (aekqp read/write/delete-file) ----------

  /** Read a prompt file (null when missing). */
  readPromptFile(targetPath: string): string | null {
    return this.store.readPromptFile(targetPath)
  }

  /** Write a prompt file. */
  writePromptFile(targetPath: string, content: string): boolean {
    return this.store.writePromptFile(targetPath, content)
  }

  /** Delete a prompt file (false when missing). */
  deletePromptFile(targetPath: string): boolean {
    return this.store.deletePromptFile(targetPath)
  }

  /** List the `.md` files of a data-root-relative dir. */
  listPromptDir(targetPath: string): { exists: boolean; files: string[] } {
    return this.store.listPromptDir(targetPath)
  }

  /** The next numbered (or timestamped) prompt filename in a dir. */
  nextPromptFilename(dirPath: string, tsName: boolean): string {
    return this.store.nextPromptFilename(dirPath, tsName)
  }

  /** The newest numbered prompt filename in a dir (null when empty). */
  latestPromptFilename(dirPath: string): string | null {
    return this.store.latestPromptFilename(dirPath)
  }

  // ---------- llm config (config-llm.json5, SENSITIVE) ----------

  /** The live LLM backend config (empty shape when missing/corrupt). */
  getLlmConfig(): LlmConfig {
    return this.store.llmConfigOrEmpty()
  }

  /** Replace and persist the LLM backend config. */
  setLlmConfig(doc: LlmConfig): LlmConfig {
    return this.store.setLlmConfig(doc)
  }
}
