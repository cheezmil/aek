/**
 * REST routes for the aekpuh host service.
 *
 * All routes live under the single PREFIX `/api/aek/aekpuh` (one named
 * prefix route on the `webServer` seam, the same pattern as
 * `@cheezmil/aek-quick-prompt`):
 *
 *   GET    /api/aek/aekpuh/meta               { protocol, configFile, settings, skillPath, hosts }
 *   GET    /api/aek/aekpuh/ports              port-usage snapshot (used/banned/reserved/projects/firstFree)
 *   PUT    /api/aek/aekpuh/ports/purpose      { port, purpose, project? } 改端口用途名称
 *   POST   /api/aek/aekpuh/ports/ban          { port, reason }
 *   POST   /api/aek/aekpuh/ports/unban        { port }
 *   POST   /api/aek/aekpuh/ports/release      { ports: number[] }
 *   POST   /api/aek/aekpuh/ports/use          { project, port|null, purpose }
 *   POST   /api/aek/aekpuh/ports/span         { project, n, purpose? }
 *   POST   /api/aek/aekpuh/projects/register  { name }
 *   POST   /api/aek/aekpuh/projects/release   { name }
 *   POST   /api/aek/aekpuh/gc                 { dryRun? }
 *   PUT    /api/aek/aekpuh/settings           { start?, gcDays?, frontierWindow? }
 *
 * Headless compositions (no `webServer` seam) simply skip registration.
 *
 * @module @cheezmil/aekpuh/routes
 */

import type { Context } from '@deepseek-ai/cordis'
import type { AekPuhService } from './service.js'
import { AekPuhError } from './engine.js'

/** The single prefix every aekpuh route is mounted at. */
export const AEKPUH_API_PREFIX = '/api/aek/aekpuh'

/** The route protocol version (reported by `/meta`). */
export const AEKPUH_PROTOCOL = 'aekpuh/1'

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

/** Read the request body with a cap (port-usage payloads are small). */
async function readJsonBody(req: SeamRequest, cap = 64 * 1024): Promise<unknown> {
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The narrow `webServer` seam, spelled locally (coraek convention).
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
 * Register the aekpuh routes on the current host.
 * No-op when the composition is headless (no `webServer`).
 * @param ctx - the plugin context.
 * @param service - the live `ctx.aekpuh` service.
 */
export function registerAekpuhApi(ctx: Context, service: AekPuhService): void {
  const server = serverOf(ctx)
  if (server === undefined) return

  ctx.effect(() => {
    const unsubscribe = server.register({
      kind: 'prefix',
      path: AEKPUH_API_PREFIX,
      handler: (req, res) => handleAekpuh(req, res, service),
    })
    return unsubscribe
  }, 'aekpuh: port-usage + settings routes')
}

function notAllowed(res: SeamResponse, allow: string): void {
  res.setHeader('allow', allow)
  sendJson(res, 405, { code: 'method-not-allowed', message: allow })
}

function badRequest(res: SeamResponse, message: string): void {
  sendJson(res, 400, { code: 'bad-request', message })
}

function parsePortField(body: Record<string, unknown>, field: string): number {
  const raw = body[field]
  const port = Number.parseInt(String(raw ?? ''), 10)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new AekPuhError(`${field} 必须是 1-65535 的整数，收到: ${String(raw)}`, 'invalid-port')
  }
  return port
}

async function handleAekpuh(
  req: SeamRequest,
  res: SeamResponse,
  service: AekPuhService,
): Promise<void> {
  const rawPath = new URL(req.url ?? '/', 'http://x').pathname
  if (rawPath === AEKPUH_API_PREFIX) {
    sendJson(res, 200, {
      protocol: AEKPUH_PROTOCOL,
      routes: [
        'GET /api/aek/aekpuh/meta',
        'GET /api/aek/aekpuh/ports',
        'PUT /api/aek/aekpuh/ports/purpose',
        'POST /api/aek/aekpuh/ports/ban',
        'POST /api/aek/aekpuh/ports/unban',
        'POST /api/aek/aekpuh/ports/release',
        'POST /api/aek/aekpuh/ports/use',
        'POST /api/aek/aekpuh/ports/span',
        'POST /api/aek/aekpuh/projects/register',
        'POST /api/aek/aekpuh/projects/release',
        'POST /api/aek/aekpuh/gc',
        'PUT /api/aek/aekpuh/settings',
      ],
    })
    return
  }
  const sub = rawPath.slice(AEKPUH_API_PREFIX.length).replace(/^\/+/, '')
  const method = (req.method ?? 'GET').toUpperCase()

  try {
    switch (sub) {
      case 'meta': {
        if (method !== 'GET' && method !== 'HEAD') return notAllowed(res, 'GET')
        const snap = service.snapshot()
        sendJson(res, 200, {
          protocol: AEKPUH_PROTOCOL,
          configFile: snap.configFile,
          settings: snap.settings,
          skillPath: service.skillPath(),
          hosts: { webui: true, electron: true },
        })
        return
      }
      case 'ports': {
        if (method !== 'GET' && method !== 'HEAD') return notAllowed(res, 'GET')
        sendJson(res, 200, service.snapshot())
        return
      }
      case 'ports/purpose': {
        if (method !== 'PUT') return notAllowed(res, 'PUT')
        const body = await readJsonBody(req)
        if (!isPlainObject(body)) {
          return badRequest(res, 'body { port, purpose, project? } is required')
        }
        const port = parsePortField(body, 'port')
        const purpose = typeof body.purpose === 'string' ? body.purpose : ''
        const project = typeof body.project === 'string' ? body.project : null
        sendJson(res, 200, service.renamePortPurpose(port, purpose, project))
        return
      }
      case 'ports/ban': {
        if (method !== 'POST') return notAllowed(res, 'POST')
        const body = await readJsonBody(req)
        if (!isPlainObject(body)) {
          return badRequest(res, 'body { port, reason } is required')
        }
        const port = parsePortField(body, 'port')
        const reason = typeof body.reason === 'string' ? body.reason : ''
        sendJson(res, 200, service.ban(port, reason))
        return
      }
      case 'ports/unban': {
        if (method !== 'POST') return notAllowed(res, 'POST')
        const body = await readJsonBody(req)
        if (!isPlainObject(body)) {
          return badRequest(res, 'body { port } is required')
        }
        const port = parsePortField(body, 'port')
        sendJson(res, 200, service.unban(port))
        return
      }
      case 'ports/release': {
        if (method !== 'POST') return notAllowed(res, 'POST')
        const body = await readJsonBody(req)
        if (!isPlainObject(body) || !Array.isArray(body.ports)) {
          return badRequest(res, 'body { ports: number[] } is required')
        }
        const ports = (body.ports as unknown[]).map(value => parsePortField({ port: value }, 'port'))
        sendJson(res, 200, service.releasePorts(ports))
        return
      }
      case 'ports/use': {
        if (method !== 'POST') return notAllowed(res, 'POST')
        const body = await readJsonBody(req)
        if (!isPlainObject(body) || typeof body.project !== 'string' || typeof body.purpose !== 'string') {
          return badRequest(res, 'body { project, port|null, purpose } is required')
        }
        const port =
          body.port === null || body.port === undefined
            ? null
            : parsePortField(body, 'port')
        sendJson(res, 200, service.use(body.project, port, body.purpose))
        return
      }
      case 'ports/span': {
        if (method !== 'POST') return notAllowed(res, 'POST')
        const body = await readJsonBody(req)
        if (!isPlainObject(body) || typeof body.project !== 'string' || !Number.isInteger(body.n)) {
          return badRequest(res, 'body { project, n, purpose? } is required')
        }
        const purpose = typeof body.purpose === 'string' ? body.purpose : undefined
        sendJson(res, 200, service.span(body.project, body.n as number, purpose))
        return
      }
      case 'projects/register': {
        if (method !== 'POST') return notAllowed(res, 'POST')
        const body = await readJsonBody(req)
        if (!isPlainObject(body) || typeof body.name !== 'string') {
          return badRequest(res, 'body { name } is required')
        }
        sendJson(res, 200, service.registerProject(body.name))
        return
      }
      case 'projects/release': {
        if (method !== 'POST') return notAllowed(res, 'POST')
        const body = await readJsonBody(req)
        if (!isPlainObject(body) || typeof body.name !== 'string') {
          return badRequest(res, 'body { name } is required')
        }
        sendJson(res, 200, service.releaseProject(body.name))
        return
      }
      case 'gc': {
        if (method !== 'POST') return notAllowed(res, 'POST')
        const body = await readJsonBody(req)
        const dryRun = isPlainObject(body) && body.dryRun === true
        sendJson(res, 200, service.gc(dryRun))
        return
      }
      case 'settings': {
        if (method !== 'PUT') return notAllowed(res, 'PUT')
        const body = await readJsonBody(req)
        if (!isPlainObject(body)) {
          return badRequest(res, 'body { start?, gcDays?, frontierWindow? } is required')
        }
        sendJson(res, 200, service.patchSettings(body))
        return
      }
      default:
        sendJson(res, 404, { code: 'unknown-route', route: sub })
        return
    }
  } catch (error) {
    if (error instanceof AekPuhError) {
      sendJson(res, 400, { code: error.code, message: error.message })
      return
    }
    const message = error instanceof Error ? error.message : String(error)
    sendJson(res, 500, { code: 'internal', message })
  }
}
