/**
 * Host API that serves a plugin's i18n translation resources over the same
 * origin, so a plugin SPA loads its strings AT RUNTIME instead of baking them
 * into the bundle:
 *
 *   - `GET <spaPrefix>/i18n/<locale>.json`  one locale's full message catalog
 *
 * This is what makes hot-reload possible: the SPA fetches the catalog on boot
 * and on every locale switch; an operator who edits the slot's copy
 * (`<aekHome>/i18n/<pluginId>/zh-CN.json`) or the shipped seed is picked up
 * on the next fetch with ZERO frontend rebuild. The catalog is served from the
 * data root first, then from the plugin's shipped `i18n/` seed (see
 * `i18n-resources.mjs`).
 *
 * This module is node-builtin-free on purpose: coraek's main tsconfig is a
 * CLIENT shape (no ambient `node` types), so the file I/O lives in
 * `i18n-resources.mjs` (the zero-dep package-root module, same split as
 * `icon-sets-api.ts` + `icon-sets.mjs`).
 *
 * @module @cheezmil/coraek/i18n-resources-api
 */

import type { Context } from '@deepseek-ai/cordis'
import { readI18nResource } from '../i18n-resources.mjs'

/** A narrow structural spelling of the response the seam passes to a handler. */
interface SeamResponse {
  statusCode: number
  setHeader(key: string, value: string): void
  end(payload?: string): void
}

/** A narrow structural spelling of the request the seam passes to a handler. */
interface SeamRequest {
  readonly method?: string
  readonly url?: string
  [Symbol.asyncIterator](): AsyncIterator<unknown, void, unknown>
}

export interface I18nResourcesOptions {
  /** The plugin SPA's own route prefix, e.g. `/ui/quick-prompt`. */
  spaPrefix: string
  /** The plugin's data-root identity, e.g. `quick-prompt`. */
  pluginId: string
  /** The plugin's SHIPPED `i18n/` fallback directory (the gate-audited seed). */
  seedDir: string
  /** Optional slot-home override (tests); defaults to the live slot. */
  aekHome?: string
}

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
 * Register the per-plugin i18n resource route on the current host.
 *
 * The route is owned by the CALLING plugin (it knows its own `spaPrefix`,
 * `pluginId` and `seedDir`), so this is not called from the coraek `apply()`
 * — a plugin's `web-ui.ts` calls it once at boot. No-op in a headless
 * composition (no webServer seam).
 * @param ctx - the coraek plugin context.
 * @param options - the plugin's i18n route identity + seed directory.
 */
export function registerI18nResources(ctx: Context, options: I18nResourcesOptions): void {
  const server = serverOf(ctx)
  if (server === undefined) return

  const base = `${options.spaPrefix}/i18n`
  const json = (res: SeamResponse, status: number, body: unknown): void => {
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify(body))
  }

  ctx.effect(() => {
    const unsubscribe = server.register({
      kind: 'prefix',
      path: base,
      handler: (req, res) => {
        if (req.method !== 'GET') {
          json(res, 405, { code: 'method-not-allowed', message: 'GET only' })
          return
        }
        const url = new URL(req.url ?? '', 'http://localhost')
        // `['zh-CN.json']` = one locale catalog.
        const under = url.pathname
          .slice(base.length)
          .split('/')
          .filter(segment => segment.length > 0)
        // Exactly one path segment, and it must be a bare `<locale>.json`
        // (no traversal, no directory): `^[A-Za-z0-9_-]+\.json$`.
        const file = under[0]
        if (under.length !== 1 || typeof file !== 'string' || !/^[A-Za-z0-9_-]+\.json$/.test(file)) {
          json(res, 404, { code: 'not-found', path: url.pathname })
          return
        }
        const body = readI18nResource(options.pluginId, file, options.seedDir, options.aekHome)
        if (body === undefined) {
          json(res, 404, { code: 'no-resource', locale: file })
          return
        }
        // The file content is already serialized JSON: end it verbatim.
        res.statusCode = 200
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.end(body)
      },
    })
    return () => { unsubscribe() }
  }, `coraek: i18n resources for ${options.pluginId}`)
}
