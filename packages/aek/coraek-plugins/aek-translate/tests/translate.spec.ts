/**
 * Host-face spec for `@cheezmil/aek-translate` (BQ19-5).
 *
 * Covers the layers the SPA / CLI / aux-window depend on:
 *   1. the engine — model resolution, chunking, sentinel/JSON parsing,
 *      noise stripping, expansion detection, the fetch-based pipeline
 *      (global fetch stubbed);
 *   2. `LlmTranslateStore` — seeding + `config-llm.yml` round-trip;
 *   3. `LlmTranslateService` — registration on the cordis context;
 *   4. `registerLlmTranslateApi` — the `/api/aek/translate` prefix
 *      routes (meta / llm-config / translate) through a fake `webServer`.
 *
 * Picked up by the root `pnpm test` (the vitest include matches every
 * `.spec.ts` under the coraek-plugins tests directories).
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  LlmTranslateError,
  LlmTranslateService,
  LlmTranslateStore,
  extractFirstJsonObject,
  looksLikeExpansionInsteadOfTranslation,
  parseMarkedSections,
  parseTranslateResult,
  registerLlmTranslateApi,
  resolveModelList,
  splitTextByLimit,
  stripLlmNoise,
  translateText,
  type LlmModelResolved,
} from '../src/index.ts'

// ---------- helpers ----------

function freshRoot(): string {
  return mkdtempSync(join(tmpdir(), 'aek-translate-spec-'))
}

function fakeRes(): {
  statusCode: number
  headers: Record<string, string>
  body?: string
  setHeader(k: string, v: string): void
  end(p?: string): void
} {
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
  } as unknown as Parameters<typeof registerLlmTranslateApi>[0]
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
  const svc = new LlmTranslateService(ctx, {}, root)
  svc.ensureSeeded()
  registerLlmTranslateApi(ctx, svc)
  flush()
  const route = routes.find(r => r.path === '/api/aek/translate')!
  return { ctx, provided, svc, route }
}

function testModel(overrides: Partial<LlmModelResolved> = {}): LlmModelResolved {
  return {
    id: 'm1',
    name: 'M1',
    disableThinking: false,
    baseUrl: 'http://provider.invalid/v1/chat/completions',
    apiKey: 'test-key',
    model: 'org/m1',
    vendor: undefined,
    maxOutputTokens: undefined,
    temperature: undefined,
    maxLocalInputTokens: 0,
    ...overrides,
  }
}

function sentinelReply(translation: string, phonetic = ''): string {
  return `<<<TRANSLATION>>>\n${translation}\n<<<PHONETIC>>>\n${phonetic}\n<<<END>>>`
}

/** A Response-like provider stub; records every call. */
function fakeProvider(responses: Array<() => Response | string | Promise<unknown>>) {
  let call = 0
  const stub = async (input: unknown, init: unknown): Promise<unknown> => {
    const next = responses[Math.min(call, responses.length - 1)]
    call++
    const out = typeof next === 'function' ? next() : next
    if (typeof out === 'string') {
      // String responses are raw OpenAI `content`; wrap in the provider
      // envelope the engine parses (choices[0].message.content).
      return new Response(
        JSON.stringify({ choices: [{ message: { content: out } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    return out
  }
  return { stub, count: () => call }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

// ---------- 1. engine: model resolution ----------

describe('resolveModelList', () => {
  it('flattens models[] with root fallbacks and drops unusable items', () => {
    const doc = {
      baseUrl: 'http://root',
      apiKey: 'root-key',
      vendor: 'root-vendor',
      maxLocalInputTokens: 4000,
      models: [
        { id: 'a', model: 'x/a', baseUrl: 'http://a', apiKey: 'ka' },
        { name: 'b', model: 'x/b' }, // baseUrl/apiKey fall back to root
        { id: 'c', model: 'x/c', baseUrl: 'http://c' }, // apiKey falls back
        { id: 'd', baseUrl: 'http://d' }, // no model → dropped
        { id: 'e', model: 'x/e' }, // no own baseUrl → inherits root's, kept
      ],
    }
    const list = resolveModelList(doc as never)
    expect(list.map(m => m.id)).toEqual(['a', 'b', 'c', 'e'])
    expect(list[3].baseUrl).toBe('http://root')
    expect(list[0].apiKey).toBe('ka')
    expect(list[1].baseUrl).toBe('http://root')
    expect(list[1].apiKey).toBe('root-key')
    expect(list[1].vendor).toBe('root-vendor')
    expect(list[1].maxLocalInputTokens).toBe(4000)
    expect(list[1].name).toBe('b')
    expect(list[2].apiKey).toBe('root-key')
  })

  it('accepts a root-only baseUrl+model doc as a single default entry', () => {
    const list = resolveModelList({
      baseUrl: 'http://r',
      model: 'x/r',
      apiKey: 'kr',
      temperature: 0.5,
    } as never)
    expect(list).toHaveLength(1)
    expect(list[0].id).toBe('default')
    expect(list[0].temperature).toBe(0.5)
  })

  it('returns [] for an empty / null doc', () => {
    expect(resolveModelList({})).toEqual([])
    expect(resolveModelList(null)).toEqual([])
  })

  it('reads the legacy token aliases (maxInputTokens / max_input_tokens / max_tokens)', () => {
    const list = resolveModelList({
      baseUrl: 'http://r',
      maxInputTokens: 111,
      models: [
        { id: 'a', model: 'x/a', max_input_tokens: 222, max_tokens: 55 },
        { id: 'b', model: 'x/b' },
      ],
    } as never)
    expect(list[0].maxLocalInputTokens).toBe(222)
    expect(list[0].maxOutputTokens).toBe(55)
    expect(list[1].maxLocalInputTokens).toBe(111)
  })
})

// ---------- 2. engine: text utilities ----------

describe('text utilities', () => {
  it('splitTextByLimit: limit <= 0 or text <= limit → one chunk; else fixed slices', () => {
    expect(splitTextByLimit('abcdef', 0)).toEqual(['abcdef'])
    expect(splitTextByLimit('abcdef', 10)).toEqual(['abcdef'])
    expect(splitTextByLimit('abcdefgh', 3)).toEqual(['abc', 'def', 'gh'])
    // 8 chars / 3 → 'abc','def','gh' (the aekqp page semantics)
    expect(splitTextByLimit('abcdefgh', 3).join('')).toBe('abcdefgh')
  })

  it('stripLlmNoise removes code fences, then trims', () => {
    expect(stripLlmNoise('```json\n{"a":1}\n```')).toBe('{"a":1}')
    // Leftmost-match quirk kept 1:1 with the page: the opening "\s*````"
    // branch grabs the leading space + fence before "```json" can match, so
    // an inline "json" survives the strip (page behavior — do not "fix" here).
    expect(stripLlmNoise('x ```json\n{"a":1}\n``` y')).toBe('xjson\n{"a":1} y')
  })

  it('stripLlmNoise drops whole think blocks and stray think tags', () => {
    // Built via char codes so this spec file never contains the tag bytes
    // literally (the editor/tooling in this environment mangles them).
    const open = String.fromCharCode(60) + 'think' + String.fromCharCode(62)
    const close = String.fromCharCode(60) + '/think' + String.fromCharCode(62)
    expect(stripLlmNoise(open + ' hello world end ' + close + '  hi ')).toBe('hi')
    expect(stripLlmNoise(close + ' ok')).toBe('ok')
  })

  it('parseMarkedSections extracts the two sections (or null when incomplete)', () => {
    const good = sentinelReply('hello', 'haio')
    expect(parseMarkedSections(good)).toEqual({ translation: 'hello', phonetic: 'haio' })
    expect(parseMarkedSections('<<<TRANSLATION>>>\nonly')).toBeNull()
    expect(parseMarkedSections('plain text')).toBeNull()
  })

  it('extractFirstJsonObject: pure JSON, JSON wrapped in noise, non-JSON', () => {
    expect(extractFirstJsonObject('{"translation":"t","phonetic":"p"}')).toEqual({
      translation: 't',
      phonetic: 'p',
    })
    const noisy = 'Here you go: {"translation":"hi","x":{"y":1}} hope that helps'
    expect(extractFirstJsonObject(noisy)).toEqual({ translation: 'hi', x: { y: 1 } })
    expect(extractFirstJsonObject('no json here')).toBeNull()
  })

  it('parseTranslateResult: sentinel → JSON fallback → stripped raw text', () => {
    expect(parseTranslateResult(sentinelReply('t', 'p'))).toEqual({ translation: 't', phonetic: 'p' })
    expect(parseTranslateResult('noise {"translation":"t2"} more')).toEqual({
      translation: 't2',
      phonetic: '',
    })
    const open = String.fromCharCode(60) + 'think' + String.fromCharCode(62)
    const close = String.fromCharCode(60) + '/think' + String.fromCharCode(62)
    expect(parseTranslateResult(open + ' inner ' + close + '  plain answer ')).toEqual({
      translation: 'plain answer',
      phonetic: '',
    })
  })

  it('looksLikeExpansionInsteadOfTranslation flags tutorial-style output only', () => {
    // Normal translation: false.
    expect(looksLikeExpansionInsteadOfTranslation('你好', 'Hello')).toBe(false)
    // Output introduces headings the source did not have: true.
    expect(
      looksLikeExpansionInsteadOfTranslation('hello', '## Steps\n1. one\n2. two'),
    ).toBe(true)
    // Source single line → output 4+ non-empty lines: true.
    expect(
      looksLikeExpansionInsteadOfTranslation('hi', 'a\nb\nc\nd'),
    ).toBe(true)
    // Short source (<= 120 chars) with > 4x+120 explosion: true.
    const long = 'x'.repeat(600)
    expect(looksLikeExpansionInsteadOfTranslation('hi', long)).toBe(true)
    // Long source: the 4x rule does not apply → false.
    expect(looksLikeExpansionInsteadOfTranslation('y'.repeat(500), 'z'.repeat(500))).toBe(false)
  })
})

// ---------- 3. engine: the translate pipeline (fetch stubbed) ----------

describe('translateText', () => {
  it('runs the normal attempt and parses the sentinel sections', async () => {
    const provider = fakeProvider([() => sentinelReply('Hello', 'sa-lo')])
    vi.stubGlobal('fetch', provider.stub)
    const result = await translateText('你好', {
      model: testModel(),
      from: 'Chinese',
      to: 'English',
    })
    expect(result.translation).toBe('Hello')
    expect(result.phonetic).toBe('sa-lo')
    expect(result.attempts).toBe(1)
    expect(provider.count()).toBe(1)
    expect(result.model).toBe('m1')
  })

  it('retries with the literal prompt when the first answer looks like an expansion', async () => {
    const expansion = '## How to back up\n1. Install rsync\n2. Run it\n3. Verify\n4. Done'
    const provider = fakeProvider([() => expansion, () => sentinelReply('Back up using rsync')])
    vi.stubGlobal('fetch', provider.stub)
    const result = await translateText('用rsync备份', {
      model: testModel(),
    })
    expect(result.translation).toBe('Back up using rsync')
    expect(result.attempts).toBe(2)
    expect(provider.count()).toBe(2)
  })

  it('a literal retry that no longer looks like an expansion wins over the first attempt', async () => {
    const expansion = 'a\nb\nc\nd'
    const provider = fakeProvider([() => expansion, () => sentinelReply('literal answer')])
    vi.stubGlobal('fetch', provider.stub)
    const result = await translateText('one line source', { model: testModel() })
    // 1:1 with the aekqp page (index.vue L946-952): the literal retry wins
    // whenever it no longer "looks like an expansion".
    expect(result.translation).toBe('literal answer')
    expect(result.attempts).toBe(2)
    expect(provider.count()).toBe(2)
  })

  it('an empty-sentinel translation falls back to the raw text (1:1 page quirk)', async () => {
    // The page (index.vue L938) returns stripLlmNoise(rawContent) when the
    // parsed translation is empty, so an empty-sentinel reply surfaces the
    // raw sentinel. Preserved 1:1 with the port — do not "fix" it here.
    const provider = fakeProvider([() => sentinelReply('')])
    vi.stubGlobal('fetch', provider.stub)
    const result = await translateText('hello', { model: testModel() })
    expect(result.translation).toBe(sentinelReply(''))
    expect(result.attempts).toBe(1)
  })

  it('chunks over localInputLimit and joins the results', async () => {
    const provider = fakeProvider([() => sentinelReply('part one'), () => sentinelReply('part two')])
    vi.stubGlobal('fetch', provider.stub)
    const result = await translateText('abcdefgh', {
      model: testModel(),
      localInputLimit: 4,
    })
    expect(result.translation).toBe('part one\npart two')
    expect(provider.count()).toBe(2)
  })

  it('rejects a model without an API key (code no-api-key)', async () => {
    await expect(
      translateText('hi', { model: testModel({ apiKey: '' }) }),
    ).rejects.toMatchObject({ code: 'no-api-key' })
  })

  it('surfaces provider errors as LlmTranslateError (code llm-error)', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response('boom', { status: 500, headers: { 'content-type': 'text/plain' } }),
    )
    await expect(translateText('hi', { model: testModel() })).rejects.toMatchObject({
      code: 'llm-error',
    })
  })
})

// ---------- 4. store ----------

describe('LlmTranslateStore', () => {
  it('seeds an empty config-llm.json5 once and never overwrites user data', () => {
    const root = freshRoot()
    try {
      const store = new LlmTranslateStore(root)
      const first = store.ensureSeeded()
      expect(first.createdLlmConfig).toBe(true)
      expect(existsSync(join(root, 'config-llm.json5'))).toBe(true)

      writeFileSync(join(root, 'config-llm.json5'), '"user data"')
      const second = new LlmTranslateStore(root)
      expect(second.ensureSeeded().createdLlmConfig).toBe(false)
      expect(readFileSync(join(root, 'config-llm.json5'), 'utf8')).toBe('"user data"')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('llmConfigOrEmpty: {} when missing/corrupt; setLlmConfig round-trips', () => {
    const root = freshRoot()
    try {
      const store = new LlmTranslateStore(root)
      expect(store.llmConfigOrEmpty()).toEqual({})

      writeFileSync(join(root, 'config-llm.json5'), '{ this is : not json5')
      expect(store.llmConfigOrEmpty()).toEqual({})

      const doc = {
        defaultModelId: 'm1',
        models: [{ id: 'm1', model: 'x/m1', baseUrl: 'http://p', apiKey: 'k' }],
      }
      store.setLlmConfig(doc as never)
      expect(store.llmConfigOrEmpty().defaultModelId).toBe('m1')
      expect(resolveModelList(store.llmConfigOrEmpty())).toHaveLength(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

// ---------- 5. service ----------

describe('LlmTranslateService', () => {
  it('registers itself as ctx.translate', () => {
    const { ctx, provided, flush } = fakeCtx()
    void flush
    const root = freshRoot()
    try {
      const svc = new LlmTranslateService(ctx, {}, root)
      expect(provided['translate']).toBe(svc)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

// ---------- 6. routes ----------

describe('/api/aek/translate routes', () => {
  it('GET /meta lists models WITHOUT their api keys', async () => {
    const root = freshRoot()
    try {
      const { route, svc } = booted(root)
      svc.setLlmConfig({
        defaultModelId: 'm1',
        models: [{ id: 'm1', model: 'x/m1', baseUrl: 'http://p', apiKey: 'secret-key' }],
      } as never)
      const res = fakeRes()
      await route.handler(fakeReq('GET', '/api/aek/translate/meta'), res as never)
      expect(res.statusCode).toBe(200)
      const body = JSON.parse(String(res.body)) as {
        protocol: string
        hosts: { webui: boolean; electron: boolean }
        models: Array<Record<string, unknown>>
      }
      expect(body.protocol).toBe('aek-translate/1')
      expect(body.hosts).toEqual({ webui: true, electron: true })
      expect(body.models).toHaveLength(1)
      expect(body.models[0].hasApiKey).toBe(true)
      expect(JSON.stringify(body)).not.toContain('secret-key')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('GET/PUT /llm-config round-trips; PUT rejects non-object bodies', async () => {
    const root = freshRoot()
    try {
      const { route } = booted(root)
      let res = fakeRes()
      await route.handler(
        fakeReq('PUT', '/api/aek/translate/llm-config', { defaultModelId: 'm1', models: [] }),
        res as never,
      )
      expect(res.statusCode).toBe(200)

      res = fakeRes()
      await route.handler(fakeReq('GET', '/api/aek/translate/llm-config'), res as never)
      expect(JSON.parse(String(res.body)).defaultModelId).toBe('m1')

      res = fakeRes()
      await route.handler(fakeReq('PUT', '/api/aek/translate/llm-config', [1, 2]), res as never)
      expect(res.statusCode).toBe(400)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('POST /translate: 400 on empty sourceText; 404 with no models', async () => {
    const root = freshRoot()
    try {
      const { route } = booted(root)
      let res = fakeRes()
      await route.handler(
        fakeReq('POST', '/api/aek/translate/translate', { sourceText: '   ' }),
        res as never,
      )
      expect(res.statusCode).toBe(400)

      res = fakeRes()
      await route.handler(
        fakeReq('POST', '/api/aek/translate/translate', { sourceText: 'hi' }),
        res as never,
      )
      expect(res.statusCode).toBe(404)
      expect(JSON.parse(String(res.body)).code).toBe('model-not-found')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('POST /translate runs the pipeline host-side (fetch stubbed) and answers 200', async () => {
    const root = freshRoot()
    try {
      const { route, svc } = booted(root)
      svc.setLlmConfig({
        defaultModelId: 'm1',
        models: [{ id: 'm1', model: 'x/m1', baseUrl: 'http://p', apiKey: 'k' }],
      } as never)
      const provider = fakeProvider([() => sentinelReply('translated!', 'tr')])
      vi.stubGlobal('fetch', provider.stub)

      const res = fakeRes()
      await route.handler(
        fakeReq('POST', '/api/aek/translate/translate', {
          sourceText: '你好',
          from: 'Chinese',
          to: 'English',
        }),
        res as never,
      )
      expect(res.statusCode).toBe(200)
      const body = JSON.parse(String(res.body)) as Record<string, unknown>
      expect(body.translation).toBe('translated!')
      expect(body.phonetic).toBe('tr')
      expect(body.attempts).toBe(1)
      expect(provider.count()).toBe(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('POST /translate: unknown modelId → 404; provider 500 → 422; GET → 405', async () => {
    const root = freshRoot()
    try {
      const { route, svc } = booted(root)
      svc.setLlmConfig({
        models: [{ id: 'm1', model: 'x/m1', baseUrl: 'http://p', apiKey: 'k' }],
      } as never)

      let res = fakeRes()
      await route.handler(
        fakeReq('POST', '/api/aek/translate/translate', {
          sourceText: 'hi',
          modelId: 'nope',
        }),
        res as never,
      )
      expect(res.statusCode).toBe(404)
      expect(JSON.parse(String(res.body)).code).toBe('model-not-found')

      vi.stubGlobal(
        'fetch',
        async () => new Response('nope', { status: 500, headers: { 'content-type': 'text/plain' } }),
      )
      res = fakeRes()
      await route.handler(
        fakeReq('POST', '/api/aek/translate/translate', { sourceText: 'hi' }),
        res as never,
      )
      expect(res.statusCode).toBe(422)
      expect(JSON.parse(String(res.body)).code).toBe('llm-error')

      res = fakeRes()
      await route.handler(fakeReq('GET', '/api/aek/translate/translate'), res as never)
      expect(res.statusCode).toBe(405)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('unknown sub-paths answer 404 with a machine code', async () => {
    const root = freshRoot()
    try {
      const { route } = booted(root)
      const res = fakeRes()
      await route.handler(fakeReq('GET', '/api/aek/translate/does-not-exist'), res as never)
      expect(res.statusCode).toBe(404)
      expect(JSON.parse(String(res.body)).code).toBe('unknown-route')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
