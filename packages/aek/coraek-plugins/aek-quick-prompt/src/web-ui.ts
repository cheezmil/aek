/**
 * Web-UI face of the quick-prompt plugin: serves the built Vue SPA
 * (`dist/`, produced by this package's `build` script via vite) on the
 * `webServer` seam under the prefix `/ui/quick-prompt`.
 *
 * Same host-static model as `@cheezmil/aek-ui-gallery`:
 *
 * - the SPA document is served at `/ui/quick-prompt/` (trailing slash) so
 *   its relative asset references resolve under the prefix; the bare path
 *   302-redirects to the trailing-slash form;
 * - a MIME table + traversal guard + SPA document fallback;
 * - the built assets are read per-request (the host owns the file tree);
 * - when `dist/` has not been built yet the route answers
 *   `{ code: 'spa-not-built' }` 404s instead of crashing.
 *
 * Headless compositions (no `webServer` seam) skip registration entirely.
 *
 * @module @cheezmil/aek-quick-prompt/web-ui
 */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'

/** The prefix this face owns on the host webserver. */
export const QUICK_PROMPT_WEB_UI_PATH = '/ui/quick-prompt'

interface SeamResponse {
  statusCode: number
  setHeader(key: string, value: string): void
  end(payload?: string | Buffer): void
}

interface SeamRequest {
  readonly method?: string
  url?: string
  readonly headers?: Record<string, unknown>
}

const HTML_MIME = 'text/html; charset=utf-8'

const MIME: Record<string, string> = {
  '.html': HTML_MIME,
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.map': 'application/json',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
}

/**
 * Locate the package-local `dist/` root from the compiled entry: this file
 * ships as `<pkg>/lib/web-ui.js`, the SPA as `<pkg>/dist/`. Two levels up
 * is the package root — nothing hardcoded.
 */
export function distRootOf(): string {
  const here = fileURLToPath(import.meta.url)
  return resolve(here, '..', '..', 'dist')
}

/**
 * Locate the package-local SHIPPED i18n seed directory (`<pkg>/i18n/`): the
 * gate-audited locale resources the host's i18n resource route falls back to
 * when the slot's hot copy is absent. Two levels up from the compiled entry
 * is the package root — nothing hardcoded.
 */
export function i18nSeedRootOf(): string {
  const here = fileURLToPath(import.meta.url)
  return resolve(here, '..', '..', 'i18n')
}

/**
 * Serve one request whose `req.url` is already stripped to the
 * prefix-relative path (bare `/` = the SPA document).
 */
async function serveSpa(req: SeamRequest, res: SeamResponse, distRoot: string): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.end()
    return
  }

  const indexHtml = join(distRoot, 'index.html')
  if (!existsSync(indexHtml)) {
    // dist/ was not built: the route is mounted, the assets are not.
    res.statusCode = 404
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ code: 'spa-not-built', message: 'run "pnpm run build" in @cheezmil/aek-quick-prompt' }))
    return
  }

  const rawPath = new URL(req.url ?? '/', 'http://x').pathname
  const decodedPath = decodeURIComponent(rawPath)
  const candidate = resolve(normalize(join(distRoot, decodedPath)))
  if (candidate !== distRoot && !candidate.startsWith(distRoot + sep)) {
    res.statusCode = 403
    res.end()
    return
  }

  const wantsDocument = String((req.headers as Record<string, unknown>)?.accept ?? '').includes('text/html')
  const missing = candidate.startsWith(distRoot + sep) && !existsSync(candidate)

  if (decodedPath === '/' || decodedPath === '/index.html') {
    res.statusCode = 200
    res.setHeader('content-type', HTML_MIME)
    res.setHeader('cache-control', 'no-cache')
    res.end(await readFile(indexHtml, 'utf8'))
    return
  }

  // SPA fallback: a document request for a missing, extension-less path
  // re-enters the client router (the SPA owns its routes).
  if (wantsDocument && extname(decodedPath) === '' && missing) {
    res.statusCode = 200
    res.setHeader('content-type', HTML_MIME)
    res.setHeader('cache-control', 'no-cache')
    res.end(await readFile(indexHtml, 'utf8'))
    return
  }

  if (missing) {
    res.statusCode = 404
    res.end()
    return
  }

  res.statusCode = 200
  res.setHeader('content-type', MIME[extname(candidate)] ?? 'application/octet-stream')
  res.end(await readFile(candidate))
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
 * Register the `/ui/quick-prompt` SPA route on the current host.
 * No-op when the composition is headless (no `webServer`).
 *
 * @param ctx - the plugin context.
 * @param options.distRoot - test hook: override where `dist/` lives.
 */
export function registerQuickPromptWebUi(
  ctx: Context,
  options: { distRoot?: string } = {},
): void {
  const server = serverOf(ctx)
  if (server === undefined) return

  const distRoot = options.distRoot ?? distRootOf()
  const prefix = QUICK_PROMPT_WEB_UI_PATH

  ctx.effect(() => {
    const unsubscribe = server.register({
      kind: 'prefix',
      path: prefix,
      handler: async (req, res) => {
        const rawPath = new URL(req.url ?? '/', 'http://x').pathname
        if (rawPath === prefix) {
          res.statusCode = 302
          res.setHeader('location', `${prefix}/`)
          res.end()
          return
        }
        req.url = rawPath.slice(prefix.length) || '/'
        await serveSpa(req, res, distRoot)
      },
    })
    return unsubscribe
  }, 'aek-quick-prompt: quick-prompt SPA')
}
