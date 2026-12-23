/**
 * Host-face spec for `@cheezmil/aek-quick-prompt` (BQ19-3).
 *
 * Covers the three layers the SPA / aux-window depend on:
 *   1. `QuickPromptConfigStore` — seeding, config merge/persist, prompt-file
 *      ops (incl. the `..` escape guard), LLM config round-trip;
 *   2. `QuickPromptService` — registration on the cordis context;
 *   3. `registerQuickPromptApi` — the `/api/aek/quick-prompt` prefix routes
 *      (meta / config / llm-config / file / directory / next-filename /
 *      latest-filename) driven through a fake `webServer` seam.
 *
 * Picked up by the root `pnpm test` (the vitest include matches every
 * `.spec.ts` under the coraek-plugins tests directories — no glob written
 * here, since a `*`+`/` pair would close this block comment early).
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  DEFAULT_QUICK_PROMPT_CONFIG,
  PathEscapeError,
  QuickPromptConfigStore,
  QuickPromptService,
  registerQuickPromptApi,
  resolvePromptPath,
  declareQuickPromptAuxWindow,
  QUICK_PROMPT_AUX_ID,
} from '../src/index.ts'

// ---------- helpers ----------

function freshRoot(): string {
  return mkdtempSync(join(tmpdir(), 'aek-quick-prompt-spec-'))
}

type FakeRes = {
  statusCode: number
  headers: Record<string, string>
  body?: string
  setHeader(k: string, v: string): void
  end(p?: string): void
}
function fakeRes(): FakeRes {
  return {
    statusCode: 0,
    headers: {},
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v
    },
    end(p?: string) {
      this.body = p
    },
  }
}

function fakeReq(method: string, url: string, body?: unknown) {
  const payload = body === undefined ? [] : [JSON.stringify(body)]
  return {
    method,
    url,
    async *[Symbol.asyncIterator]() {
      for (const piece of payload) yield piece
    },
  }
}

type Route = { kind: string; path: string; handler: (req: unknown, res: unknown) => void | Promise<void> }
function fakeCtx() {
  const provided: Record<string, unknown> = {}
  const effects: Array<() => unknown> = []
  const routes: Route[] = []
  const ctx = {
    reflect: {
      provide(name: string, svc: unknown) {
        provided[name] = svc
      },
    },
    [Symbol.for('cordis.isolate')]: {},
    effect(fn: () => unknown) {
      effects.push(fn)
    },
  } as unknown as Parameters<typeof registerQuickPromptApi>[0]
  // Sibling-service access mirrors the real Context.get (read the provided store).
  ;(ctx as unknown as { get?: (name: string, strict?: boolean) => unknown }).get = (name: string) =>
    (provided as Record<string, unknown>)[name]
  ;(ctx as unknown as { webServer: unknown }).webServer = {
    register(route: { kind: string; path: string; handler: (req: unknown, res: unknown) => void | Promise<void> }) {
      routes.push(route as unknown as Route)
      return () => {
        const i = routes.indexOf(route as unknown as Route)
        if (i >= 0) routes.splice(i, 1)
      }
    },
  }
  // The real Context runs effect bodies lazily; flush after registration.
  const flush = (): void => {
    effects.splice(0).forEach(fn => fn())
  }
  return { ctx, provided, routes, flush }
}

function booted(root: string) {
  const { ctx, provided, routes, flush } = fakeCtx()
  const svc = new QuickPromptService(ctx, {}, root)
  registerQuickPromptApi(ctx, svc)
  flush()
  const route = routes.find(r => r.path === '/api/aek/quick-prompt')!
  return { ctx, provided, route }
}

// ---------- 1. config store ----------

describe('QuickPromptConfigStore', () => {
  it('seeds the data root layout without overwriting existing user data', () => {
    const root = freshRoot()
    try {
      const store = new QuickPromptConfigStore(root)
      const first = store.ensureSeeded()
      expect(first.createdConfig).toBe(true)
      expect(first.createdLlmConfig).toBe(true)
      expect(first.createdDirs).toContain('prompts')
      expect(existsSync(join(root, 'config.json5'))).toBe(true)
      expect(existsSync(join(root, 'config-llm.json5'))).toBe(true)

      const user = readFileSync(join(root, 'config.json5'), 'utf8')
      const userLlm = readFileSync(join(root, 'config-llm.json5'), 'utf8')
      const second = new QuickPromptConfigStore(root)
      const secondReport = second.ensureSeeded()
      expect(secondReport.createdConfig).toBe(false)
      expect(secondReport.createdLlmConfig).toBe(false)
      expect(readFileSync(join(root, 'config.json5'), 'utf8')).toBe(user)
      expect(readFileSync(join(root, 'config-llm.json5'), 'utf8')).toBe(userLlm)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('falls back to defaults for a missing file; user values win on reload', () => {
    const root = freshRoot()
    try {
      const store = new QuickPromptConfigStore(root)
      expect(store.config.isPresetPromptEnabled).toBe(DEFAULT_QUICK_PROMPT_CONFIG.isPresetPromptEnabled)

      store.set({ shortcut: 'Cmd+Alt+K', appFontSizePx: 14 })
      const reloaded = new QuickPromptConfigStore(root)
      expect(reloaded.config.shortcut).toBe('Cmd+Alt+K')
      expect(reloaded.config.appFontSizePx).toBe(14)
      expect(reloaded.config.isAlwaysOnTop).toBe(DEFAULT_QUICK_PROMPT_CONFIG.isAlwaysOnTop)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('set persists immediately (aekqp set-config semantics)', () => {
    const root = freshRoot()
    try {
      const store = new QuickPromptConfigStore(root)
      store.set({ llmTranslateHistory: [{ id: 1, sourceText: 'x', translatedText: 'y' }] })
      const reloaded = new QuickPromptConfigStore(root)
      expect(reloaded.config.llmTranslateHistory?.length).toBe(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('round-trips prompt files: write/read/delete + directory listing', () => {
    const root = freshRoot()
    try {
      const store = new QuickPromptConfigStore(root)
      expect(store.writePromptFile('pages/quick-prompt-in-any-program/md/2.md', 'preset two')).toBe(true)
      store.writePromptFile('pages/quick-prompt-in-any-program/md/10.md', 'preset ten')
      expect(store.readPromptFile('pages/quick-prompt-in-any-program/md/2.md')).toBe('preset two')
      expect(store.readPromptFile('nope.md')).toBeNull()

      const dir = store.listPromptDir('pages/quick-prompt-in-any-program/md')
      expect(dir.files).toEqual(['10.md', '2.md'])

      expect(store.nextPromptFilename('pages/quick-prompt-in-any-program/md', false)).toBe(
        'pages/quick-prompt-in-any-program/md/11.md',
      )
      expect(store.latestPromptFilename('pages/quick-prompt-in-any-program/md')).toBe('10.md')

      expect(store.deletePromptFile('pages/quick-prompt-in-any-program/md/2.md')).toBe(true)
      expect(store.deletePromptFile('never-existed.md')).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('rejects relative paths that escape the data root; absolute user paths pass through', () => {
    const root = freshRoot()
    try {
      const store = new QuickPromptConfigStore(root)
      expect(() => store.readPromptFile('../outside.md')).toThrow(PathEscapeError)
      expect(() => store.writePromptFile('../../evil.md', 'x')).toThrow(PathEscapeError)
      expect(() => resolvePromptPath('../x.md', root)).toThrow(PathEscapeError)

      const abs = join(root, 'prompts', 'main-prompt.md')
      store.writePromptFile('prompts/main-prompt.md', 'main')
      expect(store.readPromptFile(abs)).toBe('main')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('llm config: empty shape when missing; replace + persist round-trip', () => {
    const root = freshRoot()
    try {
      const store = new QuickPromptConfigStore(root)
      expect(store.llmConfigOrEmpty()).toEqual({})

      const doc = {
        defaultModelId: 'm1',
        models: [
          {
            id: 'm1',
            model: 'org/m1',
            baseUrl: 'http://x/v1/chat/completions',
            apiKey: 'k',
            maxOutputTokens: 1000,
            temperature: 0.1,
          },
        ],
      }
      store.setLlmConfig(doc)
      expect(store.llmConfigOrEmpty().defaultModelId).toBe('m1')
      expect(store.llmConfigOrEmpty().models?.length).toBe(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

// ---------- 2. service ----------

describe('QuickPromptService', () => {
  it('registers itself as ctx.quickPrompt', () => {
    const { ctx, provided, flush } = fakeCtx()
    void flush
    const svc = new QuickPromptService(ctx, {}, freshRoot())
    expect(provided['quickPrompt']).toBe(svc)
    expect(svc.name).toBe('quickPrompt')
  })
})

// ---------- 3. routes ----------

describe('/api/aek/quick-prompt routes', () => {
  it('GET /meta reports protocol, data root, seeding + hosts', async () => {
    const root = freshRoot()
    try {
      const { route } = booted(root)
      const res = fakeRes()
      await route.handler(fakeReq('GET', '/api/aek/quick-prompt/meta'), res as never)
      expect(res.statusCode).toBe(200)
      const body = JSON.parse(String(res.body)) as Record<string, unknown>
      expect(body.protocol).toBe('aek-quick-prompt/1')
      expect(body.dataRoot).toBe(root)
      expect(body.hosts).toEqual({ webui: true, electron: true })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('GET/PUT /config round-trips a patch over the live document', async () => {
    const root = freshRoot()
    try {
      const { route } = booted(root)
      let res = fakeRes()
      await route.handler(fakeReq('PUT', '/api/aek/quick-prompt/config', { shortcut: 'Shift+Alt+E' }), res as never)
      expect(res.statusCode).toBe(200)
      expect(JSON.parse(String(res.body)).shortcut).toBe('Shift+Alt+E')

      res = fakeRes()
      await route.handler(fakeReq('GET', '/api/aek/quick-prompt/config'), res as never)
      expect(res.statusCode).toBe(200)
      expect(JSON.parse(String(res.body)).shortcut).toBe('Shift+Alt+E')
      expect(JSON.parse(String(res.body)).historyPanelWidth).toBe(DEFAULT_QUICK_PROMPT_CONFIG.historyPanelWidth)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('PUT /config rejects non-object bodies; DELETE gets 405', async () => {
    const root = freshRoot()
    try {
      const { route } = booted(root)
      let res = fakeRes()
      await route.handler(fakeReq('PUT', '/api/aek/quick-prompt/config'), res as never)
      expect(res.statusCode).toBe(400)

      res = fakeRes()
      await route.handler(fakeReq('DELETE', '/api/aek/quick-prompt/config'), res as never)
      expect(res.statusCode).toBe(405)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('file routes: PUT creates, GET reads, escaping paths get 403, DELETE removes', async () => {
    const root = freshRoot()
    try {
      const { route } = booted(root)
      let res = fakeRes()
      await route.handler(
        fakeReq('PUT', '/api/aek/quick-prompt/file', { path: 'prompts/main-prompt.md', content: 'hello' }),
        res as never,
      )
      expect(res.statusCode).toBe(200)
      expect(JSON.parse(String(res.body)).ok).toBe(true)

      res = fakeRes()
      await route.handler(fakeReq('GET', '/api/aek/quick-prompt/file?path=prompts%2Fmain-prompt.md'), res as never)
      expect(res.statusCode).toBe(200)
      expect(JSON.parse(String(res.body)).content).toBe('hello')

      res = fakeRes()
      await route.handler(fakeReq('GET', '/api/aek/quick-prompt/file?path=..%2Foutside.md'), res as never)
      expect(res.statusCode).toBe(403)
      expect(JSON.parse(String(res.body)).code).toBe('path-escape')

      res = fakeRes()
      await route.handler(fakeReq('DELETE', '/api/aek/quick-prompt/file?path=prompts%2Fmain-prompt.md'), res as never)
      expect(res.statusCode).toBe(200)
      expect(JSON.parse(String(res.body)).ok).toBe(true)

      res = fakeRes()
      await route.handler(fakeReq('GET', '/api/aek/quick-prompt/file?path=prompts%2Fmain-prompt.md'), res as never)
      expect(res.statusCode).toBe(404)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('directory + next/latest filename routes', async () => {
    const root = freshRoot()
    try {
      const { route } = booted(root)
      await route.handler(
        fakeReq('PUT', '/api/aek/quick-prompt/file', { path: 'prompts/1.md', content: 'a' }),
        fakeRes() as never,
      )
      await route.handler(
        fakeReq('PUT', '/api/aek/quick-prompt/file', { path: 'prompts/3.md', content: 'c' }),
        fakeRes() as never,
      )

      let res = fakeRes()
      await route.handler(fakeReq('GET', '/api/aek/quick-prompt/directory?path=prompts'), res as never)
      expect(JSON.parse(String(res.body))).toEqual({ exists: true, files: ['1.md', '3.md'] })

      res = fakeRes()
      await route.handler(fakeReq('GET', '/api/aek/quick-prompt/next-filename?path=prompts'), res as never)
      expect(JSON.parse(String(res.body)).path).toBe('prompts/4.md')

      res = fakeRes()
      await route.handler(fakeReq('GET', '/api/aek/quick-prompt/latest-filename?path=prompts'), res as never)
      expect(JSON.parse(String(res.body)).path).toBe('3.md')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('llm-config routes: GET empty shape, PUT persists', async () => {
    const root = freshRoot()
    try {
      const { route } = booted(root)
      let res = fakeRes()
      await route.handler(fakeReq('GET', '/api/aek/quick-prompt/llm-config'), res as never)
      expect(res.statusCode).toBe(200)
      expect(JSON.parse(String(res.body))).toEqual({})

      res = fakeRes()
      await route.handler(
        fakeReq('PUT', '/api/aek/quick-prompt/llm-config', { defaultModelId: 'm1', models: [] }),
        res as never,
      )
      expect(res.statusCode).toBe(200)
      expect(JSON.parse(String(res.body)).defaultModelId).toBe('m1')

      res = fakeRes()
      await route.handler(fakeReq('GET', '/api/aek/quick-prompt/llm-config'), res as never)
      expect(JSON.parse(String(res.body)).defaultModelId).toBe('m1')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('unknown sub-paths answer 404 with a machine code', async () => {
    const root = freshRoot()
    try {
      const { route } = booted(root)
      const res = fakeRes()
      await route.handler(fakeReq('GET', '/api/aek/quick-prompt/does-not-exist'), res as never)
      expect(res.statusCode).toBe(404)
      expect(JSON.parse(String(res.body)).code).toBe('unknown-route')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

// ---------- 4. aux-window declaration (BQ19-6) ----------

describe('declareQuickPromptAuxWindow', () => {
  it('declares the aekqg window from the live config defaults', () => {
    const root = freshRoot()
    try {
      const { ctx } = fakeCtx()
      const declared: Array<Record<string, unknown>> = []
      ;(ctx as unknown as { auxWindows?: unknown }).auxWindows = {
        declare(decl: Record<string, unknown>) { declared.push(decl) },
      }
      const svc = new QuickPromptService(ctx, {}, root)
      svc.ensureSeeded()
      declareQuickPromptAuxWindow(ctx, svc)
      expect(declared).toHaveLength(1)
      expect(declared[0]).toMatchObject({
        id: QUICK_PROMPT_AUX_ID,
        hotkey: 'Alt+Shift+G',
        url: '/ui/quick-prompt/',
        alwaysOnTop: true,
        // BQ29 export-defaults: the published default window width is 393
        // (quickResizePreset stays 500), not the legacy aekqp 500.
        width: 393,
        height: 800,
        plugin: 'aek-quick-prompt',
      })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('tracks hotkey/size/alwaysOnTop from the saved config', () => {
    const root = freshRoot()
    try {
      const { ctx } = fakeCtx()
      const declared: Array<Record<string, unknown>> = []
      ;(ctx as unknown as { auxWindows?: unknown }).auxWindows = {
        declare(decl: Record<string, unknown>) { declared.push(decl) },
      }
      const svc = new QuickPromptService(ctx, {}, root)
      svc.ensureSeeded()
      svc.setConfig({ shortcut: 'Cmd+Option+P', window: { width: 640, height: 480 }, isAlwaysOnTop: false })
      declareQuickPromptAuxWindow(ctx, svc)
      // BQ31: declareQuickPromptAuxWindow normalizes the stored shortcut into
      // an Electron accelerator — 'Cmd+Option+P' → 'CMD+Alt+P'.
      expect(declared.at(-1)).toMatchObject({ hotkey: 'CMD+Alt+P', width: 640, height: 480, alwaysOnTop: false })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('skips silently when the composition has no registry', () => {
    const root = freshRoot()
    try {
      const { ctx } = fakeCtx() // no auxWindows property
      const svc = new QuickPromptService(ctx, {}, root)
      svc.ensureSeeded()
      expect(() => declareQuickPromptAuxWindow(ctx, svc)).not.toThrow()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
