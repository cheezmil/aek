/**
 * Specs for the dev-web auto-reload switch (`dev-auto-reload.mjs`, the
 * script/agent-readable fact) and the host route that persists it
 * (`src/dev-auto-reload-api.ts`).
 *
 * Unlike `ai-release` (safety-default OFF), this switch is ON by default:
 * "reload the dev shell when a dev-web build lands" is the expected dev-loop
 * behavior, so a missing / corrupt fact reads as `autoReload: true`.
 *
 * The store writes are non-throwing: they answer `{ ok, problems }` (the same
 * convention as `ai-release.mjs` / `build-flags.mjs`), so a bad input leaves
 * the file untouched. The route is the sibling contract: a single handler
 * dispatching by `req.method` on `DEV_AUTO_RELOAD_API_PATH` — GET reads the
 * switch + the dev reload stamp; POST writes the switch and requires
 * `confirm: true` (428 without it, 400 on a non-boolean). No real AEK_HOME is
 * touched — the store uses a temp directory.
 */
import { describe, expect, it, afterEach } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEV_AUTO_RELOAD_DEFAULTS,
  devAutoReloadPath,
  devReloadStampPath,
  readDevAutoReload,
  readDevReloadStamp,
  writeDevAutoReload,
  writeDevReloadStamp,
} from '../dev-auto-reload.mjs'
import { DEV_AUTO_RELOAD_API_PATH, registerDevAutoReloadApi } from '../src/dev-auto-reload-api.ts'

/** One temp AEK home per test. */
function freshHome(): string {
  return mkdtempSync(join(tmpdir(), 'aek-dev-auto-reload-'))
}

const readJson = (home: string): unknown => JSON.parse(readFileSync(devAutoReloadPath(home), 'utf8')) as unknown

describe('dev-auto-reload store', () => {
  let home: string

  afterEach(() => {
    rmSync(home, { recursive: true, force: true })
  })

  it('a missing file yields the ON-by-default switch', () => {
    home = freshHome()
    expect(readDevAutoReload(home)).toEqual({ autoReload: true })
    expect(readDevAutoReload(home)).toEqual(DEV_AUTO_RELOAD_DEFAULTS)
    expect(join(home, 'dev-auto-reload.json5')).toBe(devAutoReloadPath(home))
  })

  it('the default is ON, NOT the OFF safety default of ai-release', () => {
    home = freshHome()
    expect(readDevAutoReload(home).autoReload).toBe(true)
  })

  it('a corrupt file falls back to the default', () => {
    home = freshHome()
    writeFileSync(devAutoReloadPath(home), '{ not json', 'utf8')
    expect(readDevAutoReload(home)).toEqual({ autoReload: true })
  })

  it('a wrong-shape document falls back to the default', () => {
    home = freshHome()
    writeFileSync(devAutoReloadPath(home), JSON.stringify([true]), 'utf8')
    expect(readDevAutoReload(home)).toEqual({ autoReload: true })
  })

  it('a non-boolean stored value keeps the default', () => {
    home = freshHome()
    writeFileSync(devAutoReloadPath(home), JSON.stringify({ autoReload: 'yes' }), 'utf8')
    expect(readDevAutoReload(home)).toEqual({ autoReload: true })
  })

  it('writeDevAutoReload round-trips a written switch', () => {
    home = freshHome()
    expect(writeDevAutoReload(home, false)).toEqual({ ok: true, problems: [] })
    expect(readJson(home)).toEqual({ autoReload: false })
    expect(readDevAutoReload(home)).toEqual({ autoReload: false })
    expect(writeDevAutoReload(home, true)).toEqual({ ok: true, problems: [] })
    expect(readDevAutoReload(home)).toEqual({ autoReload: true })
  })

  it('a non-boolean switch is refused without touching the file', () => {
    home = freshHome()
    const result = writeDevAutoReload(home, 'yes' as unknown as boolean)
    expect(result.ok).toBe(false)
    expect(result.problems.length).toBeGreaterThan(0)
    expect(existsSync(devAutoReloadPath(home))).toBe(false)
    expect(readDevAutoReload(home)).toEqual({ autoReload: true })
  })

  it('an empty home is refused without writing', () => {
    const result = writeDevAutoReload('', false)
    expect(result.ok).toBe(false)
    expect(result.problems.length).toBeGreaterThan(0)
  })

  it('a missing reload stamp reads as null, not an error', () => {
    home = freshHome()
    expect(existsSync(devReloadStampPath(home))).toBe(false)
    expect(readDevReloadStamp(home)).toBeNull()
  })

  it('writeDevReloadStamp round-trips a string stamp', () => {
    home = freshHome()
    expect(writeDevReloadStamp(home, '1799999999999')).toEqual({ ok: true, problems: [] })
    expect(JSON.parse(readFileSync(devReloadStampPath(home), 'utf8'))).toEqual({ ts: '1799999999999' })
    expect(readDevReloadStamp(home)).toBe('1799999999999')
  })

  it('a corrupt reload stamp reads as null', () => {
    home = freshHome()
    writeFileSync(devReloadStampPath(home), '{ not valid json', 'utf8')
    expect(readDevReloadStamp(home)).toBeNull()
  })
})

describe('dev auto-reload host route', () => {
  let home: string

  afterEach(() => {
    rmSync(home, { recursive: true, force: true })
  })

  /**
   * A minimal `webServer` seam + `Context` fake, mirroring `ai-release.spec.ts`:
   * the route module wraps `server.register` in a `ctx.effect` body that runs
   * lazily, so the handler only lands on `routes` after `flush()` runs the
   * queued effect.
   */
  type Route = { path: string; handler: (r: unknown, s: unknown) => void }
  function fakeCtx(includeWebServer = true): {
    routes: Route[]
    ctx: Parameters<typeof registerDevAutoReloadApi>[0]
    flush: () => void
  } {
    const routes: Route[] = []
    const effectFns: Array<() => unknown> = []
    const ctx = {
      effect(fn: () => unknown) { effectFns.push(fn) },
    } as unknown as Parameters<typeof registerDevAutoReloadApi>[0]
    if (includeWebServer) {
      ;(ctx as unknown as { webServer: unknown }).webServer = {
        register(route: Route) {
          routes.push(route)
          return () => {
            const i = routes.indexOf(route)
            if (i >= 0) routes.splice(i, 1)
          }
        },
      }
    }
    const flush = (): void => { effectFns.splice(0).forEach(fn => fn()) }
    return { routes, ctx, flush }
  }

  type FakeRes = { statusCode: number; setHeader(k: string, v: string): void; end(payload?: string): void; body?: string }
  const res = (): FakeRes => ({ statusCode: 0, setHeader() {}, end(payload?: string) { this.body = payload } })

  it('is a no-op when the host has no webServer seam', () => {
    home = freshHome()
    const { routes, ctx } = fakeCtx(false)
    expect(() => registerDevAutoReloadApi(ctx, { aekHome: home })).not.toThrow()
    expect(routes).toHaveLength(0)
  })

  it('registers a dispatching handler on the seam after flush', () => {
    home = freshHome()
    const { routes, ctx, flush } = fakeCtx()
    registerDevAutoReloadApi(ctx, { aekHome: home })
    flush()
    expect(routes.map(r => r.path)).toEqual([DEV_AUTO_RELOAD_API_PATH])
  })

  it('GET returns the ON default + a null stamp for a fresh home', async () => {
    home = freshHome()
    const { routes, ctx, flush } = fakeCtx()
    registerDevAutoReloadApi(ctx, { aekHome: home })
    flush()
    const body = res()
    await routes[0].handler({ method: 'GET' }, body as never)
    expect(body.statusCode).toBe(200)
    expect(JSON.parse(String(body.body))).toEqual({ protocol: 'aek-dev-auto-reload/1', autoReload: true, stamp: null })
  })

  it('a POST without confirm: true answers 428 and writes nothing', async () => {
    home = freshHome()
    const { routes, ctx, flush } = fakeCtx()
    registerDevAutoReloadApi(ctx, { aekHome: home })
    flush()
    const body = res()
    await routes[0].handler({ method: 'POST', async *[Symbol.asyncIterator]() { yield JSON.stringify({ autoReload: false }) } }, body as never)
    expect(body.statusCode).toBe(428)
    expect(existsSync(devAutoReloadPath(home))).toBe(false)
    expect(readDevAutoReload(home)).toEqual({ autoReload: true })
  })

  it('a confirmed POST persists the switch and the next GET reflects it', async () => {
    home = freshHome()
    const { routes, ctx, flush } = fakeCtx()
    registerDevAutoReloadApi(ctx, { aekHome: home })
    flush()
    const body = res()
    await routes[0].handler({ method: 'POST', async *[Symbol.asyncIterator]() { yield JSON.stringify({ autoReload: false, confirm: true }) } }, body as never)
    expect(body.statusCode).toBe(200)
    expect(readJson(home)).toEqual({ autoReload: false })
    const read = res()
    await routes[0].handler({ method: 'GET' }, read as never)
    expect(JSON.parse(String(read.body)).autoReload).toBe(false)
  })

  it('a POST with no switch answers 400', async () => {
    home = freshHome()
    const { routes, ctx, flush } = fakeCtx()
    registerDevAutoReloadApi(ctx, { aekHome: home })
    flush()
    const body = res()
    await routes[0].handler({ method: 'POST', async *[Symbol.asyncIterator]() { yield JSON.stringify({ confirm: true }) } }, body as never)
    expect(body.statusCode).toBe(400)
    expect(readDevAutoReload(home)).toEqual({ autoReload: true })
  })

  it('a POST with a non-boolean switch answers 400 and writes nothing', async () => {
    home = freshHome()
    const { routes, ctx, flush } = fakeCtx()
    registerDevAutoReloadApi(ctx, { aekHome: home })
    flush()
    const body = res()
    await routes[0].handler({ method: 'POST', async *[Symbol.asyncIterator]() { yield JSON.stringify({ autoReload: 'yes', confirm: true }) } }, body as never)
    expect(body.statusCode).toBe(400)
    expect(readDevAutoReload(home)).toEqual({ autoReload: true })
  })

  it('GET exposes a written reload stamp', async () => {
    home = freshHome()
    writeDevReloadStamp(home, '1234')
    const { routes, ctx, flush } = fakeCtx()
    registerDevAutoReloadApi(ctx, { aekHome: home })
    flush()
    const body = res()
    await routes[0].handler({ method: 'GET' }, body as never)
    expect(JSON.parse(String(body.body)).stamp).toBe('1234')
  })
})
