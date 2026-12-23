import path from 'node:path'
import JSON5 from 'json5'
import YAML from 'yaml'
import { type PresetEntry, type Registry, type RegistryEntry, type Skill, type SkillName, type SkillHome } from '../model/index.js'
import type { FileSystemPort } from '../ports/filesystem.js'
import { SkillsManagerError } from '../../shared/errors.js'
import { assertPathInside, assertSafePresetName, assertSafeSkillName, isLegacyConsumer, normalizeTags, parseAgentTags, validateRegistrySafePatch, type RegistrySafePatch } from '../../shared/validation.js'
import { registryLegacyFile } from './skill-home-service.js'
import type { FrontmatterMirrorService } from './frontmatter-mirror.js'
import { treeContentSha } from './tree-content-hash.js'

/** Pre-write registry snapshots kept under `<hub>/.backups/registry-snapshots/`. */
const REGISTRY_SNAPSHOT_RETENTION = 50

export class RegistryService {
  constructor(
    private readonly fs: FileSystemPort,
    private readonly home: SkillHome,
    private readonly mirror: FrontmatterMirrorService,
  ) {}

  /** Which registry file this hub has right now: the JSON5 file, the pre-JSON5
   *  YAML twin, or nothing. */
  private registrySource(): string | null {
    if (this.fs.exists(this.home.registryFile)) return this.home.registryFile
    const legacy = registryLegacyFile(this.home.registryFile)
    return this.fs.exists(legacy) ? legacy : null
  }

  load(): Registry {
    const source = this.registrySource()
    if (source === null) return { skills: {} }
    // JSON5 files parse as JSON5 (a superset of JSON, so canonical snapshots
    // round-trip); the legacy twin still parses as YAML.
    const parsed: unknown = source === this.home.registryFile
      ? JSON5.parse(this.fs.readText(source))
      : YAML.parse(this.fs.readText(source))
    const registry = parsed && typeof parsed === 'object' ? (parsed as Registry) : { skills: {} }
    // One-shot cutover: a hub still on its pre-JSON5 twin migrates in place.
    if (source !== this.home.registryFile) {
      this.fs.writeText(this.home.registryFile, `${JSON.stringify(registry, null, 2)}\n`)
      this.fs.removeFileOrSymlink(source)
    }
    if (!registry.skills) return { ...registry, skills: {} }
    const legacy = Object.entries(registry.skills || {})
      .filter(([, entry]) => (entry.consumers || []).some(value => isLegacyConsumer(value)))
      .map(([name]) => name)
    if (legacy.length > 0) {
      throw new SkillsManagerError('legacy_consumer_tags', `registry.json5 still uses legacy consumer tags (agents/claude) on: ${legacy.join(', ')}. Run \`aeksm migrate-consumers\` to migrate them to catalog agent ids.`)
    }
    return registry
  }

  save(registry: Registry) {
    this.fs.makeDirectory(this.home.root)
    // Presets ride the same file as skills entries (ADR-0019); the key is
    // omitted while empty so a preset-less hub reads exactly as before.
    const presets = registry.presets && Object.keys(registry.presets).length > 0 ? { presets: registry.presets } : {}
    const next = `${JSON.stringify({ skills: registry.skills || {}, ...presets }, null, 2)}\n`
    const source = this.registrySource()
    const legacy = registryLegacyFile(this.home.registryFile)
    const current = source === null ? '' : this.fs.readText(source)
    // Snapshot the previous version only when the content actually changes,
    // so idempotent re-projection saves stay churn-free (ADR: registry safety).
    if (next !== current) this.snapshotRegistry(current)
    this.fs.writeText(this.home.registryFile, next)
    if (source === legacy) this.fs.removeFileOrSymlink(legacy)
  }

  /**
   * Pre-write safety net: keep the last N registry.json5 versions under
   * `<hub>/.backups/registry-snapshots/`. A manual restore is
   * `cp .backups/registry-snapshots/registry-<ts>.json5 registry.json5`.
   * Pre-JSON5 `.yaml` snapshots keep pruning under the same retention.
   */
  private snapshotRegistry(previous: string): void {
    const dir = path.join(this.home.root, '.backups', 'registry-snapshots')
    this.fs.makeDirectory(dir)
    if (previous.trim().length > 0) {
      let stamp = new Date().toISOString().replace(/[:.]/g, '-')
      let candidate = path.join(dir, `registry-${stamp}.json5`)
      for (let i = 2; this.fs.exists(candidate); i += 1) candidate = path.join(dir, `registry-${stamp}-${i}.json5`)
      this.fs.writeText(candidate, previous)
    }
    const names = this.fs
      .readDirectory(dir)
      .map(entry => entry.name)
      .filter(name => name.startsWith('registry-') && (name.endsWith('.json5') || name.endsWith('.yaml') || name.endsWith('.yml')))
      .sort()
    for (const name of names.slice(0, Math.max(0, names.length - REGISTRY_SNAPSHOT_RETENTION))) {
      this.fs.removeFileOrSymlink(path.join(dir, name))
    }
  }

  skillDir(skill: SkillName) {
    assertSafeSkillName(skill)
    const dir = path.resolve(this.home.skillsDir, skill)
    assertPathInside(dir, this.home.skillsDir)
    return dir
  }

  skillMdPath(skill: SkillName) {
    return path.join(this.skillDir(skill), 'SKILL.md')
  }

  skillExists(skill: SkillName) {
    return this.fs.kind(this.skillMdPath(skill)) === 'file'
  }

  listCanonicalSkills(): SkillName[] {
    if (this.fs.kind(this.home.skillsDir) !== 'directory') return []
    return this.fs.readDirectory(this.home.skillsDir)
      .filter(entry => entry.kind === 'directory' && !entry.name.startsWith('.') && this.skillExists(entry.name))
      .map(entry => entry.name)
      .sort()
  }

  listSkills(options: { consumer?: string; category?: string } = {}): Skill[] {
    const registry = this.load()
    return Object.entries(registry.skills || {})
      .filter(([name]) => this.skillExists(name))
      .map(([name, entry]) => this.toSkill(name, entry))
      .filter(skill => !options.consumer || skill.consumers.includes(options.consumer))
      .filter(skill => !options.category || skill.category === options.category)
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  getEntry(skill: SkillName): RegistryEntry | undefined {
    return this.load().skills[skill]
  }


  listSkillFiles(skill: SkillName) {
    const root = this.skillDir(skill)
    const files: string[] = []
    const walk = (dir: string) => {
      if (this.fs.kind(dir) !== 'directory') return
      for (const entry of this.fs.readDirectory(dir)) {
        const full = path.join(dir, entry.name)
        if (entry.kind === 'directory') walk(full)
        else if (entry.kind === 'file' || entry.kind === 'symlink') files.push(path.relative(root, full).split(path.sep).join('/'))
      }
    }
    walk(root)
    return files.sort()
  }

  ensureEntry(skill: SkillName, patch: Partial<RegistryEntry> = {}) {
    return this.ensureEntries([{ skill, patch }])[0]
  }

  /** Batch ensure: one registry load + one save for N entries, instead of N full-file round trips. */
  ensureEntries(items: ReadonlyArray<{ skill: SkillName; patch: Partial<RegistryEntry> }>) {
    for (const item of items) assertSafeSkillName(item.skill)
    const registry = this.load()
    registry.skills ||= {}
    const skills = { ...registry.skills }
    for (const item of items) {
      skills[item.skill] = this.defaultEntry(item.skill, { ...(skills[item.skill] || {}), ...item.patch })
    }
    this.captureUrlContentAnchors(skills, items)
    this.save({ ...registry, skills })
    this.reprojectMirrors(skills, items)
    return items.map(item => skills[item.skill])
  }

  /** Pre-mirror anchor capture (ADR-0016/0017): a url-kind row's implicit
   *  update anchor used to be the hub fingerprint — the frontmatter mirror
   *  projection below changes the hub tree, so the anchor must be made
   *  explicit BEFORE any write point projects. Rows that already carry an
   *  anchor (every install/update since ADR-0017) pass through untouched;
   *  installs provide the authoritative upstream hash themselves, so this only
   *  heals legacy rows whose tree has not yet been mirrored. */
  private captureUrlContentAnchors(skills: Registry['skills'], items: ReadonlyArray<{ skill: SkillName }>) {
    for (const item of items) {
      const entry = skills[item.skill]
      if (entry.source?.type !== 'url' || entry.source.upstream_content_sha) continue
      const anchor = treeContentSha(this.fs, this.skillDir(item.skill))
      if (anchor) entry.source = { ...entry.source, upstream_content_sha: anchor }
    }
  }

  /** ADR-0017: the registry is the source of truth and the SKILL.md
   *  frontmatter its portable one-way mirror — every entry persisted through
   *  ensureEntries reprojects its source evidence into the skill file. This
   *  is the single choke point behind all five source write points (install
   *  / update / edit --source-* / provenance adopt / detection calibration),
   *  and it also rides title/category edits, where an unchanged source makes
   *  it an idempotent no-op. Reprojection follows save deliberately: if it
   *  fails the SoT is intact and the mirror heals at the next write point.
   *  Mirror-less kinds (archive/local), missing files, and the seeded
   *  manager skill stay untouched; a dirty mirror never survives a write
   *  (US11). */
  private reprojectMirrors(skills: Registry['skills'], items: ReadonlyArray<{ skill: SkillName }>) {
    for (const item of items) {
      const source = skills[item.skill]?.source
      if (source) this.mirror.projectForSkill(item.skill, this.skillMdPath(item.skill), source)
    }
  }

  removeEntry(skill: SkillName) {
    const registry = this.load()
    if (!registry.skills?.[skill]) return
    const skills = { ...registry.skills }
    delete skills[skill]
    this.save({ ...registry, skills })
  }

  editSafeFields(skill: SkillName, patch: Partial<RegistrySafePatch>) {
    const safePatch = validateRegistrySafePatch(patch)
    const existing = this.getEntry(skill) || this.defaultEntry(skill)
    return this.ensureEntry(skill, {
      ...existing,
      ...safePatch,
      source: safePatch.source ? { ...(existing.source || {}), ...safePatch.source } : existing.source,
    })
  }

  /** Replace the whole category list (same semantics as `edit --categories`, ADR-0015). */
  setCategories(skill: SkillName, categories: readonly string[]) {
    return this.editSafeFields(skill, { categories: [...categories] })
  }

  addCategories(skill: SkillName, categories: readonly string[]) {
    const current = this.getEntry(skill)?.categories || []
    return this.editSafeFields(skill, { categories: [...current, ...categories] })
  }

  removeCategories(skill: SkillName, categories: readonly string[]) {
    const dropping = new Set(normalizeTags(categories))
    const current = this.getEntry(skill)?.categories || []
    return this.editSafeFields(skill, { categories: current.filter(value => !dropping.has(value)) })
  }

  /** Every category in the hub with a per-category skill count — the operator's vocabulary view. */
  listCategoryCounts(): Array<{ category: string; count: number }> {
    const counts = new Map<string, number>()
    for (const skill of this.listSkills()) {
      for (const category of skill.categories) {
        counts.set(category, (counts.get(category) || 0) + 1)
      }
    }
    return [...counts.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => (a.category < b.category ? -1 : a.category > b.category ? 1 : 0))
  }

  /**
   * Bulk rewrite of the domain category axis (ADR-0015): replace `from` with
   * `to` in EVERY registry entry's `categories` list (deduping when an entry
   * already carries `to`). One load + one save keeps the rewrite atomic; the
   * snapshot safety net in {@link save} still applies. Returns the number of
   * entries actually changed (0 = the category was absent / no-op).
   */
  renameCategory(from: string, to: string): number {
    if (from === to) return 0
    const registry = this.load()
    const skills = { ...(registry.skills || {}) }
    let changed = 0
    for (const [name, entry] of Object.entries(skills)) {
      if (!entry) continue
      const current = entry.categories ?? []
      if (!current.includes(from)) continue
      const replaced = [...new Set(current.map(value => value === from ? to : value))]
      skills[name] = { ...entry, categories: replaced }
      changed += 1
    }
    if (changed > 0) this.save({ ...registry, skills })
    return changed
  }

  /**
   * Bulk removal of one domain category from every registry entry (ADR-0015):
   * the category leaves the hub vocabulary once no skill carries it. One load +
   * one save; returns the number of entries actually changed (0 = absent).
   */
  deleteCategory(name: string): number {
    const registry = this.load()
    const skills = { ...(registry.skills || {}) }
    let changed = 0
    for (const [skill, entry] of Object.entries(skills)) {
      if (!entry) continue
      const current = entry.categories ?? []
      if (!current.includes(name)) continue
      skills[skill] = { ...entry, categories: current.filter(value => value !== name) }
      changed += 1
    }
    if (changed > 0) this.save({ ...registry, skills })
    return changed
  }

  /** Replace a preset's whole member list (overwrite-in-place, the same replace
   *  convention as `categories set`; ADR-0019). Storage is deliberately
   *  unvalidated against the vocabulary — build the preset first, tag skills
   *  into its categories later (US16). */
  setPreset(name: string, categories: readonly string[]): PresetEntry {
    assertSafePresetName(name)
    const entry: PresetEntry = { categories: normalizeTags(categories) }
    if (entry.categories.length === 0) {
      throw new SkillsManagerError('invalid_preset', `Preset ${name} needs at least one category. Pass the member categories, e.g. \`preset set ${name} 前端 后端\`.`)
    }
    const registry = this.load()
    this.save({ ...registry, presets: { ...(registry.presets || {}), [name]: entry } })
    return entry
  }

  /** One preset by exact name — `preset apply`'s lookup (ADR-0019). An absent
   *  name is a hard error, never an empty apply. */
  getPreset(name: string): PresetEntry {
    const entry = this.load().presets?.[name]
    if (!entry) {
      throw new SkillsManagerError('preset_not_found', `No preset named "${name}". Save one with \`preset set ${name} <category...>\`.`)
    }
    return entry
  }

  listPresets(): Array<{ name: string; categories: string[] }> {
    return Object.entries(this.load().presets || {})
      .map(([name, entry]) => ({ name, categories: normalizeTags(entry?.categories || []) }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }

  /** Delete a preset entry (ADR-0019). Absent name is the same hard error as
   *  `getPreset` — the cascade caller hears it before anything is detached. */
  removePreset(name: string): PresetEntry {
    const entry = this.getPreset(name)
    const registry = this.load()
    const { [name]: _dropped, ...rest } = registry.presets || {}
    this.save({ ...registry, presets: rest })
    return entry
  }

  defaultEntry(skill: SkillName, patch: Partial<RegistryEntry> = {}): RegistryEntry {
    assertSafeSkillName(skill)
    // No legacy default tags: desired agents are catalog ids (see ADR-0004).
    const consumers = patch.consumers !== undefined ? parseAgentTags(patch.consumers, undefined, { allowEmpty: true }) : []
    const entry: RegistryEntry = {
      path: `skills/${skill}`,
      title: skill,
      category: 'experimental',
      tags: [],
      categories: [],
      consumers,
      source: { type: 'local', url: null, subpath: null, ref: null, upstream_commit: null, upstream_tree: null, baseline_hash: null },
      update_policy: 'manual',
      description: '',
      ...patch,
    }
    entry.tags = normalizeTags(patch.tags || [])
    entry.categories = normalizeTags(patch.categories || [])
    entry.consumers = consumers
    return entry
  }

  private toSkill(name: SkillName, entry: RegistryEntry): Skill {
    return {
      name,
      path: entry.path || `skills/${name}`,
      title: entry.title || name,
      category: entry.category || 'experimental',
      tags: normalizeTags(entry.tags || []),
      categories: normalizeTags(entry.categories || []),
      consumers: entry.consumers !== undefined ? parseAgentTags(entry.consumers, undefined, { allowEmpty: true }) : [],
      description: entry.description || '',
      source: entry.source || {},
    }
  }
}
