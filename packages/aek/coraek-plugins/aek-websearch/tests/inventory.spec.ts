/**
 * `/api/aek/inventory` judgment layer (L355): the version / install-source /
 * grouping decisions the console "About" page renders.
 *
 * `readInventory` is pinned to this module's own `import.meta.url`, so the
 * deterministic unit coverage targets the pure judgment helpers
 * (`groupOf`, `installKindOf`, `findWorkspaceRoot`) against temp fixtures and
 * one real-tree smoke of `readInventory` itself (which asserts the invariant
 * the module promises: no absolute path or version is ever hardcoded into the
 * host-rendered source string).
 *
 * @module aek-websearch/tests/inventory.spec
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  INVENTORY_API_PATH,
  findWorkspaceRoot,
  groupOf,
  installKindOf,
  readInventory,
} from '../src/inventory.ts'

const SCOPE = '@cheezmil/'

describe('groupOf (About-page sectioning)', () => {
  it('hides support libraries and optional adapters', () => {
    expect(groupOf(`${SCOPE}prevent-agent-directly-seeing-key`)).toBeUndefined()
    expect(groupOf(`${SCOPE}aek-for-dsh`)).toBeUndefined()
  })

  it('classifies the base runtime / assembly layer', () => {
    expect(groupOf(`${SCOPE}coraek`)).toBe('base')
    expect(groupOf(`${SCOPE}coraek-profile`)).toBe('base')
  })

  it('classifies every other `@cheezmil/aek-*` package as a plugin', () => {
    expect(groupOf(`${SCOPE}aek-translate`)).toBe('plugin')
    expect(groupOf(`${SCOPE}aek-quick-prompt`)).toBe('plugin')
    expect(groupOf(`${SCOPE}aek-websearch`)).toBe('plugin')
  })

  it('leaves unknown names out rather than guessing', () => {
    expect(groupOf(`${SCOPE}invented`)).toBeUndefined()
    expect(groupOf('lodash')).toBeUndefined()
    // Not a base entry and not under the `aek-` prefix: stays hidden.
    expect(groupOf(`${SCOPE}coraekx`)).toBeUndefined()
  })
})

describe('findWorkspaceRoot (walks up to the owning checkout)', () => {
  let root: string

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'aek-inventory-ws-'))
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: []\n')
    mkdirSync(join(root, 'packages', 'aek'), { recursive: true })
  })

  afterAll(() => { rmSync(root, { recursive: true, force: true }) })

  it('returns the directory that owns both markers', () => {
    expect(findWorkspaceRoot(root)).toBe(root)
  })

  it('walks up from a nested package directory to the owning root', () => {
    const nested = join(root, 'packages', 'aek', 'coraek-plugins', 'aek-websearch')
    mkdirSync(nested, { recursive: true })
    expect(findWorkspaceRoot(nested)).toBe(root)
  })

  it('returns undefined when no ancestor owns both markers', () => {
    const orphan = mkdtempSync(join(tmpdir(), 'aek-inventory-orphan-'))
    try {
      // A `pnpm-workspace.yaml` WITHOUT `packages/aek` is a user profile, not a
      // checkout root — user profiles own a workspace file too.
      writeFileSync(join(orphan, 'pnpm-workspace.yaml'), 'packages: []\n')
      expect(findWorkspaceRoot(orphan)).toBeUndefined()
    } finally {
      rmSync(orphan, { recursive: true, force: true })
    }
  })
})

describe('installKindOf (dev / build / global)', () => {
  /** @param kind - the `.git` form to lay down. @returns a fixture checkout root. */
  function checkoutRoot(kind: 'dev' | 'build'): string {
    const root = mkdtempSync(join(tmpdir(), 'aek-inventory-ik-'))
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: []\n')
    mkdirSync(join(root, 'packages', 'aek'), { recursive: true })
    if (kind === 'dev') {
      mkdirSync(join(root, '.git')) // a DIRECTORY = the main source worktree
    } else {
      writeFileSync(join(root, '.git'), 'gitdir: /elsewhere/stable/.git\n') // a FILE = linked build tree
    }
    return root
  }

  it('reports a `node_modules` install as global from the path segment alone', () => {
    // The path need not exist: `realpathSync` keeps the literal string on
    // failure, so only the `node_modules` segment check matters.
    expect(installKindOf('/some/project/node_modules/@cheezmil/foo')).toBe('global')
    expect(installKindOf('/home/user/gp/node_modules/@cheezmil/bar')).toBe('global')
  })

  it('classifies a checkout whose `.git` is a directory as dev mode', () => {
    const root = checkoutRoot('dev')
    try {
      expect(installKindOf(root)).toBe('dev')
      // From a nested package directory the walk-up reaches the same root.
      expect(installKindOf(join(root, 'packages', 'aek'))).toBe('dev')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('classifies a checkout whose `.git` is a file as build mode', () => {
    const root = checkoutRoot('build')
    try {
      expect(installKindOf(root)).toBe('build')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('classifies a copy with no owning workspace root at all as build mode', () => {
    const orphan = mkdtempSync(join(tmpdir(), 'aek-inventory-orphan2-'))
    try {
      // Neither marker present here nor on any ancestor (up to the filesystem
      // root) on this host.
      expect(installKindOf(orphan)).toBe('build')
    } finally {
      rmSync(orphan, { recursive: true, force: true })
    }
  })
})

describe('readInventory (real checkout smoke)', () => {
  const ctx = {} as Parameters<typeof readInventory>[0]

  it('keeps the route path stable for the About page', () => {
    expect(INVENTORY_API_PATH).toBe('/api/aek/inventory')
  })

  it('lists only displayable packages, each with a valid group and kind', () => {
    const snapshot = readInventory(ctx)
    expect(snapshot.packages.length).toBeGreaterThan(0)
    for (const pkg of snapshot.packages) {
      expect(pkg.name).toMatch(/^@cheezmil\//u)
      expect(pkg.version).not.toBe('')
      expect(pkg.kind).toMatch(/^(dev|build|global)$/u)
      expect(pkg.group).toMatch(/^(plugin|base)$/u)
      // Grouping is a closed vocabulary: a base row must be one of the two
      // known base packages, everything else shown is an `aek-*` plugin.
      if (pkg.group === 'base') {
        expect(['@cheezmil/coraek', '@cheezmil/coraek-profile']).toContain(pkg.name)
      } else {
        expect(pkg.name).toMatch(/^@cheezmil\/aek-/u)
      }
    }
  })

  it('never lists a hidden support library or optional adapter', () => {
    const names = readInventory(ctx).packages.map(pkg => pkg.name)
    expect(names).not.toContain('@cheezmil/prevent-agent-directly-seeing-key')
    expect(names).not.toContain('@cheezmil/aek-for-dsh')
  })

  it('sorts packages by name', () => {
    const names = readInventory(ctx).packages.map(pkg => pkg.name)
    expect([...names].sort((a, b) => a.localeCompare(b))).toEqual(names)
  })

  it('derives installKind honestly and leaks no path or version into the source', () => {
    const snapshot = readInventory(ctx)
    expect(snapshot.installKind).toMatch(/^(dev|build|global)$/u)
    const KNOWN_SOURCES = [
      'local dev mode: running from the development source tree',
      'local build mode: running from a locally built, pinned install',
      'pnpm add -g mode: installed into node_modules',
    ]
    expect(KNOWN_SOURCES).toContain(snapshot.source)
    expect(snapshot.source).not.toMatch(/\/Users\/|\/home\/|[A-Za-z]:[/\\]/u)
    expect(snapshot.source).not.toMatch(/\d+\.\d+/u)
  })
})
