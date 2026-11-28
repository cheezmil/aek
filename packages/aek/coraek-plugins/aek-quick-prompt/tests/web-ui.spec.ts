/**
 * Web-UI face spec for `@cheezmil/aek-quick-prompt` (BQ19-4).
 *
 * Drives `registerQuickPromptWebUi` through the same fake `webServer`
 * seam as the REST spec: a temporary dist directory stands in for the
 * built SPA, covering the prefix route's document/asset serving, the SPA
 * fallback, the traversal guard, the 405, the 302 redirect of the bare
 * prefix, and the `spa-not-built` 404 when dist/ is absent.
 */

import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { QUICK_PROMPT_WEB_UI_PATH, registerQuickPromptWebUi } from '../src/web-ui.ts'
import type { Context } from '@deepseek-ai/cordis'

type FakeRes = {
  statusCode: number
  headers: Record<string, string>
  body?: string | Buffer
  setHeader(k: string, v: string): void
  end(p?: string | Buffer): void
}
function fakeRes(): FakeRes {
  return {
    statusCode: 0,
    headers: {},
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v
    },
    end(p) {
      this.body = p
    },
  }
}

function fakeReq(method: string, url: string, accept?: string) {
  return {
    method,
    url,
    headers: accept === undefined ? {} : { accept },
    async *[Symbol.asyncIterator]() {
      return
    },
  } as unknown as {
    method: string
    url: string
    headers: Record<string, unknown>
  }
}

type Route = { kind: string; path: string; handler: (req: unknown, res: unknown) => void | Promise<void> }
function fakeCtx() {
  const effects: Array<() => unknown> = []
  const routes: Route[] = []
  const ctx = {
    reflect: { provide(name: string, svc: unknown): void { void name; void svc } },
    [Symbol.for('cordis.isolate')]: {},
    effect(fn: () => unknown) {
      effects.push(fn)
    },
  } as unknown as Context
  ;(ctx as unknown as { webServer: unknown }).webServer = {
    register(route: { kind: string; path: string; handler: (req: unknown, res: unknown) => void | Promise<void> }) {
      routes.push(route as unknown as Route)
      return () => {
        const i = routes.indexOf(route as unknown as Route)
        if (i >= 0) routes.splice(i, 1)
      }
    },
  }
  const flush = (): void => {
    effects.splice(0).forEach(fn => fn())
  }
  return { ctx, routes, flush }
}

function mountWebUi(distRoot?: string) {
  const { ctx, routes, flush } = fakeCtx()
  registerQuickPromptWebUi(ctx, distRoot === undefined ? {} : { distRoot })
  flush()
  const route = routes.find(r => r.path === QUICK_PROMPT_WEB_UI_PATH)!
  return { route }
}

function freshDist(): string {
  const dir = mkdtempSync(join(tmpdir(), 'aek-quick-prompt-webui-spec-'))
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>quick-prompt</title>')
  writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)')
  writeFileSync(join(dir, 'assets', 'app.css'), 'body{color:red}')
  return dir
}

async function get(route: Route, url: string, accept?: string): Promise<FakeRes> {
  const res = fakeRes()
  const req = fakeReq('GET', url, accept)
  await route.handler(req, res)
  return res
}

describe('registerQuickPromptWebUi', () => {
  it('serves the SPA document at the trailing-slash root', async () => {
    const dist = freshDist()
    const { route } = mountWebUi(dist)
    const res = await get(route, '/ui/quick-prompt/')
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(String(res.body)).toContain('quick-prompt')
    rmSync(dist, { recursive: true, force: true })
  })

  it('302-redirects the bare prefix to the trailing-slash form', async () => {
    const dist = freshDist()
    const { route } = mountWebUi(dist)
    const res = await get(route, '/ui/quick-prompt')
    expect(res.statusCode).toBe(302)
    expect(res.headers['location']).toBe('/ui/quick-prompt/')
    rmSync(dist, { recursive: true, force: true })
  })

  it('serves built assets with the right content type', async () => {
    const dist = freshDist()
    const { route } = mountWebUi(dist)
    const js = await get(route, '/ui/quick-prompt/assets/app.js')
    expect(js.statusCode).toBe(200)
    expect(js.headers['content-type']).toContain('text/javascript')
    expect(String(js.body)).toBe('console.log(1)')
    const css = await get(route, '/ui/quick-prompt/assets/app.css')
    expect(css.statusCode).toBe(200)
    expect(css.headers['content-type']).toBe('text/css; charset=utf-8')
    rmSync(dist, { recursive: true, force: true })
  })

  it('404s a missing asset that does not want a document', async () => {
    const dist = freshDist()
    const { route } = mountWebUi(dist)
    const res = await get(route, '/ui/quick-prompt/assets/missing.png')
    expect(res.statusCode).toBe(404)
    rmSync(dist, { recursive: true, force: true })
  })

  it('falls back to the SPA document for extension-less client routes', async () => {
    const dist = freshDist()
    const { route } = mountWebUi(dist)
    const res = await get(route, '/ui/quick-prompt/llm-translate', 'text/html,application/xhtml+xml')
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(String(res.body)).toContain('quick-prompt')
    rmSync(dist, { recursive: true, force: true })
  })

  it('rejects path traversal outside dist/', async () => {
    const dist = freshDist()
    const { route } = mountWebUi(dist)
    // Literal /../ and %-encoded %2e%2e segments are collapsed by the URL
    // constructor before the handler ever sees them; the payload that
    // survives to decodeURIComponent() uses %2e%2f (encoded slash), which
    // decodes to /../ and must be caught by the dist-root guard.
    const res = await get(route, '/ui/quick-prompt/%2e%2f%2e%2e%2f%2e%2e%2fetc%2fpasswd')
    expect(res.statusCode).toBe(403)
    rmSync(dist, { recursive: true, force: true })
  })

  it('405s non-GET/HEAD requests', async () => {
    const dist = freshDist()
    const { route } = mountWebUi(dist)
    const res = fakeRes()
    const req = fakeReq('POST', '/ui/quick-prompt/')
    await route.handler(req, res)
    expect(res.statusCode).toBe(405)
    rmSync(dist, { recursive: true, force: true })
  })

  it('answers spa-not-built 404 when the dist directory is absent', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'aek-quick-prompt-webui-empty-'))
    const { route } = mountWebUi(empty)
    const res = await get(route, '/ui/quick-prompt/')
    expect(res.statusCode).toBe(404)
    const body = JSON.parse(String(res.body)) as { code: string }
    expect(body.code).toBe('spa-not-built')
    expect(existsSync(join(empty, 'index.html'))).toBe(false)
    rmSync(empty, { recursive: true, force: true })
  })

  it('is a no-op for headless contexts (no webServer seam)', () => {
    const effects: Array<() => unknown> = []
    const ctx = {
      reflect: { provide(): void {} },
      [Symbol.for('cordis.isolate')]: {},
      effect(fn: () => unknown) {
        effects.push(fn)
      },
    } as unknown as Context
    registerQuickPromptWebUi(ctx)
    expect(effects).toHaveLength(0)
  })
})
