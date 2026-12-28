/**
 * Unit tests for the AI auto-release + auto-close-next switches
 * (`ai-release.mjs`, S7 + S9): the switches live in the CONTAINER manifest
 * (`<AEK_ROOT>/aek.json5`, section `aiRelease`) — a global operator fact,
 * not a per-slot file. Per-key defaults (missing / corrupt manifest /
 * absent key = `allowed: false`, `autoCloseNext: true` — the two defaults
 * are deliberately opposite), the one-shot legacy migration from the old
 * per-slot `ai-release.json5` stores, the partial-patch merge write, and
 * the host route's 428 confirm rule + partial-patch validation. No real
 * AEK_HOME is touched — the fixtures use temp directories.
 */
import { describe, expect, it, afterEach } from 'vitest'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSON5 from 'json5'
import {
  AI_RELEASE_FILE,
  AI_RELEASE_SECTION,
  aiReleasePath,
  readAiRelease,
  writeAiRelease,
} from '../ai-release.mjs'
import { registerAiReleaseApi, AI_RELEASE_API_PATH } from '../src/ai-release-api.ts'

/**
 * One temp container per test. `home` plays the role of the `aek` slot's
 * data root WITHOUT a manifest claiming it, so `containerOf(home)` = home
 * itself and: the manifest file is `<home>/aek.json5`, and the legacy
 * slot stores are `<home>/current/ai-release.json5` + `<home>/next/...`.
 */
function freshHome(): { home: string; manifestFile: string; legacy: (slot: string, doc: unknown) => string } {
  const home = mkdtempSync(join(tmpdir(), 'aek-ai-release-'))
  const manifestFile = aiReleasePath(home)
  const legacy = (slot: string, doc: unknown) => {
    const slotDir = join(home, slot)
    mkdirSync(slotDir, { recursive: true })
    const file = join(slotDir, AI_RELEASE_FILE)
    writeFileSync(file, typeof doc === 'string' ? doc : JSON.stringify(doc), 'utf8')
    return file
  }
  return { home, manifestFile, legacy }
}

/** The per-key defaults every "no usable document" path must yield. */
const DEFAULTS = { allowed: false, autoCloseNext: true }

describe('ai-release store (manifest `aiRelease` section)', () => {
  it('a missing manifest yields the per-key defaults, not an error', () => {
    const { home, manifestFile } = freshHome()
    try {
      expect(readAiRelease(home)).toEqual(DEFAULTS)
      expect(manifestFile).toBe(join(home, 'aek.json5'))
      expect(existsSync(manifestFile)).toBe(false) // a read never creates the manifest
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('a corrupt manifest falls back to the per-key defaults', () => {
    const { home, manifestFile } = freshHome()
    try {
      writeFileSync(manifestFile, '{ not json', 'utf8')
      expect(readAiRelease(home)).toEqual(DEFAULTS)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('a wrong-shape manifest (array) falls back to the per-key defaults', () => {
    const { home, manifestFile } = freshHome()
    try {
      writeFileSync(manifestFile, JSON.stringify([true, true]), 'utf8')
      expect(readAiRelease(home)).toEqual(DEFAULTS)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('a non-boolean stored value falls back key-by-key, keeping the other key', () => {
    const { home, manifestFile } = freshHome()
    try {
      writeFileSync(manifestFile, JSON.stringify({ [AI_RELEASE_SECTION]: { allowed: 'yes', autoCloseNext: false } }), 'utf8')
      expect(readAiRelease(home)).toEqual({ allowed: false, autoCloseNext: false })
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('the pre-S9 shape { allowed } keeps autoCloseNext at its default', () => {
    const { home, manifestFile } = freshHome()
    try {
      writeFileSync(manifestFile, JSON.stringify({ [AI_RELEASE_SECTION]: { allowed: true } }), 'utf8')
      expect(readAiRelease(home)).toEqual({ allowed: true, autoCloseNext: true })
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('other top-level manifest fields survive a section write (no key loss)', () => {
    const { home, manifestFile } = freshHome()
    try {
      writeFileSync(manifestFile, JSON.stringify({
        version: 1,
        slots: { aek: 'current', next: 'next' },
        dirs: { websearch: 'websearch' },
        'some-operator-key': 'kept',
      }), 'utf8')
      expect(writeAiRelease(home, { allowed: true })).toEqual({ ok: true, problems: [] })
      const doc = JSON5.parse(readFileSync(manifestFile, 'utf8'))
      expect(doc['some-operator-key']).toBe('kept')
      expect(doc.slots).toEqual({ aek: 'current', next: 'next' })
      expect(doc.dirs).toEqual({ websearch: 'websearch' })
      expect(doc[AI_RELEASE_SECTION]).toEqual({ allowed: true, autoCloseNext: true })
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('writeAiRelease round-trips partial patches, merging over the stored doc', () => {
    const { home } = freshHome()
    try {
      expect(writeAiRelease(home, { allowed: true })).toEqual({ ok: true, problems: [] })
      expect(readAiRelease(home)).toEqual({ allowed: true, autoCloseNext: true })
      // patch only autoCloseNext: the stored allowed=true must survive
      expect(writeAiRelease(home, { autoCloseNext: false })).toEqual({ ok: true, problems: [] })
      expect(readAiRelease(home)).toEqual({ allowed: true, autoCloseNext: false })
      expect(writeAiRelease(home, { autoCloseNext: true })).toEqual({ ok: true, problems: [] })
      expect(readAiRelease(home)).toEqual({ allowed: true, autoCloseNext: true })
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('rejects a non-boolean without touching the manifest', () => {
    const { home, manifestFile } = freshHome()
    try {
      const result = writeAiRelease(home, { allowed: 'on' as unknown as boolean })
      expect(result.ok).toBe(false)
      expect(result.problems.length).toBeGreaterThan(0)
      expect(existsSync(manifestFile)).toBe(false)
      expect(readAiRelease(home)).toEqual(DEFAULTS)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('rejects an empty patch and unknown keys', () => {
    const { home } = freshHome()
    try {
      expect(writeAiRelease(home, {}).ok).toBe(false)
      expect(writeAiRelease(home, { bogus: true }).ok).toBe(false)
      expect(readAiRelease(home)).toEqual(DEFAULTS)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('refuses to clobber a corrupt manifest on write', () => {
    const { home, manifestFile } = freshHome()
    try {
      writeFileSync(manifestFile, '{ not json', 'utf8')
      const result = writeAiRelease(home, { allowed: true })
      expect(result.ok).toBe(false)
      expect(result.problems.join(' ')).toContain('aek.json5')
      expect(readFileSync(manifestFile, 'utf8')).toBe('{ not json') // untouched
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

describe('ai-release legacy per-slot migration', () => {
  it('a missing manifest + legacy slot store back-fills on read (no file writes); the NEXT write persists the section and retires the legacy files', () => {
    const { home, manifestFile, legacy } = freshHome()
    try {
      const aekLegacy = legacy('current', { allowed: true })
      legacy('next', { allowed: false, autoCloseNext: false })
      // the `aek` slot (first candidate) wins the `allowed` conflict
      expect(readAiRelease(home)).toEqual({ allowed: true, autoCloseNext: false })
      // reads never create the manifest: the legacy layer is still there
      expect(existsSync(manifestFile)).toBe(false)
      expect(existsSync(aekLegacy)).toBe(true)
      // the write persists the merged section into the (new) manifest and
      // unlinks both legacy files — the one-shot migration completes here
      expect(writeAiRelease(home, { autoCloseNext: false })).toEqual({ ok: true, problems: [] })
      const doc = JSON5.parse(readFileSync(manifestFile, 'utf8'))
      expect(doc[AI_RELEASE_SECTION]).toEqual({ allowed: true, autoCloseNext: false })
      expect(existsSync(aekLegacy)).toBe(false)
      expect(existsSync(join(home, 'next', AI_RELEASE_FILE))).toBe(false)
      // a second read is a no-op on the now-empty legacy layer
      expect(readAiRelease(home)).toEqual({ allowed: true, autoCloseNext: false })
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('an explicit manifest section beats legacy values, and still retires the legacy files', () => {
    const { home, manifestFile, legacy } = freshHome()
    try {
      writeFileSync(manifestFile, JSON.stringify({ [AI_RELEASE_SECTION]: { allowed: false, autoCloseNext: true } }), 'utf8')
      const aekLegacy = legacy('current', { allowed: true })
      expect(readAiRelease(home)).toEqual({ allowed: false, autoCloseNext: true }) // manifest wins
      expect(existsSync(aekLegacy)).toBe(false) // fully superseded → unlinked on the same read
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('a write with a legacy value present picks it up and retires the legacy files', () => {
    const { home, manifestFile, legacy } = freshHome()
    try {
      const aekLegacy = legacy('current', { allowed: true })
      expect(writeAiRelease(home, { autoCloseNext: false })).toEqual({ ok: true, problems: [] })
      const doc = JSON5.parse(readFileSync(manifestFile, 'utf8'))
      expect(doc[AI_RELEASE_SECTION]).toEqual({ allowed: true, autoCloseNext: false })
      expect(existsSync(aekLegacy)).toBe(false)
      expect(readAiRelease(home)).toEqual({ allowed: true, autoCloseNext: false })
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('a write with no manifest anywhere creates the default manifest, then the section', () => {
    const { home, manifestFile, legacy } = freshHome()
    try {
      legacy('current', { allowed: true })
      expect(writeAiRelease(home, { autoCloseNext: false })).toEqual({ ok: true, problems: [] })
      const doc = JSON5.parse(readFileSync(manifestFile, 'utf8'))
      expect(doc.slots).toEqual({ aek: 'current', next: 'next' }) // the rendered default layout
      expect(doc[AI_RELEASE_SECTION]).toEqual({ allowed: true, autoCloseNext: false })
      expect(existsSync(join(home, 'current', AI_RELEASE_FILE))).toBe(false)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

describe('ai-release host route', () => {
  let fixture: { home: string; manifestFile: string }

  afterEach(() => {
    rmSync(fixture.home, { recursive: true, force: true })
  })

  /** A minimal `webServer` seam + `Context` fake, mirroring the runtime smoke. */
  type Route = { path: string; handler: (r: unknown, s: unknown) => void }
  function fakeCtx(): {
    routes: Route[]
    ctx: Parameters<typeof registerAiReleaseApi>[0]
    flush: () => void
  } {
    const routes: Route[] = []
    const effectFns: Array<() => unknown> = []
    const ctx = {
      effect(fn: () => unknown) { effectFns.push(fn) },
    } as unknown as Parameters<typeof registerAiReleaseApi>[0]
    ;(ctx as unknown as { webServer: unknown }).webServer = {
      register(route: { path: string; handler: (r: unknown, s: unknown) => void }) {
        routes.push(route)
        return () => {
          const i = routes.indexOf(route)
          if (i >= 0) routes.splice(i, 1)
        }
      },
    }
    // The real Context runs effect bodies lazily; flush them after the route
    // module has registered its effect so the handler exists on `routes`.
    const flush = (): void => {
      effectFns.splice(0).forEach(fn => fn())
    }
    return { routes, ctx, flush }
  }

  it('GET returns the per-key defaults when no manifest exists', async () => {
    fixture = freshHome()
    const { routes, ctx, flush } = fakeCtx()
    registerAiReleaseApi(ctx, { aekHome: fixture.home })
    flush()
    const route = routes.find(r => r.path === AI_RELEASE_API_PATH)
    expect(route).toBeDefined()
    const res = { statusCode: 0, setHeader() {}, end(p?: string) { this.body = p } }
    await route!.handler({ method: 'GET' }, res as never)
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(String(res.body))).toEqual({
      protocol: 'aek-ai-release/2',
      allowed: false,
      autoCloseNext: true,
    })
  })

  it('a POST without confirm: true answers 428 and writes nothing', async () => {
    fixture = freshHome()
    const { routes, ctx, flush } = fakeCtx()
    registerAiReleaseApi(ctx, { aekHome: fixture.home })
    flush()
    const route = routes.find(r => r.path === AI_RELEASE_API_PATH)!
    const res = { statusCode: 0, setHeader() {}, end(p?: string) { this.body = p } }
    await route.handler({ method: 'POST', async *[Symbol.asyncIterator]() { yield JSON.stringify({ allowed: true }) } }, res as never)
    expect(res.statusCode).toBe(428)
    expect(readAiRelease(fixture.home)).toEqual(DEFAULTS)
  })

  it('a POST patching only autoCloseNext merges over the stored allowed', async () => {
    fixture = freshHome()
    writeFileSync(fixture.manifestFile, JSON.stringify({ [AI_RELEASE_SECTION]: { allowed: true } }), 'utf8')
    const { routes, ctx, flush } = fakeCtx()
    registerAiReleaseApi(ctx, { aekHome: fixture.home })
    flush()
    const route = routes.find(r => r.path === AI_RELEASE_API_PATH)!
    const res = { statusCode: 0, setHeader() {}, end(p?: string) { this.body = p } }
    await route.handler({ method: 'POST', async *[Symbol.asyncIterator]() { yield JSON.stringify({ autoCloseNext: false, confirm: true }) } }, res as never)
    expect(res.statusCode).toBe(200)
    expect(readAiRelease(fixture.home)).toEqual({ allowed: true, autoCloseNext: false })
    expect(JSON.parse(String(res.body))).toEqual({
      protocol: 'aek-ai-release/2',
      allowed: true,
      autoCloseNext: false,
    })
  })

  it('a POST with no switch at all answers 400', async () => {
    fixture = freshHome()
    const { routes, ctx, flush } = fakeCtx()
    registerAiReleaseApi(ctx, { aekHome: fixture.home })
    flush()
    const route = routes.find(r => r.path === AI_RELEASE_API_PATH)!
    const res = { statusCode: 0, setHeader() {}, end(p?: string) { this.body = p } }
    await route.handler({ method: 'POST', async *[Symbol.asyncIterator]() { yield JSON.stringify({ confirm: true }) } }, res as never)
    expect(res.statusCode).toBe(400)
    expect(readAiRelease(fixture.home)).toEqual(DEFAULTS)
  })

  it('a POST with a non-boolean switch answers 400 and writes nothing', async () => {
    fixture = freshHome()
    const { routes, ctx, flush } = fakeCtx()
    registerAiReleaseApi(ctx, { aekHome: fixture.home })
    flush()
    const route = routes.find(r => r.path === AI_RELEASE_API_PATH)!
    const res = { statusCode: 0, setHeader() {}, end(p?: string) { this.body = p } }
    await route.handler({ method: 'POST', async *[Symbol.asyncIterator]() { yield JSON.stringify({ autoCloseNext: 'nope', confirm: true }) } }, res as never)
    expect(res.statusCode).toBe(400)
    expect(readAiRelease(fixture.home)).toEqual(DEFAULTS)
  })

  it('a full POST persists both switches', async () => {
    fixture = freshHome()
    const { routes, ctx, flush } = fakeCtx()
    registerAiReleaseApi(ctx, { aekHome: fixture.home })
    flush()
    const route = routes.find(r => r.path === AI_RELEASE_API_PATH)!
    const res = { statusCode: 0, setHeader() {}, end(p?: string) { this.body = p } }
    await route.handler({ method: 'POST', async *[Symbol.asyncIterator]() { yield JSON.stringify({ allowed: true, autoCloseNext: true, confirm: true }) } }, res as never)
    expect(res.statusCode).toBe(200)
    expect(readAiRelease(fixture.home)).toEqual({ allowed: true, autoCloseNext: true })
  })
})
