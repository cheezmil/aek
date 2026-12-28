import path from 'node:path'
import YAML from 'yaml'
import { SkillsManagerError } from './errors.js'
import { LEGACY_CONSUMERS, type RegistryEntry } from '../core/model/index.js'

/** Non-throwing twin of assertSafeSkillName — for callers that treat an unsafe
 *  name as an ordinary miss (the reference layer's name resolution). */
export function isSafeSkillName(name: string): boolean {
  try {
    assertSafeSkillName(name)
    return true
  } catch {
    return false
  }
}

export function assertSafeSkillName(name: string): asserts name is string {
  if (!name || name === '.' || name === '..') throw new SkillsManagerError('invalid_skill_name', `Invalid skill name: ${name}`)
  if (name.includes('/') || name.includes('\\')) throw new SkillsManagerError('invalid_skill_name', `Skill name must not contain path separators: ${name}`)
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
    throw new SkillsManagerError('invalid_skill_name', `Invalid skill name: ${name}. Use letters, numbers, dot, underscore, or dash, and start with a letter or number.`)
  }
}

/** Preset names compose into commands and category-set records, so they must
 *  stay single-token and path-safe (ADR-0019). Unlike skill names they carry no
 *  charset regex — non-ASCII names are fine; only structure is policed. */
export function assertSafePresetName(name: string): asserts name is string {
  // \s already covers the C0 whitespace controls (U+0009-U+000D); list the
  // remaining C0 bytes around them plus DEL so no control char slips through.
  if (!name || /[\u0000-\u0008\u000e-\u001f\u007f\s/\\]/.test(name)) {
    throw new SkillsManagerError(
      'invalid_preset_name',
      `Invalid preset name: "${name}". Use a non-empty name without whitespace, control, or path-separator characters.`,
    )
  }
}

export function assertPathInside(child: string, parent: string) {
  const resolvedChild = path.resolve(child)
  const resolvedParent = path.resolve(parent)
  if (resolvedChild !== resolvedParent && !resolvedChild.startsWith(resolvedParent + path.sep)) {
    throw new SkillsManagerError('path_escape', `Path escape blocked: ${resolvedChild} is not inside ${resolvedParent}`, { child: resolvedChild, parent: resolvedParent })
  }
}

/** Whether a value is one of the legacy consumer words (agents/claude) — the migration bridge's recognition test. */
export function isLegacyConsumer(value: string): boolean {
  return (LEGACY_CONSUMERS as readonly string[]).includes(value)
}

/**
 * Parse desired/default agent tags. Catalog membership is NOT checked here —
 * callers at the catalog boundary (API endpoints) validate ids against the
 * snapshot; legacy words always fail there, with migrate-consumers as the
 * only path for old values.
 */
export function parseAgentTags(
  values: readonly string[] | undefined,
  fallback?: readonly string[],
  options: { allowEmpty?: boolean } = {},
): string[] {
  const raw = values !== undefined ? values : fallback
  if (!raw || raw.length === 0) {
    if (options.allowEmpty) return []
    throw new SkillsManagerError('missing_agents', 'At least one agent id is required.')
  }
  const invalid = raw.map(String).filter(value => !/^[a-z0-9][a-z0-9-]*$/.test(value) || isLegacyConsumer(value))
  if (invalid.length > 0) {
    throw new SkillsManagerError('invalid_agent', `Invalid agent id(s): ${invalid.join(', ')}. Agent ids come from the catalog (kebab-case, e.g. claude-code). Legacy values (agents/claude) must go through \`aeksm migrate-consumers\`.`)
  }
  return [...new Set(raw.map(String))].sort()
}

export function normalizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.map(item => String(item).trim()).filter(Boolean))].sort()
}

export type SkillMarkdownMetadata = {
  name?: string
  title?: string
  description?: string
}

export function parseSkillMarkdownMetadata(text: string): SkillMarkdownMetadata {
  const match = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/)
  if (!match) return {}
  const parsed = YAML.parse(match[1]) as Record<string, unknown> | null
  if (!parsed || typeof parsed !== 'object') return {}
  const metadata: SkillMarkdownMetadata = {}
  if (typeof parsed.name === 'string') {
    const name = parsed.name.trim()
    assertSafeSkillName(name)
    metadata.name = name
  }
  if (typeof parsed.title === 'string') metadata.title = parsed.title.trim()
  if (typeof parsed.description === 'string') metadata.description = parsed.description.trim()
  return metadata
}

/**
 * Non-throwing frontmatter parseability check (fail-closed twin of
 * `parseSkillMarkdownMetadata`, added after the 2026-12-29 macos-launchd-diagnose
 * incident: an unquoted YAML scalar containing `:` — e.g. `description: …
 * Bootstrap failed: 5: …` — makes `YAML.parse` throw `BLOCK_AS_IMPLICIT_KEY`,
 * and one such file must be pinpointed, never allowed to take a whole-scan or
 * whole-library read path down. Callers: the `aeksm check` gate, agent-adopt
 * (rejects moving an unparseable skill into the hub), init's per-directory
 * `invalid` report, and the cost ledger (degrades the entry instead of throwing).
 */
export type SkillFrontmatterCheck =
  | { ok: true; metadata: SkillMarkdownMetadata }
  | { ok: false; message: string; fileLine: number; fileColumn: number }

export function checkSkillFrontmatter(text: string): SkillFrontmatterCheck {
  try {
    return { ok: true, metadata: parseSkillMarkdownMetadata(text) }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
      ...frontmatterErrorPosition(text, error),
    }
  }
}

/**
 * File coordinates of a frontmatter parse failure. The parser sees the text
 * between the opening `---` and closing `---` as its own line 1+, so the file
 * line is parser line + 1 (the opening `---`). YAMLError carries `linePos`;
 * the message embeds `at line N, column M` as a fallback. A name-assertion
 * failure (no yaml position) points at the frontmatter start.
 */
function frontmatterErrorPosition(text: string, error: unknown): { fileLine: number; fileColumn: number } {
  const err = error as { linePos?: Array<{ line?: unknown; column?: unknown }> }
  let parserLine: number | undefined
  let parserColumn: number | undefined
  if (Array.isArray(err?.linePos) && err.linePos.length > 0) {
    if (typeof err.linePos[0].line === 'number') parserLine = err.linePos[0].line
    if (typeof err.linePos[0].column === 'number') parserColumn = err.linePos[0].column
  }
  if (parserLine === undefined) {
    const embedded = String(error instanceof Error ? error.message : error).match(/at line (\d+), column (\d+)/)
    if (embedded !== null) {
      parserLine = Number(embedded[1])
      parserColumn = Number(embedded[2])
    }
  }
  if (parserLine === undefined) {
    // No parse position (e.g. `invalid_skill_name` from assertSafeSkillName):
    // point at the frontmatter's `name:` line when present, else its start.
    const nameLine = text.split('\n').findIndex(line => /^name:/.test(line))
    return { fileLine: nameLine >= 0 ? nameLine + 1 : 1, fileColumn: 1 }
  }
  return { fileLine: parserLine + 1, fileColumn: parserColumn ?? 1 }
}

export type RegistrySafePatch = Pick<RegistryEntry, 'title' | 'category' | 'tags' | 'categories' | 'consumers' | 'source' | 'description'>

export function validateRegistrySafePatch(patch: Partial<RegistrySafePatch>): Partial<RegistrySafePatch> {
  const next: Partial<RegistrySafePatch> = {}
  if ('title' in patch && patch.title !== undefined) next.title = String(patch.title).trim()
  if ('category' in patch && patch.category !== undefined) next.category = String(patch.category).trim() || 'experimental'
  if ('tags' in patch && patch.tags !== undefined) next.tags = normalizeTags(patch.tags)
  if ('categories' in patch && patch.categories !== undefined) next.categories = normalizeTags(patch.categories)
  if ('consumers' in patch && patch.consumers !== undefined) next.consumers = parseAgentTags(patch.consumers, undefined, { allowEmpty: true })
  if ('description' in patch && patch.description !== undefined) next.description = String(patch.description).trim()
  if ('source' in patch && patch.source !== undefined) {
    const source = patch.source || {}
    const nextSource: Record<string, unknown> = { ...source }
    // Convert only the keys the caller actually provided; untouched keys stay absent
    // so the merge preserves what the entry already records. `type` joined with
    // the frontmatter evidence reader (ADR-0017): its github.com→`github` host
    // mapping is the first evidence path that distinguishes it from `git`.
    for (const key of ['type', 'url', 'subpath', 'ref', 'upstream_commit', 'upstream_tree', 'upstream_digest', 'upstream_content_sha', 'baseline_hash', 'upstream_etag', 'upstream_last_modified'] as const) {
      if (source[key] !== undefined) nextSource[key] = source[key] ? String(source[key]) : null
    }
    next.source = nextSource as RegistrySafePatch['source']
  }
  return next
}
