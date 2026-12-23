/**
 * L355: minimal behavior coverage for the coraek-profile plugin registry
 * (the `insert` rows in cordis.patch.json5) and the plugin CLI entries.
 *
 * The registry assertions keep the profile honest against the workspace:
 * every `insert` row names a package that exists in this repo, exposes the
 * declared subpath, and (for coraek-plugins) declares `aek.hosts`. The
 * `hmr` entry's dev watch roots are asserted to cover every mounted
 * package's build output. The CLI smoke spawns each plugin bin with
 * `--help` and pins the observed boot contract (exit code + marker text).
 */

import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { loadCordisConfig, isJsExpr } from '../../../../../scripts/cordis-yaml.ts'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '..', '..', '..', '..', '..')
const requireFromSpec = createRequire(import.meta.url)
const patchSource = readFileSync(new URL('../cordis.patch.json5', import.meta.url), 'utf8')

type Entry = Record<string, unknown> & {
  id?: string
  name?: string
  insert?: Entry[]
  config?: Record<string, unknown>
}

const entries = loadCordisConfig(patchSource, 'cordis.patch.json5') as Entry[]

/** Resolve the workspace directory that publishes `packageName`. */
function packageDirOf(packageName: string): string {
  return dirname(requireFromSpec.resolve(`${packageName}/package.json`))
}

/** Split a row name into its workspace package + optional subpath. */
function splitRowName(rowName: string): { pkg: string; subpath: string } {
  const parts = rowName.split('/')
  return { pkg: parts.slice(0, 2).join('/'), subpath: parts.slice(2).join('/') }
}

describe('coraek-profile plugin registry (cordis.patch.json5)', () => {
  it('parses as exactly three top-level entries: hmr + modules + insert', () => {
    expect(entries).toHaveLength(3)
    expect(entries[0]!.id).toBe('hmr')
    // m04192③-era fix: the `modules` row (indexInjections: false, added with
    // the dsh-shell retirement) is the middle entry; `insert` is third.
    expect(entries[1]!.id).toBe('modules')
    expect(entries[2]!.insert).toBeDefined()
  })

  it('mounts exactly the expected AEK plugin rows, in a stable order', () => {
    const rows = entries[2]!.insert!
    const ids = rows.map(row => row.id)
    expect(ids).toEqual([
      'aek-base',
      'aek-websearch-admin',
      'aek-skill-manager',
      'aek-skill-manager-admin',
      'aek-ui-gallery',
      'aek-icon-manager',
      'aek-quick-prompt',
      'aek-translate',
      'aekpuh',
    ])
  })

  it('resolves every row name to a workspace package that exists here', () => {
    for (const row of entries[2]!.insert!) {
      const { pkg: pkgName, subpath } = splitRowName(row.name!)
      expect(pkgName, `${row.id} names ${row.name}`).toBeDefined()
      const dir = packageDirOf(pkgName)
      const manifest = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'))
      expect(manifest.name, `${row.id} resolved to ${manifest.name}`).toBe(pkgName)
      if (subpath !== '') {
        expect(Object.keys(manifest.exports ?? {}), `${row.id} subpath ${subpath}`).toContain(`./${subpath}`)
      }
    }
  })

  it('declares aek.hosts on every mounted coraek-plugin package', () => {
    for (const row of entries[2]!.insert!) {
      const { pkg: pkgName } = splitRowName(row.name!)
      if (pkgName === '@cheezmil/coraek') continue // base layer, not a coraek-plugin
      const dir = packageDirOf(pkgName)
      const manifest = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'))
      const hosts = manifest.aek?.hosts
      expect(hosts, `${row.id} (${pkgName}) must declare aek.hosts`).toEqual(
        expect.objectContaining({ webui: true, electron: true }),
      )
    }
  })

  it('watches every mounted package build output in dev (hmr roots)', () => {
    const root = entries[0]!.config!.root
    expect(root, 'hmr root must be a !!js expression').toBeTruthy()
    const expr = isJsExpr(root) ? (root as { __jsExpr: string }).__jsExpr : String(root)
    expect(expr).toContain("process.env.AEK_MODE === 'dev'")
    for (const watchRoot of [
      'node_modules/@cheezmil/coraek/lib',
      'node_modules/@cheezmil/aek-web/dist',
      'node_modules/@cheezmil/aek-websearch/lib',
      'node_modules/@cheezmil/aek-skill-manager/lib',
      'node_modules/@cheezmil/aek-ui-gallery/dist',
      'node_modules/@cheezmil/aek-icon-manager/lib',
      'node_modules/@cheezmil/aek-quick-prompt/lib',
      'node_modules/@cheezmil/aek-translate/lib',
    ]) {
      expect(expr, `hmr dev roots must cover ${watchRoot}`).toContain(watchRoot)
    }
  })
})

describe('coraek-plugin CLI entries (--help smoke)', () => {
  const cases = [
    {
      bin: 'packages/aek/coraek-plugins/aek-translate/bin/aekt.js',
      label: 'aekt',
      exit: 2,
      stream: 'error' as const,
      markers: ['Usage:', 'aekt — host-side LLM translate'],
    },
    {
      bin: 'packages/aek/coraek-plugins/aek-websearch/bin/aekws.mjs',
      label: 'aekws',
      exit: 0,
      stream: 'out' as const,
      markers: ['$ aekws [COMMAND]'],
    },
    {
      bin: 'packages/aek/coraek-plugins/aek-prompt-manager/bin/aekpm.js',
      label: 'aekpm',
      exit: 0,
      stream: 'out' as const,
      markers: ['[aekpm] Manage global prompt fragments'],
    },
    {
      bin: 'packages/aek/coraek-plugins/aek-skill-manager/bin/aeksm.mjs',
      label: 'aeksm',
      exit: 0,
      stream: 'out' as const,
      markers: ['Usage: aeksm'],
    },
  ]

  for (const c of cases) {
    it(`boots ${c.label} with --help (exit ${c.exit})`, () => {
      const result = spawnSync(process.execPath, [resolve(repoRoot, c.bin), '--help'], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 60_000,
      })
      expect(result.status, `${c.label} --help exit`).toBe(c.exit)
      const text = c.stream === 'out' ? result.stdout : result.stderr
      for (const marker of c.markers) {
        expect(text ?? '', `${c.label} output must contain ${JSON.stringify(marker)}`).toContain(marker)
      }
    }, 90_000)
  }
})
