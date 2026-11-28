/**
 * `@cheezmil/aek-translate` — host face of the aekqp LLM translate page.
 *
 * Fills the LLM-call half of the translation workflow: the SPA (served by
 * `@cheezmil/aek-quick-prompt` at `/ui/quick-prompt`) posts text to
 * `POST /api/aek/translate/translate`; this package runs the
 * OpenAI-compatible request HOST-SIDE so the user's API keys never reach a
 * browser. The engine is a faithful port of the aekqp page logic:
 *   - OpenAI-compatible chat completion (sentinel system prompt);
 *   - sentinel parsing with JSON fallback + noise stripping;
 *   - "looks like an expansion, not a translation" retry with a stricter
 *     literal prompt;
 *   - chunking over `maxLocalInputTokens`.
 *
 * Data layout (shared with `@cheezmil/aek-quick-prompt`, both under the
 * slot `quick-prompt` data root resolved via `@cheezmil/coraek/home`):
 *   - `config-llm.yml`   — LLM backend config (SENSITIVE: API keys; host-side only)
 *   - `config.yaml`      — the quick-prompt config (owned by the other package)
 *
 * A2 + `private: true`: completely local use, excluded from every npm /
 * release publish path. Changing A1 <-> A2 requires the user's explicit
 * permission (`scripts/aek/plugin-class.mjs`).
 *
 * @module @cheezmil/aek-translate
 */

import type { Context } from '@deepseek-ai/cordis'
import { LlmTranslateService } from './service.js'
import { registerLlmTranslateApi } from './routes.js'

/** Stable Coraek plugin name. */
export const name = 'aek-translate'

/**
 * `webServer` is read structurally inside `routes.ts` (headless → no-op),
 * so the inject list stays empty like the other host services.
 */
export const inject: string[] = ['webServer']

/** No Config export: the plugin has no host config schema; all data lives in the slot root. */

/**
 * Register `ctx.translate` + the `/api/aek/translate` routes.
 * @param ctx - the host plugin context.
 * @param config - the host-resolved plugin config (v1: empty).
 */
export function apply(ctx: Context, config: object = {}): void {
  const service = new LlmTranslateService(ctx, config)
  service.ensureSeeded()
  registerLlmTranslateApi(ctx, service)
}

/** Re-exported for host code, the CLI and tests. */
export { LlmTranslateService } from './service.js'
export { LlmTranslateStore } from './store.js'
export {
  registerLlmTranslateApi,
  TRANSLATE_API_PREFIX,
  TRANSLATE_PROTOCOL,
} from './routes.js'
export {
  resolveModelList,
  splitTextByLimit,
  translateText,
  parseTranslateResult,
  parseMarkedSections,
  extractFirstJsonObject,
  stripLlmNoise,
  looksLikeExpansionInsteadOfTranslation,
  LlmTranslateError,
  LLM_CONFIG_SEED_COMMENT,
  LLM_REQUEST_TIMEOUT_MS,
  type LlmModelResolved,
  type LlmConfigDoc,
  type TranslateResult,
  type TranslateOptions,
} from './engine.js'
