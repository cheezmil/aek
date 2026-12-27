import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { detectAgents, type DetectionContext } from '../src/core/catalog/evaluate-detection.js'
import { LOCAL_AGENT_ADDITIONS, LOCAL_NOTICE_APPENDIX, withLocalAdditions } from '../src/core/catalog/local-additions.js'
import type { CatalogAgent, CatalogSnapshot } from '../src/core/model/catalog.js'
import { NodeFileSystem } from '../src/infra/fs-skill-home.js'
import { CatalogService } from '../src/core/services/catalog-service.js'
import { createSkillHome } from '../src/core/services/skill-home-service.js'

const BUNDLED_PATH = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../src/core/catalog/agent-catalog.json')
const bundled = JSON.parse(readFileSync(BUNDLED_PATH, 'utf8')) as CatalogSnapshot

const ZED: CatalogAgent = {
  id: 'zed',
  label: 'Zed',
  skillsDir: '.agents/skills',
  globalSkillsDir: '~/.agents/skills',
  installProbe: { kind: 'path-exists', path: '~/.agents/skills' },
  envProbe: null,
}

function bareSnapshot(extra: CatalogAgent[] = [ZED]): CatalogSnapshot {
  return {
    version: 1,
    source: {
      repo: 'vercel-labs/skills',
      files: ['src/agents.ts', 'src/detect-agent.ts'],
      commit: 'upstream1',
      date: '2026-12-01T00:00:00Z',
      license: 'MIT',
      notice: 'upstream notice',
    },
    pathVariables: [],
    agents: extra,
  }
}

describe('bundled catalog carries the aek local additions', () => {
  it('exposes a first-class agents-consensus (社区共识中心目录) entry', () => {
    const entry = bundled.agents.find(agent => agent.id === 'agents-consensus')
    expect(entry).toEqual(LOCAL_AGENT_ADDITIONS.find(agent => agent.id === 'agents-consensus'))
    expect(entry?.label).toBe('社区共识中心目录')
  })

  it('keeps the bundled copies of every local addition in lockstep with LOCAL_AGENT_ADDITIONS', () => {
    for (const addition of LOCAL_AGENT_ADDITIONS) {
      expect(bundled.agents.find(agent => agent.id === addition.id), addition.id).toEqual(addition)
    }
    expect(bundled.source.notice).toContain('agents-consensus')
  })

  it('gives agents-consensus the consensus probe: detected when ~/.agents/skills exists', () => {
    const context: DetectionContext = {
      variables: [],
      env: {},
      homeDir: '/Users/tester',
      cwd: '/work',
      pathExists: absolute => absolute === '/Users/tester/.agents/skills',
      cwdPathExists: () => false,
      packageHasDependency: () => false,
      isTty: true,
    }
    expect(detectAgents(bundled, context)).toContain('agents-consensus')
    expect(detectAgents(bundled, context)).not.toContain('workbuddy')
  })
})

describe('withLocalAdditions', () => {
  it('appends the additions missing from a pure upstream snapshot and tags the notice', () => {
    const snapshot = bareSnapshot()
    const merged = withLocalAdditions(snapshot)
    expect(merged.agents.map(agent => agent.id)).toEqual([
      'zed',
      'agents-consensus',
      'workbuddy',
      'workbuddy-ai',
    ])
    expect(merged.source.notice).toContain(LOCAL_NOTICE_APPENDIX)
    expect(snapshot.agents).toHaveLength(1)
    expect(snapshot.source.notice).toBe('upstream notice')
  })

  it('passes through (same reference) when every addition id is already present', () => {
    const snapshot = bareSnapshot([...LOCAL_AGENT_ADDITIONS])
    expect(withLocalAdditions(snapshot)).toBe(snapshot)
  })

  it('re-appends only the missing ids when upstream already shipped some', () => {
    const present = LOCAL_AGENT_ADDITIONS.filter(agent => agent.id === 'agents-consensus')
    const merged = withLocalAdditions(bareSnapshot([ZED, ...present]))
    expect(merged.agents.map(agent => agent.id)).toEqual(['zed', 'agents-consensus', 'workbuddy', 'workbuddy-ai'])
  })
})

// Minimal-but-valid upstream fixtures: the extractor only needs the record
// shape, not the full 80-agent table.
const AGENTS_TS_FIXTURE = `import { existsSync } from 'node:fs'
import { join } from 'node:path'

const home = process.env.HOME

export const agents = {
  zed: {
    displayName: 'Zed',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.agents/skills'),
    detectInstalled: async () => existsSync(join(home, '.agents/skills')),
  },
}
`
const DETECT_AGENT_TS_FIXTURE = 'const agentNameToType = {};\n'

describe('catalog refresh re-applies the local additions', () => {
  const temps: string[] = []

  afterEach(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('writes a hub override that contains the upstream table plus the local additions', async () => {
    const home = createSkillHome(mkdtempSync(path.join(os.tmpdir(), 'aeksm-catalog-')))
    temps.push(home.root)
    const service = new CatalogService(new NodeFileSystem(), home, {
      userHomeDir: '/Users/tester',
      env: {},
      fetchText: async (url) => {
        if (url.endsWith('/src/agents.ts')) return AGENTS_TS_FIXTURE
        if (url.endsWith('/src/detect-agent.ts')) return DETECT_AGENT_TS_FIXTURE
        return JSON.stringify([{ sha: 'deadbeef', commit: { committer: { date: '2026-12-02T00:00:00Z' } } }])
      },
    })

    const result = await service.refresh()
    expect(result.commit).toBe('deadbeef')

    const idsOf = (snapshot: CatalogSnapshot) => snapshot.agents.map(agent => agent.id)
    // refresh result = upstream extraction + local additions
    const refreshed = service.load()
    expect(idsOf(refreshed)).toEqual(['zed', 'agents-consensus', 'workbuddy', 'workbuddy-ai'])
    expect(refreshed.source.notice).toContain(LOCAL_NOTICE_APPENDIX)

    // a later service (cold load) picks the same override up from the hub
    const reloaded = new CatalogService(new NodeFileSystem(), home, { userHomeDir: '/Users/tester', env: {} }).load()
    expect(idsOf(reloaded)).toEqual(['zed', 'agents-consensus', 'workbuddy', 'workbuddy-ai'])
    expect(path.join(home.root, '.skills', 'agent-catalog.json')).toBe(result.wroteTo)
  })
})
