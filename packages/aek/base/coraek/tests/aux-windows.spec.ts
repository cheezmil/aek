import { describe, expect, it } from 'vitest'
import {
  AUX_WINDOWS_API_PATH,
  AUX_WINDOWS_PROTOCOL,
  AuxWindowRegistryService,
  registerAuxWindowsApi,
  type AuxWindowDeclaration,
} from '../src/aux-windows-api.ts'

/**
 * Route-level composition test for the aux-windows seam (BQ19-2): the real
 * route module + the real registry service, with the webServer seam and the
 * ctx effect machinery stubbed to the narrow surface the module uses (same
 * convention as `capability-api.spec.ts`).
 */

interface FakeRes {
  statusCode: number
  headers: Record<string, string>
  setHeader(key: string, value: string): void
  end(payload?: string): void
  ended?: string
}

function fakeRes(): FakeRes {
  return {
    statusCode: 0,
    headers: {},
    setHeader(key, value) {
      this.headers[key] = value
    },
    end(payload) {
      this.ended = payload
    },
  }
}

function fakeReflect() {
  const provided = new Map<string, unknown>()
  return {
    reflect: {
      provide(name: string, value: unknown): void {
        provided.set(name, value)
      },
    },
    provided,
  }
}

/** A minimal composition context mirroring the real effect semantics. */
function fakeCtx() {
  const routes: { kind: string; path: string; handler: (req: unknown, res: unknown) => unknown }[] = []
  const disposers: (() => void)[] = []
  const { reflect, provided } = fakeReflect()
  const ctx = {
    reflect,
    webServer: {
      register(route: { kind: string; path: string; handler: (req: unknown, res: unknown) => unknown }) {
        routes.push(route)
        return () => {
          const index = routes.indexOf(route)
          if (index !== -1) routes.splice(index, 1)
        }
      },
    },
    effect(execute: () => (() => void) | undefined, _label: string): void {
      const disposer = execute()
      if (disposer !== undefined) disposers.push(disposer)
    },
  }
  return {
    ctx,
    routes,
    provided,
    stopAll: () => disposers.forEach(dispose => dispose()),
  }
}

describe('aux-windows api', () => {
  it('registers exactly one route and disposes it', () => {
    const harness = fakeCtx()
    const registry = new AuxWindowRegistryService(harness.ctx as never)
    registerAuxWindowsApi(harness.ctx as never, { registry })
    expect(harness.routes.map(route => route.path)).toEqual([AUX_WINDOWS_API_PATH])
    expect(harness.provided.get('auxWindows')).toBe(registry)
    harness.stopAll()
    expect(harness.routes).toEqual([])
  })

  it('is a no-op without the webServer seam', () => {
    const { ctx, routes } = fakeCtx()
    delete (ctx as { webServer?: unknown }).webServer
    const registry = new AuxWindowRegistryService(ctx as never)
    registerAuxWindowsApi(ctx as never, { registry })
    expect(routes).toEqual([])
  })

  it('GET answers the merged manifest with the protocol id', async () => {
    const harness = fakeCtx()
    const registry = new AuxWindowRegistryService(harness.ctx as never)
    registerAuxWindowsApi(harness.ctx as never, { registry })
    const decl: AuxWindowDeclaration = {
      id: 'aekqg',
      title: 'AEK 快速提示',
      hotkey: 'Shift+Alt+D',
      url: '/ui/quick-prompt/',
      width: 560,
      height: 720,
      alwaysOnTop: true,
      plugin: '@cheezmil/aek-quick-prompt',
    }
    registry.declare(decl)

    const route = harness.routes.find(candidate => candidate.path === AUX_WINDOWS_API_PATH)
    expect(route).toBeDefined()
    const res = fakeRes()
    await route?.handler({ method: 'GET' } as never, res as never)
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('application/json')
    const body = JSON.parse(String(res.ended)) as { protocol: string; windows: unknown[] }
    expect(body.protocol).toBe(AUX_WINDOWS_PROTOCOL)
    expect(body.windows).toEqual([decl])
  })

  it('re-declaring by id replaces in place; undeclare removes', () => {
    const registry = new AuxWindowRegistryService(fakeCtx().ctx as never)
    registry.declare({ id: 'aekqg', title: 'old', hotkey: 'Shift+Alt+D', url: '/ui/quick-prompt/' })
    registry.declare({ id: 'other', title: 'x', hotkey: 'Shift+Alt+E', url: '/ui/other/' })
    registry.declare({ id: 'aekqg', title: 'new', hotkey: 'Shift+Alt+D', url: '/ui/quick-prompt/' })
    expect(registry.list().map(w => w.title)).toEqual(['new', 'x'])
    registry.undeclare('aekqg')
    registry.undeclare('aekqg') // idempotent
    expect(registry.list().map(w => w.id)).toEqual(['other'])
  })

  it('non-GET answers 405', async () => {
    const harness = fakeCtx()
    registerAuxWindowsApi(harness.ctx as never, { registry: new AuxWindowRegistryService(harness.ctx as never) })
    const route = harness.routes.find(candidate => candidate.path === AUX_WINDOWS_API_PATH)
    const res = fakeRes()
    await route?.handler({ method: 'POST' } as never, res as never)
    expect(res.statusCode).toBe(405)
  })
})
