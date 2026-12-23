/**
 * REST routes for the quick-prompt host service.
 *
 * All routes live under the single PREFIX `/api/aek/quick-prompt` (one named
 * prefix route on the `webServer` seam, the same pattern as
 * `@cheezmil/aek-ui-gallery` and coraek's `ai-release-api.ts`):
 *
 *   GET    /api/aek/quick-prompt/meta              { protocol, dataRoot, home, platform, seeded }
 *   GET    /api/aek/quick-prompt/config             live config.json5 document
 *   PUT    /api/aek/quick-prompt/config             { ...patch } merge + persist
 *   GET    /api/aek/quick-prompt/llm-config         live config-llm.json5 (SENSITIVE)
 *   PUT    /api/aek/quick-prompt/llm-config         replace + persist
 *   GET    /api/aek/quick-prompt/file?path=…       prompt file read (null → 404)
 *   PUT    /api/aek/quick-prompt/file               { path, content }
 *   DELETE /api/aek/quick-prompt/file?path=…        prompt file delete
 *   GET    /api/aek/quick-prompt/directory?path=…   { exists, files[] (.md) }
 *   GET    /api/aek/quick-prompt/next-filename?path=…&ts=1
 *   GET    /api/aek/quick-prompt/latest-filename?path=…
 *
 * Headless compositions (no `webServer` seam) simply skip registration, like
 * every other coraek host API.
 *
 * @module @cheezmil/aek-quick-prompt/routes
 */

import { homedir, platform as hostPlatform } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import { PathEscapeError } from './paths.js'
import { declareQuickPromptAuxWindow } from './aux-window.js'
import type { LlmConfig, QuickPromptConfig } from './defaults.js'
import type { QuickPromptService } from './service.js'

/** The single prefix every quick-prompt route is mounted at. */
export const QUICK_PROMPT_API_PREFIX = '/api/aek/quick-prompt'

/** The route protocol version (reported by `/meta`). */
export const QUICK_PROMPT_PROTOCOL = 'aek-quick-prompt/1'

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

/**
 * Read the request body with a cap (config/llm-config documents are small;
 * the history list can carry long prompt records, so allow 256 KiB).
 */
async function readJsonBody(req: SeamRequest, cap = 256 * 1024): Promise<unknown> {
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

/** Parse `?key=…` off a seam request url (no query-string import needed). */
function queryOf(req: SeamRequest, key: string): string | undefined {
  const raw = req.url ?? ''
  const qIndex = raw.indexOf('?')
  if (qIndex < 0) return undefined
  const pairs = raw.slice(qIndex + 1).split('&')
  for (const pair of pairs) {
    const eq = pair.indexOf('=')
    if (eq < 0) continue
    if (decodeURIComponent(pair.slice(0, eq)) === key) {
      return decodeURIComponent(pair.slice(eq + 1))
    }
  }
  return undefined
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
 * Register the quick-prompt routes on the current host.
 * No-op when the composition is headless (no `webServer`).
 * @param ctx - the plugin context.
 * @param service - the live `ctx.quickPrompt` service.
 */
export function registerQuickPromptApi(ctx: Context, service: QuickPromptService): void {
  const server = serverOf(ctx)
  if (server === undefined) return

  ctx.effect(() => {
    const unsubscribe = server.register({
      kind: 'prefix',
      path: QUICK_PROMPT_API_PREFIX,
      handler: (req, res) => handleQuickPrompt(req, res, service, ctx),
    })
    return unsubscribe
  }, 'aek-quick-prompt: data + config + llm routes')
}

/** The single prefix handler: route on the sub-path. */
async function handleQuickPrompt(
  req: SeamRequest,
  res: SeamResponse,
  service: QuickPromptService,
  ctx: Context,
): Promise<void> {
  const rawPath = new URL(req.url ?? '/', 'http://x').pathname
  if (rawPath === QUICK_PROMPT_API_PREFIX) {
    // Bare prefix: report what is mounted here.
    sendJson(res, 200, {
      protocol: QUICK_PROMPT_PROTOCOL,
      routes: [
        'GET|PUT /api/aek/quick-prompt/config',
        'GET /api/aek/quick-prompt/meta',
        'GET|PUT /api/aek/quick-prompt/llm-config',
        'GET|PUT|DELETE /api/aek/quick-prompt/file',
        'GET /api/aek/quick-prompt/directory',
        'GET /api/aek/quick-prompt/next-filename',
        'GET /api/aek/quick-prompt/latest-filename',
      ],
    })
    return
  }
  const sub = rawPath.slice(QUICK_PROMPT_API_PREFIX.length).replace(/^\/+/, '')
  const method = (req.method ?? 'GET').toUpperCase()

  try {
    switch (sub) {
      case 'meta': {
        if (method !== 'GET') return notAllowed(res, 'GET')
        const seeded = service.ensureSeeded()
        // BQ21-3: `home` + `platform` let the SPA render the data root in the
        // host's own path-display convention (mirrors the console's
        // `formatDisplayPath(absPath, home, platform, style)`); copying always
        // copies the raw absolute path.
        sendJson(res, 200, {
          protocol: QUICK_PROMPT_PROTOCOL,
          dataRoot: service.dataRoot(),
          home: homedir(),
          platform: hostPlatform(),
          seeded,
          hosts: { webui: true, electron: true },
        })
        return
      }
      case 'config': {
        if (method === 'GET') {
          sendJson(res, 200, service.getConfig())
          return
        }
        if (method === 'PUT') {
          const body = await readJsonBody(req)
          if (body === undefined || typeof body !== 'object' || body === null || Array.isArray(body)) {
            sendJson(res, 400, { code: 'bad-request', message: 'body must be a config patch object' })
            return
          }
          const updated = service.setConfig(body as Partial<QuickPromptConfig>)
          // BQ24: re-declare the aux window after a config PUT so the shell's
          // 30s poll (GET /api/aek/aux-windows → live registry) picks up a
          // changed global hotkey / window options without a host or shell
          // restart. declare() replaces by id, so this is idempotent.
          // BQ24: PUT 后重新声明 aux 窗口，让壳的 30s 轮询拿到新快捷键。
          declareQuickPromptAuxWindow(ctx, service)
          sendJson(res, 200, updated)
          return
        }
        return notAllowed(res, 'GET, PUT')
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
          sendJson(res, 200, service.setLlmConfig(body as LlmConfig))
          return
        }
        return notAllowed(res, 'GET, PUT')
      }
      case 'file': {
        if (method === 'GET') {
          const path = queryOf(req, 'path')
          if (!path) return badRequest(res, 'query param path=… is required')
          const content = service.readPromptFile(path)
          if (content === null) {
            sendJson(res, 404, { code: 'file-missing', path })
            return
          }
          sendJson(res, 200, { path, content })
          return
        }
        if (method === 'PUT') {
          const body = await readJsonBody(req)
          const doc = body as { path?: unknown; content?: unknown } | undefined
          if (
            doc === undefined ||
            typeof doc !== 'object' ||
            typeof doc.path !== 'string' ||
            typeof doc.content !== 'string'
          ) {
            sendJson(res, 400, { code: 'bad-request', message: 'body { path, content } is required' })
            return
          }
          const ok = service.writePromptFile(doc.path, doc.content)
          sendJson(res, 200, { ok, path: doc.path })
          return
        }
        if (method === 'DELETE') {
          const path = queryOf(req, 'path')
          if (!path) return badRequest(res, 'query param path=… is required')
          const ok = service.deletePromptFile(path)
          sendJson(res, 200, { ok, path })
          return
        }
        return notAllowed(res, 'GET, PUT, DELETE')
      }
      case 'directory': {
        if (method !== 'GET') return notAllowed(res, 'GET')
        const path = queryOf(req, 'path')
        if (!path) return badRequest(res, 'query param path=… is required')
        sendJson(res, 200, service.listPromptDir(path))
        return
      }
      case 'next-filename': {
        if (method !== 'GET') return notAllowed(res, 'GET')
        const path = queryOf(req, 'path')
        if (!path) return badRequest(res, 'query param path=… is required')
        const ts = queryOf(req, 'ts') === '1'
        sendJson(res, 200, { path: service.nextPromptFilename(path, ts) })
        return
      }
      case 'latest-filename': {
        if (method !== 'GET') return notAllowed(res, 'GET')
        const path = queryOf(req, 'path')
        if (!path) return badRequest(res, 'query param path=… is required')
        const latest = service.latestPromptFilename(path)
        sendJson(res, 200, { path: latest })
        return
      }
      default:
        sendJson(res, 404, { code: 'unknown-route', route: sub })
        return
    }
  } catch (error) {
    if (error instanceof PathEscapeError) {
      sendJson(res, 403, { code: 'path-escape', message: error.message })
      return
    }
    const message = error instanceof Error ? error.message : String(error)
    sendJson(res, 500, { code: 'internal', message })
  }
}

function notAllowed(res: SeamResponse, allow: string): void {
  res.setHeader('allow', allow)
  sendJson(res, 405, { code: 'method-not-allowed', message: allow })
}

function badRequest(res: SeamResponse, message: string): void {
  sendJson(res, 400, { code: 'bad-request', message })
}
