/**
 * The translation engine — a faithful host-side port of the aekqp
 * `llm-translate` page logic (pages/llm-translate/index.vue L414-1022).
 *
 * Runs entirely in the host (node runtime): the user's LLM API keys and the
 * provider traffic never touch a browser. The SPA (served by the sibling
 * `@cheezmil/aek-quick-prompt` package) only sees the parsed result.
 *
 * Ported behavior (kept 1:1 with the page):
 *   - OpenAI-compatible chat completion against `config-llm.json5` models;
 *   - sentinel system prompt (`<<<TRANSLATION>>>` / `<<<PHONETIC>>>` /
 *     `<<<END>>>`) with JSON fallback + noise stripping;
 *   - "looks like an expansion, not a translation" detection → retry with
 *     the stricter literal prompt;
 *   - chunking over `maxLocalInputTokens`.
 *
 * No Cordis import here: this module is shared with the `aekt` CLI and
 * the unit tests, which must stay runtime-agnostic.
 *
 * @module @cheezmil/aek-translate/engine
 */

/**
 * Seed banner written to a freshly created `config-llm.json5` (data dir only,
 * never the repo). All values stay empty: this template carries no API key,
 * no base URL and no model — the user fills in their own backends.
 */
export const LLM_CONFIG_SEED_COMMENT = `// LLM backends for the aek LLM translate tool (aekt).
// This file is SENSITIVE: it may contain provider API keys.
// It lives in your per-user data directory, never in the repository.
//
// Each model needs at least:
//   - model: the provider model id (e.g. "gpt-4o-mini")
//   - baseUrl: the OpenAI-compatible chat-completions endpoint
//   - apiKey:  your provider key (or omit when the endpoint is keyless)
//
// Fields:
//   id / name / vendor          optional labels
//   maxLocalInputTokens        chunk the source text into pieces of this many
//                              characters (0 = no chunking)
//   maxOutputTokens / temperature   forwarded to the provider when > 0 / numeric
//
// Example (fill in your own values):
//   "models": [
//     { "id": "my-model", "name": "My model", "model": "gpt-4o-mini",
//       "baseUrl": "https://api.example.com/v1/chat/completions", "apiKey": "sk-..." }
//   ]
//
`

/** A model entry as it appears in `config-llm.json5` (root doc or models[] item). */
export interface LlmConfigDoc {
  defaultModelId?: string
  id?: string
  name?: string
  baseUrl?: string
  apiKey?: string
  vendor?: string
  disableThinking?: boolean
  model?: string
  maxLocalInputTokens?: number
  maxInputTokens?: number
  max_input_tokens?: number
  maxOutputTokens?: number
  max_tokens?: number
  max_output_tokens?: number
  temperature?: number
  models?: LlmConfigDoc[]
}

/** A resolved, request-ready model (flattened from the yaml doc). */
export interface LlmModelResolved {
  id: string
  name: string
  vendor: string | undefined
  disableThinking: boolean
  baseUrl: string
  apiKey: string
  model: string
  maxLocalInputTokens: number
  maxOutputTokens: number | undefined
  temperature: number | undefined
}

/** The request options the page's "request options" panel maps to. */
export interface LlmRequestOptions {
  maxOutputTokens: number
  temperature: number
}

/** Everything `translateText` needs for one translation run. */
export interface TranslateOptions {
  /** The resolved model to call (must carry `baseUrl` + `model`). */
  model: LlmModelResolved
  /** Source language label; 'auto' becomes 'auto-detected language'. */
  from?: string
  /** Target language label (page default: 'English'). */
  to?: string
  /** Defaults to `{ maxOutputTokens: 0, temperature: 0.3 }`. */
  requestOptions?: LlmRequestOptions
  /** 0 / undefined = no chunking (page default: model.maxLocalInputTokens ?? 0). */
  localInputLimit?: number
}

/** The host-side result of one translation run. */
export interface TranslateResult {
  translation: string
  phonetic: string
  /** The raw provider output of the attempt that won (for debugging). */
  raw: string
  /** The model id that produced the result. */
  model: string
  /** How many provider calls were made (retries included). */
  attempts: number
}

/** Engine-level error carrying a machine-readable code for the REST layer. */
export class LlmTranslateError extends Error {
  readonly code:
    | 'no-api-key'
    | 'llm-timeout'
    | 'llm-error'
    | 'model-not-found'
    | 'llm-config-missing'

  constructor(code: LlmTranslateError['code'], message: string) {
    super(message)
    this.name = 'LlmTranslateError'
    this.code = code
  }
}

// ---------- model resolution (ported from resolveModelList) ----------

/**
 * Flatten a `config-llm.json5` document into a request-ready model list.
 * Same fallback/alias semantics as the aekqp page: per-model fields fall
 * back to root-level fields; items without both `baseUrl` and `model` are
 * dropped. A root-only `baseUrl` + `model` yields a single 'default' entry.
 */
export function resolveModelList(data: LlmConfigDoc | null | undefined): LlmModelResolved[] {
  if (!data) return []
  const rootBaseUrl = data.baseUrl
  const rootApiKey = data.apiKey ?? ''
  const rootLocalLimit = data.maxLocalInputTokens ?? data.maxInputTokens ?? data.max_input_tokens ?? 0
  const rootVendor = data.vendor
  const rootDisableThinking = Boolean(data.disableThinking)

  if (Array.isArray(data.models)) {
    return data.models
      .map((item, index) => ({
        id: item.id || item.name || `model-${index}`,
        name: item.name || item.model || `模型 ${index + 1}`,
        vendor: item.vendor ?? rootVendor,
        disableThinking: Boolean(item.disableThinking ?? rootDisableThinking),
        baseUrl: item.baseUrl || rootBaseUrl,
        apiKey: item.apiKey ?? rootApiKey,
        model: item.model,
        maxLocalInputTokens:
          item.maxLocalInputTokens ?? item.maxInputTokens ?? item.max_input_tokens ?? rootLocalLimit,
        maxOutputTokens: item.maxOutputTokens ?? item.max_tokens ?? item.max_output_tokens,
        temperature: item.temperature,
      }))
      .filter((item): item is LlmModelResolved => Boolean(item.baseUrl && item.model))
  }

  if (data.baseUrl && data.model) {
    return [
      {
        id: data.id || 'default',
        name: data.name || data.model,
        vendor: data.vendor,
        disableThinking: Boolean(data.disableThinking),
        baseUrl: data.baseUrl,
        apiKey: data.apiKey ?? '',
        model: data.model,
        maxLocalInputTokens: data.maxLocalInputTokens ?? data.maxInputTokens ?? data.max_input_tokens ?? 0,
        maxOutputTokens: data.maxOutputTokens ?? data.max_tokens ?? data.max_output_tokens,
        temperature: data.temperature,
      },
    ]
  }

  return []
}

// ---------- text utilities (ported verbatim) ----------

/** Split `text` into `limit`-character chunks; `limit <= 0` → one chunk. */
export function splitTextByLimit(text: string, limit: number): string[] {
  if (limit <= 0 || text.length <= limit) return [text]
  const chunks: string[] = []
  for (let i = 0; i < text.length; i += limit) {
    chunks.push(text.slice(i, i + limit))
  }
  return chunks
}

/**
 * Remove common "wrappers" and thinking blocks so parsing stays stable
 * (page `stripLlmNoise`: code fences first, then `think` blocks).
 */
export function stripLlmNoise(text: string): string {
  const stripCodeFences = (input: string): string =>
    input.replace(/```(?:json)?\s*|\s*```/gi, '').trim()
  const stripThinkingBlocks = (input: string): string =>
    input
      .replace(/<think[\s\S]*?<\/think>/gi, '')
      .replace(/<\/?think>/gi, '')
      .trim()

  return stripThinkingBlocks(stripCodeFences(text ?? ''))
}

/**
 * Parse the sentinel sections `<<<TRANSLATION>>>` / `<<<PHONETIC>>>` /
 * `<<<END>>>` (null when the markers are not all present, in order).
 */
export function parseMarkedSections(
  text: string,
): { translation: string; phonetic: string } | null {
  const cleaned = stripLlmNoise(text)
  const translationTag = '<<<TRANSLATION>>>'
  const phoneticTag = '<<<PHONETIC>>>'
  const endTag = '<<<END>>>'

  const tIndex = cleaned.indexOf(translationTag)
  if (tIndex === -1) return null
  const pIndex = cleaned.indexOf(phoneticTag, tIndex + translationTag.length)
  if (pIndex === -1) return null
  const eIndex = cleaned.indexOf(endTag, pIndex + phoneticTag.length)
  if (eIndex === -1) return null

  const removeOneLeadingNewline = (s: string): string => s.replace(/^\r?\n/, '')
  const removeOneTrailingNewline = (s: string): string => s.replace(/\r?\n$/, '')

  const translationRaw = cleaned.slice(tIndex + translationTag.length, pIndex)
  const phoneticRaw = cleaned.slice(pIndex + phoneticTag.length, eIndex)

  return {
    translation: removeOneTrailingNewline(removeOneLeadingNewline(translationRaw)),
    phonetic: removeOneTrailingNewline(removeOneLeadingNewline(phoneticRaw)),
  }
}

/** Extract the first complete JSON object from noisy text (page semantics). */
export function extractFirstJsonObject(text: string): unknown {
  const cleaned = stripLlmNoise(text)

  // Try a full JSON parse first.
  try {
    return JSON.parse(cleaned)
  } catch {
    // fall through to the scanner below
  }

  const tryExtractJsonAt = (input: string, startIndex: number): string | null => {
    let depth = 0
    let inString = false
    let escaping = false

    for (let i = startIndex; i < input.length; i++) {
      const ch = input[i]
      if (inString) {
        if (escaping) {
          escaping = false
          continue
        }
        if (ch === '\\') {
          escaping = true
          continue
        }
        if (ch === '"') {
          inString = false
        }
        continue
      }
      if (ch === '"') {
        inString = true
        continue
      }
      if (ch === '{') {
        depth++
        continue
      }
      if (ch === '}') {
        depth--
        if (depth === 0) {
          return input.slice(startIndex, i + 1)
        }
        continue
      }
    }
    return null
  }

  for (
    let start = cleaned.indexOf('{');
    start !== -1;
    start = cleaned.indexOf('{', start + 1)
  ) {
    const candidate = tryExtractJsonAt(cleaned, start)
    if (!candidate) continue
    try {
      return JSON.parse(candidate)
    } catch {
      // keep scanning
    }
  }

  return null
}

/**
 * Parse a raw model output into `{ translation, phonetic }` with the
 * page's priority: sentinel sections → JSON object → cleaned raw text.
 */
export function parseTranslateResult(rawContent: string): {
  translation: string
  phonetic: string
} {
  const marked = parseMarkedSections(rawContent)
  if (marked) return { translation: marked.translation, phonetic: marked.phonetic }

  const parsedJson = extractFirstJsonObject(rawContent) as
    | { translation?: unknown; phonetic?: unknown }
    | null
  if (parsedJson) {
    const translation =
      typeof parsedJson.translation === 'string' ? parsedJson.translation : ''
    const phonetic = typeof parsedJson.phonetic === 'string' ? parsedJson.phonetic : ''
    if (translation.trim()) return { translation, phonetic }
  }

  return { translation: stripLlmNoise(rawContent), phonetic: '' }
}

// ---------- expansion detection (ported verbatim) ----------

/**
 * Detect "tutorial-like answers" instead of direct translations
 * (aekqp: 检测"回答/教程化"而非"翻译"的异常输出).
 */
export function looksLikeExpansionInsteadOfTranslation(
  source: string,
  translated: string,
): boolean {
  const src = (source ?? '').trim()
  const out = (translated ?? '').trim()
  if (!src || !out) return false

  const srcHasHeading = /(^|\n)#{1,6}\s+/.test(src)
  const outHasHeading = /(^|\n)#{1,6}\s+/.test(out)
  const srcHasBullets = /(^|\n)\s*[-*]\s+/.test(src)
  const outHasBullets = /(^|\n)\s*[-*]\s+/.test(out)

  // Input has no structured Markdown but output introduced it → explanation.
  if (!srcHasHeading && outHasHeading) return true
  if (!srcHasBullets && outHasBullets) return true

  const srcSingleLine = !src.includes('\n')
  const outLines = out.split(/\r?\n/).filter(l => l.trim().length > 0).length
  if (srcSingleLine && outLines >= 4) return true

  // Unreasonable length explosion for SHORT inputs (src <= 120 chars).
  const srcLen = src.length
  const outLen = out.length
  if (srcLen <= 120 && outLen > srcLen * 4 + 120) return true

  return false
}

// ---------- the LLM request ----------

/** Build the strict sentinel system prompt (aekqp `buildSystemPrompt` port). */
export function buildSystemPrompt(mode: 'normal' | 'literal'): string {
  const lines = [
    'You are a translation engine.',
    'Your job is ONLY to translate the input, not to answer it or give advice.',
    'Return plain text with exactly these three sections and nothing else:',
    '<<<TRANSLATION>>>',
    '<translated text>',
    '<<<PHONETIC>>>',
    '<phonetic text; may be empty>',
    '<<<END>>>',
    '',
    'Rules for the TRANSLATION section:',
    '- Preserve the input formatting exactly (YAML front matter, Markdown, blank lines, indentation, lists, code blocks).',
    '- Do NOT introduce headings, bullet lists, or code blocks unless they already exist in the input.',
    '- If the input is a single line, the translation must be a single line.',
    '- Translate only human-readable natural language.',
    '- Do NOT translate code blocks, inline code, URLs, file paths, identifiers, YAML keys.',
    '- Do NOT wrap the output in JSON and do not add commentary.',
    '- Never output <think> blocks or hidden reasoning.',
  ]

  if (mode === 'literal') {
    lines.push(
      '',
      'Extra strict mode:',
      '- Do a direct/literal translation. Do not expand into tutorials, steps, or explanations.',
      '- Keep the meaning and scope the same as the source.',
      '',
      'Example:',
      'Input: 用rsync备份和恢复',
      'Output:',
      '<<<TRANSLATION>>>',
      'Back up and restore using rsync',
      '<<<PHONETIC>>>',
      '',
      '<<<END>>>',
    )
  }

  return lines.join('\n')
}

/** Provider timeout for a single fetch (not the whole chunk batch). */
export const LLM_REQUEST_TIMEOUT_MS = 120_000

/**
 * Run the full translation pipeline host-side:
 * chunk → per-chunk normal attempt → literal retry when the output looks
 * like an expansion → join.
 *
 * @param sourceText - the text to translate (non-empty, pre-checked).
 * @param options - model + request options + limits.
 * @param signal - optional external abort (client disconnect).
 */
export async function translateText(
  sourceText: string,
  options: TranslateOptions,
  signal?: AbortSignal,
): Promise<TranslateResult> {
  const { model } = options
  if (!model.apiKey?.trim()) {
    throw new LlmTranslateError(
      'no-api-key',
      `model "${model.id}" has no apiKey; fill it in config-llm.json5 and retry.`,
    )
  }

  const from = options.from === 'auto' ? 'auto-detected language' : (options.from ?? 'auto-detected language')
  const to = options.to ?? 'English'
  const requestOptions: LlmRequestOptions = options.requestOptions ?? {
    maxOutputTokens: 0,
    temperature: 0.3,
  }
  const chunks = splitTextByLimit(sourceText, options.localInputLimit ?? 0)

  let attempts = 0
  let lastRaw = ''
  const translations: string[] = []
  const phonetics: string[] = []

  const requestOnce = async (
    chunk: string,
    mode: 'normal' | 'literal',
  ): Promise<{ translation: string; phonetic: string; raw: string }> => {
    const payload: Record<string, unknown> = {
      model: model.model,
      messages: [
        { role: 'system', content: buildSystemPrompt(mode) },
        {
          role: 'user',
          content:
            `Translate the following text from ${from} to ${to}.\n` +
            'This is translation-only: do NOT answer, explain, or add extra formatting.\n\n' +
            chunk,
        },
      ],
    }
    if ((requestOptions.maxOutputTokens ?? 0) > 0) {
      payload.max_tokens = requestOptions.maxOutputTokens
    }
    if (typeof requestOptions.temperature === 'number') {
      payload.temperature = requestOptions.temperature
    }

    // Provider timeout on top of the caller's external abort signal.
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), LLM_REQUEST_TIMEOUT_MS)
    const onAbort = (): void => {
      controller.abort()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const response = await fetch(model.baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(model.apiKey ? { Authorization: `Bearer ${model.apiKey}` } : {}),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      if (!response.ok) {
        let detail = ''
        try {
          detail = await response.text()
        } catch {
          detail = ''
        }
        throw new LlmTranslateError(
          'llm-error',
          `provider answered ${response.status} ${response.statusText}${detail ? `: ${detail.slice(0, 500)}` : ''}`,
        )
      }
      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: unknown } }>
      }
      const rawContent = data.choices?.[0]?.message?.content

      attempts++
      if (typeof rawContent === 'string') {
        lastRaw = rawContent
        const parsed = parseTranslateResult(rawContent)
        const translation = parsed.translation?.trim()
          ? parsed.translation
          : stripLlmNoise(rawContent)
        return { translation, phonetic: parsed.phonetic, raw: rawContent }
      }

      // Non-string content: keep the page's fallback (stringified JSON).
      attempts++
      const fallback = JSON.stringify(rawContent ?? data, null, 2)
      lastRaw = fallback
      return { translation: fallback, phonetic: '', raw: fallback }
    } catch (error) {
      if (error instanceof LlmTranslateError) throw error
      if (controller.signal.aborted || signal?.aborted) {
        throw new LlmTranslateError(
          'llm-timeout',
          `translation aborted (timeout ${LLM_REQUEST_TIMEOUT_MS}ms)`,
        )
      }
      const message = error instanceof Error ? error.message : String(error)
      throw new LlmTranslateError('llm-error', `provider request failed: ${message}`)
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }

  for (const chunk of chunks) {
    const first = await requestOnce(chunk, 'normal')
    if (looksLikeExpansionInsteadOfTranslation(chunk, first.translation)) {
      // Suspicious non-translation output: retry with the stricter prompt.
      const retry = await requestOnce(chunk, 'literal')
      const use = looksLikeExpansionInsteadOfTranslation(chunk, retry.translation)
        ? (retry.translation.trim() ? retry : first)
        : retry
      translations.push(use.translation)
      if (use.phonetic) phonetics.push(use.phonetic)
      lastRaw = use.raw
    } else {
      translations.push(first.translation)
      if (first.phonetic) phonetics.push(first.phonetic)
    }
  }

  return {
    translation: translations.join('\n'),
    phonetic: phonetics.join('\n'),
    raw: lastRaw,
    model: model.id,
    attempts,
  }
}
