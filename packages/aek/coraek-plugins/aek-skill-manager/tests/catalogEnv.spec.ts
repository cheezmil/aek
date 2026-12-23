import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRuntimeServices } from '../src/infra/runtime.js'
import type { RuntimeServices } from '../src/infra/runtime.js'

/**
 * Regression for the pinned-DSH_HOME leak: the in-process host runs with
 * `DSH_HOME` pinned to the AEK slot by coraek's home layer, but the catalog's
 * `dsh` agent describes the EXTERNAL DSH product — its global skill dir must
 * resolve to the variable's declared default (`~/.dsh`), not the slot's own
 * skills dir (which the real DSH never reads). Toggling the dsh agent in the
 * UI used to write into the AEK slot and have no effect anywhere.
 */

const TESTER_HOME = '/Users/tester'
/** What coraek's home pinning looks like in a host process. */
const PINNED_ENV = { DSH_HOME: '/Users/tester/.aek/current', AEK_HOME: '/Users/tester/.aek/current' }

function engine(options: Parameters<typeof createRuntimeServices>[0]): RuntimeServices {
  return createRuntimeServices({ home: mkdtempSync(path.join(tmpdir(), 'aeksm-catalog-env-')), ...options })
}

describe('catalog env resolution (pinned host env)', () => {
  it('resolves $dshHome against the operator env by default (CLI behavior)', () => {
    const services = engine({
      userHome: TESTER_HOME,
      env: { ...PINNED_ENV, DSH_HOME: '/Users/tester/.dsh-custom' },
    })
    expect(services.catalog.resolveGlobalDir('dsh')).toBe('/Users/tester/.dsh-custom/skills')
  })

  it('falls back to the catalog default when the operator env has no DSH_HOME', () => {
    const { DSH_HOME: _pinned, ...noPinned } = PINNED_ENV
    const services = engine({ userHome: TESTER_HOME, env: { ...noPinned } })
    expect(services.catalog.resolveGlobalDir('dsh')).toBe(`${TESTER_HOME}/.dsh/skills`)
  })

  it('catalogEnv overrides the process env for catalog variables only', () => {
    const services = engine({
      userHome: TESTER_HOME,
      env: { ...PINNED_ENV },
      catalogEnv: { ...PINNED_ENV, DSH_HOME: undefined },
    })
    expect(services.catalog.resolveGlobalDir('dsh')).toBe(`${TESTER_HOME}/.dsh/skills`)
  })
})
