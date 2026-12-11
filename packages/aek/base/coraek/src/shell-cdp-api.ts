/**
 * Host API for the PER-SLOT SHELL CDP PORT OVERRIDE (m11254, 2026-12-11).
 *
 * The operator can open a Chrome DevTools Protocol port on a slot's desktop
 * shell at a freely chosen port. The override persists in the slot's own
 * home root (`<home>/shell-cdp-port.json`, sibling of ai-release.json, see
 * `shell-cdp.mjs`) and is honoured by the launcher (`launchShellForSlot`),
 * by the packaged shell's main process (appendSwitch), and by the kill /
 * inspect paths (`slotOwnedPids` / `slotShellPids`). This route only serves
 * the console's 运行实例 panel:
 *   - `GET  /api/aek/shell-cdp`  `{ protocol, aek: { defaultPort, port },
 *     next: { defaultPort, port } }` — `port` is the effective CDP port
 *     (override when set, the slot table default when unset);
 *   - `POST /api/aek/shell-cdp`  body `{ slot: 'aek'|'next', port:
 *     number|null, confirm: true }` — `port` 1024–65535, or `null` to clear
 *     the override (the table default applies again); a mutation without
 *     `confirm: true` answers 428, mirroring the console's write-confirm
 *     rule (ai-release, build-flags, /api/aek/runtimes).
 *
 * The panel restarts the slot's shell half after a successful write: the
 * port only takes effect on the next shell launch.
 *
 * This module is node-builtin-free on purpose: coraek's main tsconfig is a
 * CLIENT shape (no ambient `node` types), so the file I/O lives in
 * `shell-cdp.mjs` (the zero-dep package-root module, same split as
 * `ai-release-api.ts` + `ai-release.mjs`).
 *
 * @module @cheezmil/coraek/shell-cdp-api
 */

import type { Context } from '@deepseek-ai/cordis'
import { effectiveCdpPort, readShellCdpPort, writeShellCdpPort } from '../shell-cdp.mjs'
import { slotConfig } from '../slots.mjs'

/** Routes owned by this module. */
export const SHELL_CDP_API_PATH = '/api/aek/shell-cdp'

/** A narrow structural spelling of the response the seam passes to a handler. */
interface SeamResponse {
  statusCode: number
  setHeader(key: string, value: string): void
  end(payload?: string): void
}

/** A narrow structural spelling of the request the seam passes to a handler. */
interface SeamRequest {
  readonly method?: string
  [Symbol.asyncIterator](): AsyncIterator<unknown, void, unknown>
}

/**
 * @param res - response.
 * @param status - HTTP status.
 * @param body - JSON-serializable body.
 */
function sendJson(res: SeamResponse, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

/**
 * Read the request body with a hard cap (the payload is one port number;
 * anything bigger is a mistake, not data).
 * @param req - request.
 * @returns the parsed body, or undefined when malformed / oversized / empty.
 */
async function readJsonBody(req: SeamRequest): Promise<Record<string, unknown> | undefined> {
  const pieces: string[] = []
  let size = 0
  try {
    for await (const chunk of req) {
      const piece = typeof chunk === 'string' ? chunk : toUtf8(chunk)
      size += piece.length
      if (size > 4096) return undefined
      pieces.push(piece)
    }
    if (size === 0) return undefined
    const parsed: unknown = JSON.parse(pieces.join(''))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    return parsed as Record<string, unknown>
  } catch {
    return undefined
  }
}

/**
 * Coerce a byte-buffer chunk to UTF-8 text without importing `Buffer`.
 * @param chunk - an unknown runtime value.
 * @returns the chunk as a string, or empty when it has no readable bytes.
 */
function toUtf8(chunk: unknown): string {
  const candidate = chunk as { toString?: (encoding?: string) => string } | Uint8Array
  if (typeof candidate?.toString === 'function' && candidate instanceof Uint8Array === false) {
    return candidate.toString('utf8')
  }
  if (candidate instanceof Uint8Array) return new TextDecoder().decode(candidate)
  return ''
}

/**
 * The narrow `webServer` seam, spelled locally (same convention as
 * `ai-release-api.ts`).
 * @param ctx - plugin context.
 * @returns the server seam, or undefined in a headless composition.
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

const BUILTIN_SLOTS = ['aek', 'next'] as const

/**
 * Register the per-slot CDP port route on the current host.
 * @param ctx - the coraek plugin context.
 */
export function registerShellCdpApi(ctx: Context): void {
  const server = serverOf(ctx)
  if (server === undefined) return

  ctx.effect(() => {
    const unsubscribers = [
      server.register({
        kind: 'exact',
        path: SHELL_CDP_API_PATH,
        handler: async (req, res) => {
          if (req.method === 'GET') {
            const slots = Object.fromEntries(
              BUILTIN_SLOTS.map((slot) => {
                const defaultPort = slotConfig(slot).cdpPort
                return [
                  slot,
                  { defaultPort, port: effectiveCdpPort(slot), overridden: readShellCdpPort(slot) !== null },
                ]
              }),
            )
            sendJson(res, 200, { protocol: 'aek-shell-cdp/1', slots })
            return
          }
          if (req.method !== 'POST') {
            sendJson(res, 405, { code: 'method-not-allowed', message: 'GET or POST' })
            res.setHeader('allow', 'GET, POST')
            return
          }
          const body = await readJsonBody(req)
          if (body === undefined) {
            sendJson(res, 400, {
              code: 'bad-request',
              message: 'body { slot: "aek"|"next", port: number|null, confirm: true } is required',
            })
            return
          }
          if (body.confirm !== true) {
            sendJson(res, 428, {
              code: 'confirm-required',
              message: 'pass { slot, port, confirm: true }',
            })
            return
          }
          const slot = body.slot
          if (slot !== 'aek' && slot !== 'next') {
            sendJson(res, 400, { code: 'invalid-slot', message: "slot must be 'aek' or 'next'" })
            return
          }
          // `port` may be null (clear the override) or an integer 1024–65535.
          const port: unknown = body.port
          if (port !== null && (typeof port !== 'number' || !Number.isInteger(port) || port < 1024 || port > 65535)) {
            sendJson(res, 400, { code: 'invalid-port', message: 'port must be an integer 1024–65535, or null to clear' })
            return
          }
          const result = writeShellCdpPort(slot, port === null ? null : (port as number))
          if (!result.ok) {
            sendJson(res, 500, { code: 'persist-failed', problems: result.problems })
            return
          }
          sendJson(res, 200, {
            protocol: 'aek-shell-cdp/1',
            slot,
            defaultPort: slotConfig(slot).cdpPort,
            port: effectiveCdpPort(slot),
            overridden: readShellCdpPort(slot) !== null,
          })
        },
      }),
    ]
    return () => unsubscribers.forEach(unsubscribe => unsubscribe())
  }, 'coraek: per-slot shell CDP port routes')
}
