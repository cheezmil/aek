/**
 * `ctx.translate` — the in-process host service for LLM translation.
 *
 * Host face of the aekqp `llm-translate` page. The SPA (served by the
 * sibling `@cheezmil/aek-quick-prompt` package at `/ui/quick-prompt`) posts
 * text to `POST /api/aek/translate/translate`; this service +
 * `routes.ts` run the provider call host-side so the user's API keys never
 * reach a browser.
 *
 * It extends the cordis `Service` so it self-registers on the context and
 * auto-disposes with the owning fiber (same shape as
 * `@cheezmil/aek-prompt-manager`'s `PromptManagerService` and
 * `@cheezmil/aek-quick-prompt`'s `QuickPromptService`).
 *
 * @module @cheezmil/aek-translate/service
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import { LlmTranslateStore, type LlmSeedReport } from './store.js'
import {
  resolveModelList,
  translateText,
  type LlmConfigDoc,
  type LlmModelResolved,
  type TranslateOptions,
  type TranslateResult,
} from './engine.js'

/**
 * The LLM translate host service. Registered as `ctx.translate`.
 */
export class LlmTranslateService extends Service {
  /** The `config-llm.json5` access bound to the shared quick-prompt data root. */
  readonly store: LlmTranslateStore
  /** Reserved for future host-resolved plugin config (v1: empty object). */
  #config: object

  /**
   * @param ctx - the host plugin context.
   * @param config - the host-resolved plugin config (v1: empty object).
   * @param dataRoot - override the data root (tests); defaults to the
   *   shared slot quick-prompt dir.
   */
  constructor(ctx: Context, config: object, dataRoot?: string) {
    // Registers itself as `ctx.translate` and auto-disposes with the fiber.
    super(ctx, 'translate')
    this.#config = config
    this.store = new LlmTranslateStore(dataRoot)
  }

  /** The live-resolved plugin config (v1: the empty object). */
  get config(): object {
    return this.#config
  }

  // ---------- meta ----------

  /** The absolute data root this service is bound to. */
  dataRoot(): string {
    return this.store.dataRoot
  }

  /** First-run seeding: create dir + empty `config-llm.json5` (never overwrite). */
  ensureSeeded(): LlmSeedReport {
    return this.store.ensureSeeded()
  }

  // ---------- llm config (config-llm.json5, SENSITIVE) ----------

  /** The live LLM backend config (empty shape when missing/corrupt). */
  getLlmConfig(): LlmConfigDoc {
    return this.store.llmConfigOrEmpty()
  }

  /** Replace and persist the LLM backend config. */
  setLlmConfig(doc: LlmConfigDoc): LlmConfigDoc {
    return this.store.setLlmConfig(doc)
  }

  /** The request-ready model list (flattened + validated). */
  models(): LlmModelResolved[] {
    return resolveModelList(this.store.llmConfigOrEmpty())
  }

  // ---------- translation ----------

  /**
   * Translate `sourceText` with the resolved `model`, running the aekqp
   * pipeline host-side (chunk → normal attempt → literal retry on
   * expansion-like output → join).
   */
  translate(sourceText: string, options: TranslateOptions, signal?: AbortSignal): Promise<TranslateResult> {
    return translateText(sourceText, options, signal)
  }
}
