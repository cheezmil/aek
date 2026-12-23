/**
 * REST routes for the LLM translate host service.
 *
 * All routes live under the single PREFIX `/api/aek/translate` (one
 * named prefix route on the `webServer` seam, the same pattern as
 * `@cheezmil/aek-quick-prompt`'s `routes.ts`):
 *
 *   GET  /api/aek/translate/meta            { protocol, dataRoot, hosts, models[] }
 *   GET  /api/aek/translate/llm-config      live config-llm.json5 document
 *   PUT  /api/aek/translate/llm-config      { ...doc } replace + persist
 *   POST /api/aek/translate/translate       { sourceText, from?, to?, modelId?, requestOptions?, localInputLimit? }
 *                                                → 200 { translation, phonetic, raw, model, attempts }
 *                                                  | 400 { code:'bad-request' }
 *                                                  | 404 { code:'model-not-found' }
 *                                                  | 422 { code:'llm-error'|'no-api-key'|'llm-timeout', message }
 *
 * The provider call happens HERE, in the host runtime — the SPA never sees
 * the API key. Headless compositions (no `webServer` seam) simply skip
 * registration, like every other coraek host API.
 *
 * @module @cheezmil/aek-translate/routes
 */

import type { Context } from '@deepseek-ai/cordis'
import { LlmTranslateError, resolveModelList, type LlmConfigDoc } from './engine.js'
import type { LlmTranslateService } from './service.js'

/** The single prefix every llm-translate route is mounted at. */
export const TRANSLATE_API_PREFIX = '/api/aek/translate'

/** The route protocol version (reported by `/meta`). */
export const TRANSLATE_PROTOCOL = 'aek-translate/1'

interface SeamResponse {
  statusCode: number
  setHeader(key: string, value: string): void
  end(payload?: string): void
}

interface SeamRequest {
  readonly method?: string
  readonly url?: string
  [Symbol.asyncIterator](): AsyncIterator<unknown, void, unknown>
}

/** JSON response helper (coraek sendJson shape). */
function sendJson(res: SeamResponse, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

/** Read the request body with a cap (translation payloads stay < 1 MiB). */
async function readJsonBody(req: SeamRequest, cap = 1024 * 1024): Promise<unknown> {
  const pieces: string[] = []
  let size = 0
  try {
    for await (const chunk of req) {
      const piece = chunkToString(chunk)
      size += piece.length
      if (size > cap) return undefined
      pieces.push(piece)
    }
    if (size === 0) return undefined
    return JSON.parse(pieces.join(''))
  } catch {
    return undefined
  }
}

function chunkToString(chunk: unknown): string {
  if (typeof chunk === 'string') return chunk
  if (chunk instanceof Uint8Array) return new TextDecoder().decode(chunk)
  const candidate = chunk as { toString?: (encoding?: string) => string } | undefined
  return typeof candidate?.toString === 'function' ? candidate.toString('utf8') : ''
}

/**
 * The narrow `webServer` seam, spelled locally (coraek convention).
 * @param ctx - the plugin context.
 */
function serverOf(ctx: Context): {
  register(route: {
    kind: 'exact' | 'prefix'
    path: string
    handler: (req: SeamRequest, res: SeamResponse) => void | Promise<void>
  }): () => void
} | undefined {
  return (ctx as unknown as {
    webServer?: {
      register(route: {
        kind: 'exact' | 'prefix'
        path: string
        handler: (req: SeamRequest, res: SeamResponse) => void | Promise<void>
      }): () => void
    }
  }).webServer
}

/**
 * Register the llm-translate routes on the current host.
 * No-op when the composition is headless (no `webServer`).
 * @param ctx - the plugin context.
 * @param service - the live `ctx.translate` service.
 */
export function registerLlmTranslateApi(ctx: Context, service: LlmTranslateService): void {
  const server = serverOf(ctx)
  if (server === undefined) return

  ctx.effect(() => {
    const unsubscribe = server.register({
      kind: 'prefix',
      path: TRANSLATE_API_PREFIX,
      handler: (req, res) => handleLlmTranslate(req, res, service),
    })
    return unsubscribe
  }, 'aek-translate: translate + llm-config routes')
}

/** The `POST /translate` request body. */
interface TranslateBody {
  sourceText?: unknown
  from?: unknown
  to?: unknown
  modelId?: unknown
  requestOptions?: { maxOutputTokens?: unknown; temperature?: unknown }
  localInputLimit?: unknown
}

/** The single prefix handler: route on the sub-path. */
async function handleLlmTranslate(
  req: SeamRequest,
  res: SeamResponse,
  service: LlmTranslateService,
): Promise<void> {
  const rawPath = new URL(req.url ?? '/', 'http://x').pathname
  if (rawPath === TRANSLATE_API_PREFIX) {
    // Bare prefix: report what is mounted here.
    sendJson(res, 200, {
      protocol: TRANSLATE_PROTOCOL,
      routes: [
        'GET /api/aek/translate/meta',
        'GET|PUT /api/aek/translate/llm-config',
        'POST /api/aek/translate/translate',
      ],
    })
    return
  }
  const sub = rawPath.slice(TRANSLATE_API_PREFIX.length).replace(/^\/+/, '')
  const method = (req.method ?? 'GET').toUpperCase()

  switch (sub) {
    case 'meta': {
      if (method !== 'GET') return notAllowed(res, 'GET')
      // Key-free view of the models: the SPA lists backends but must never
      // render the apiKey values.
      const models = resolveModelList(service.getLlmConfig()).map(m => ({
        id: m.id,
        name: m.name,
        vendor: m.vendor,
        hasApiKey: Boolean(m.apiKey?.trim()),
        model: m.model,
        baseUrl: m.baseUrl,
        maxLocalInputTokens: m.maxLocalInputTokens,
        maxOutputTokens: m.maxOutputTokens,
        temperature: m.temperature,
      }))
      sendJson(res, 200, {
        protocol: TRANSLATE_PROTOCOL,
        dataRoot: service.dataRoot(),
        hosts: { webui: true, electron: true },
        defaultModelId: service.getLlmConfig().defaultModelId,
        models,
      })
      return
    }
    case 'llm-config': {
      if (method === 'GET') {
        sendJson(res, 200, service.getLlmConfig())
        return
      }
      if (method === 'PUT') {
        const body = await readJsonBody(req)
        if (body === undefined || typeof body !== 'object' || body === null || Array.isArray(body)) {
          sendJson(res, 400, { code: 'bad-request', message: 'body must be the llm config document' })
          return
        }
        sendJson(res, 200, service.setLlmConfig(body as LlmConfigDoc))
        return
      }
      return notAllowed(res, 'GET, PUT')
    }
    case 'translate': {
      if (method !== 'POST') return notAllowed(res, 'POST')
      const body = (await readJsonBody(req)) as TranslateBody | undefined
      if (
        body === undefined ||
        typeof body !== 'object' ||
        body === null ||
        typeof body.sourceText !== 'string' ||
        !body.sourceText.trim()
      ) {
        sendJson(res, 400, { code: 'bad-request', message: 'body { sourceText } (non-empty) is required' })
        return
      }
      if (
        body.modelId !== undefined &&
        typeof body.modelId !== 'string'
      ) {
        sendJson(res, 400, { code: 'bad-request', message: 'modelId must be a string when present' })
        return
      }

      const doc = service.getLlmConfig()
      const models = resolveModelList(doc)
      if (models.length === 0) {
        sendJson(res, 404, {
          code: 'model-not-found',
          message: `no usable model in ${service.dataRoot()}/config-llm.json5 (need models[].model + baseUrl or root baseUrl + model)`,
        })
        return
      }

      // Model selection: explicit modelId → defaultModelId → first.
      const hasExplicitId = typeof body.modelId === 'string' && body.modelId.trim() !== ''
      const wantedId = hasExplicitId ? body.modelId : doc.defaultModelId || models[0].id
      if (hasExplicitId && models.every(m => m.id !== wantedId)) {
        sendJson(res, 404, { code: 'model-not-found', message: `unknown modelId "${body.modelId}"` })
        return
      }
      const model = models.find(m => m.id === wantedId) ?? models[0]

      const requestOptions = {
        maxOutputTokens:
          typeof body.requestOptions?.maxOutputTokens === 'number'
            ? body.requestOptions.maxOutputTokens
            : model.maxOutputTokens ?? 0,
        temperature:
          typeof body.requestOptions?.temperature === 'number'
            ? body.requestOptions.temperature
            : (typeof model.temperature === 'number' ? model.temperature : 0.3),
      }

      try {
        const result = await service.translate(body.sourceText, {
          model,
          from: typeof body.from === 'string' ? body.from : undefined,
          to: typeof body.to === 'string' ? body.to : undefined,
          requestOptions,
          localInputLimit:
            typeof body.localInputLimit === 'number' ? body.localInputLimit : model.maxLocalInputTokens,
        })
        sendJson(res, 200, result)
      } catch (error) {
        if (error instanceof LlmTranslateError) {
          sendJson(res, 422, { code: error.code, message: error.message })
          return
        }
        const message = error instanceof Error ? error.message : String(error)
        sendJson(res, 422, { code: 'llm-error', message })
      }
      return
    }
    default:
      sendJson(res, 404, { code: 'unknown-route', route: sub })
      return
  }
}

function notAllowed(res: SeamResponse, allow: string): void {
  res.setHeader('allow', allow)
  sendJson(res, 405, { code: 'method-not-allowed', message: allow })
}
