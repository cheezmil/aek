import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { TsdownBundle } from 'tsdown'
import { writeClientBuildRecord } from './client-build-environment.ts'
import {
  devWebHostArgs,
  devWebBuildEnvironment,
  discoverLibraryDirs,
  discoverPluginDirs,
  isDesktopEnvironment,
  parseDevWebArguments,
  resolveWatchDirs,
  StageSupervisor,
  watchChildEnvironment,
  watchClientPlugins,
  waitWatchReady,
} from './dev-web.ts'
import type { StageHandle } from './dev-web.ts'

/** A stage double that exits only on the listed signals or an explicit exit code. */
function fakeStage(name: string, exitOn: readonly NodeJS.Signals[]): {
  handle: StageHandle
  signals: NodeJS.Signals[]
  exit: (code: number) => void
} {
  const exit = Promise.withResolvers<number | null>()
  const signals: NodeJS.Signals[] = []
  return {
    handle: {
      name,
      exited: exit.promise,
      kill(signal) {
        signals.push(signal)
        if (exitOn.includes(signal)) exit.resolve(null)
      },
    },
    signals,
    exit: (code) => { exit.resolve(code) },
  }
}

describe('StageSupervisor', () => {
  it('reports a stage that exits on its own', async () => {
    const stale: [string, number | null][] = []
    const supervisor = new StageSupervisor((name, code) => { stale.push([name, code]) })
    const tsc = fakeStage('tsc', ['SIGTERM'])
    supervisor.add(tsc.handle)
    tsc.exit(2)
    await tsc.handle.exited
    expect(stale).toEqual([['tsc', 2]])
  })

  it('forwards one signal, escalates survivors after the grace period, and reports none of them', async () => {
    const stale: string[] = []
    const supervisor = new StageSupervisor((name) => { stale.push(name) })
    const polite = fakeStage('vite', ['SIGTERM'])
    const stubborn = fakeStage('dsh web', ['SIGKILL'])
    supervisor.add(polite.handle)
    supervisor.add(stubborn.handle)
    await supervisor.stop({ signal: 'SIGTERM', graceMs: 20 })
    expect(polite.signals).toEqual(['SIGTERM'])
    expect(stubborn.signals).toEqual(['SIGTERM', 'SIGKILL'])
    expect(stale).toEqual([])
  })

  it('waits for stages the terminal already interrupted before signaling survivors', async () => {
    const supervisor = new StageSupervisor(() => { throw new Error('unexpected stale report') })
    const interrupted = fakeStage('tsdown', [])
    const survivor = fakeStage('dsh web', ['SIGTERM'])
    supervisor.add(interrupted.handle)
    supervisor.add(survivor.handle)
    const stopping = supervisor.stop({ graceMs: 20 })
    interrupted.exit(130)
    await stopping
    expect(interrupted.signals).toEqual([])
    expect(survivor.signals).toEqual(['SIGTERM'])
  })
})

describe('parseDevWebArguments', () => {
  it('builds, serves, and watches natively by default', () => {
    expect(parseDevWebArguments([])).toEqual({ skipBuild: false, serve: true, pollInterval: undefined, noShell: false, appArgs: [] })
  })

  it('reads the polling interval with its 500ms default', () => {
    expect(parseDevWebArguments(['--poll']).pollInterval).toBe(500)
    expect(parseDevWebArguments(['--poll=250']).pollInterval).toBe(250)
  })

  it.each(['--poll=abc', '--poll=0', '--poll=-5', '--poll=1.5'])('rejects the polling interval %s', (flag) => {
    expect(() => parseDevWebArguments([flag])).toThrow(`invalid --poll interval "${flag}"`)
  })

  it('separates its own flags from the arguments forwarded to dsh web', () => {
    expect(parseDevWebArguments(['--skip-build', '--poll', '--no-open', '--port', '8080'])).toEqual({
      skipBuild: true, serve: true, pollInterval: 500, noShell: false, appArgs: ['--no-open', '--port', '8080'],
    })
  })

  it('runs only the rebuild watchers with --no-serve', () => {
    expect(parseDevWebArguments(['--no-serve', '--skip-build'])).toMatchObject({ serve: false, skipBuild: true })
  })

  it('leaves the Electron shell alone with --no-shell', () => {
    expect(parseDevWebArguments(['--no-shell']).noShell).toBe(true)
    expect(parseDevWebArguments(['--no-shell', '--no-open']).appArgs).toEqual(['--no-open'])
  })

  it('ignores the separator pnpm run forwards verbatim', () => {
    expect(parseDevWebArguments(['--', '--no-open']).appArgs).toEqual(['--no-open'])
    expect(parseDevWebArguments(['--no-serve', '--'])).toMatchObject({ serve: false, appArgs: [] })
  })

  it('rejects aek web arguments when no server is started', () => {
    expect(() => parseDevWebArguments(['--no-serve', '--no-open'])).toThrow('--no-serve leaves no aek web process for --no-open')
  })
})

describe('isDesktopEnvironment (U round: the shell is the webui debug surface)', () => {
  it('always treats Windows and macOS as desktop', () => {
    expect(isDesktopEnvironment({}, 'win32')).toBe(true)
    expect(isDesktopEnvironment({}, 'darwin')).toBe(true)
  })

  it.each([
    { env: { DISPLAY: 'x0' }, label: 'DISPLAY' },
    { env: { WAYLAND_DISPLAY: 'wayland-0' }, label: 'WAYLAND_DISPLAY' },
    { env: { XDG_SESSION_TYPE: 'wayland' }, label: 'XDG_SESSION_TYPE' },
  ])('detects a linux desktop from $label', ({ env }) => {
    expect(isDesktopEnvironment(env, 'linux')).toBe(true)
  })

  it('treats a headless linux (no desktop markers) as non-desktop', () => {
    expect(isDesktopEnvironment({}, 'linux')).toBe(false)
    expect(isDesktopEnvironment({ DISPLAY: '', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: '' }, 'linux')).toBe(false)
  })

  it('is conservative on unknown platforms', () => {
    expect(isDesktopEnvironment({}, 'freebsd')).toBe(false)
  })
})

describe('devWebHostArgs (U round: the debug host never opens the system browser)', () => {
  it('forces --no-open when the caller did not pass it', () => {
    expect(devWebHostArgs(['--port', '1687'])).toEqual(['--port', '1687', '--no-open'])
  })

  it('keeps an explicit --no-open untouched', () => {
    expect(devWebHostArgs(['--no-open', '--port', '1687'])).toEqual(['--no-open', '--port', '1687'])
  })

  it('adds --no-open to an empty argument list', () => {
    expect(devWebHostArgs([])).toEqual(['--no-open'])
  })
})

it('samples one local environment at startup without validating watcher outputs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-environment-'))
  try {
    await mkdir(join(root, 'apps/web/dist'), { recursive: true })
    await mkdir(join(root, 'packages/client/example/lib'), { recursive: true })
    await writeFile(join(root, 'package.json'), JSON.stringify({ version: '1.2.3' }))
    await writeFile(join(root, 'apps/web/dist/index.html'), '<main></main>')
    await writeFile(join(root, 'packages/client/example/lib/client.js'), 'module.exports = {}\n')
    writeClientBuildRecord(root, {
      DSH_CLIENT_BUILD_PROFILE: 'official',
      DSH_CLIENT_COMMIT_HASH: 'fffffff',
      DSH_CLIENT_TITLE: 'DeepSeek Harness',
      DSH_CLIENT_VERSION: '1.2.2',
    })
    await writeFile(join(root, 'packages/client/example/lib/client.js'), 'module.exports = { changed: true }\n')

    expect(devWebBuildEnvironment(root, {
      PATH: '/bin',
      DSH_BUILD_CLIENT_PROFILE: 'official',
      DSH_CLIENT_COMMIT_HASH: 'abc1234',
      DSH_CLIENT_EXTRA: 'launch-value',
    })).toEqual({
      PATH: '/bin',
      DSH_CLIENT_COMMIT_HASH: 'abc1234',
      DSH_CLIENT_EXTRA: 'launch-value',
      DSH_CLIENT_VERSION: '1.2.3',
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('discovers dsh.client packages with sibling roles', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-discovery-'))
  try {
    const current = join(root, 'packages', 'client', 'current')
    await mkdir(current, { recursive: true })
    await writeFile(join(current, 'package.json'), JSON.stringify({
      dsh: {
        bundle: { patch: './cordis.patch.yml' },
        client: { platform: 'web' },
        profile: { bundles: [] },
      },
    }))

    expect(discoverPluginDirs(root)).toEqual(['packages/client/current'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('discovers client-preset packages the shell links, excluding loader-delivered and test infrastructure', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-library-'))
  try {
    const write = async (dir: string, manifest: unknown, config: string): Promise<void> => {
      await mkdir(join(root, dir), { recursive: true })
      await writeFile(join(root, dir, 'package.json'), JSON.stringify(manifest))
      await writeFile(join(root, dir, 'tsdown.config.ts'), config)
    }
    const clientPreset = "import { clientLibrary } from '../tsdown.client.ts'\nexport default clientLibrary(import.meta.dirname, [])\n"

    // Linked by the compile shell: client preset, no loader-delivered half.
    await write('packages/client/linked', {}, clientPreset)
    // Loader-delivered: discoverPluginDirs owns it, so it must not appear twice.
    await write('packages/client/delivered', { dsh: { client: { platform: 'web' } } }, clientPreset)
    // Test infrastructure builds through the preset but never enters the shell graph.
    await write('packages/test-support/harness', {}, clientPreset)
    // Host package with its own config: not a client-face build at all.
    await write('packages/host/server', {}, "import { defineConfig } from 'tsdown'\nexport default defineConfig({})\n")

    expect(discoverLibraryDirs(root)).toEqual(['packages/client/linked'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

describe('resolveWatchDirs (V6b-2: the shared discovery of the main loop and the watch child)', () => {
  it('returns null, logging why, when either set is empty', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-rawd-'))
    try {
      const current = join(root, 'packages', 'client', 'current')
      await mkdir(current, { recursive: true })
      await writeFile(join(current, 'package.json'), JSON.stringify({
        dsh: { bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web' }, profile: { bundles: [] } },
      }))
      expect(resolveWatchDirs(root)).toBeNull()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('returns both sets when both are present', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-rawdirs-'))
    try {
      const current = join(root, 'packages', 'client', 'current')
      const linked = join(root, 'packages', 'client', 'linked')
      await mkdir(current, { recursive: true })
      await writeFile(join(current, 'package.json'), JSON.stringify({
        dsh: { bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web' }, profile: { bundles: [] } },
      }))
      await mkdir(linked, { recursive: true })
      await writeFile(join(linked, 'package.json'), JSON.stringify({}))
      await writeFile(join(linked, 'tsdown.config.ts'),
        "import { clientLibrary } from '../tsdown.client.ts'\nexport default clientLibrary(import.meta.dirname, [])\n")
      expect(resolveWatchDirs(root)).toEqual({
        pluginDirs: ['packages/client/current'],
        libraryDirs: ['packages/client/linked'],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('watchChildEnvironment + waitWatchReady (V6b-2: the main-loop gate on the watch child)', () => {
  it('hands the child its mode flag, ready file, and poll interval', () => {
    expect(watchChildEnvironment('/tmp/ready')).toEqual({ AEK_DEV_WEB_WATCH_CHILD: '1', AEK_DEV_WEB_READY_FILE: '/tmp/ready' })
    expect(watchChildEnvironment('/tmp/ready', 250)).toEqual({ AEK_DEV_WEB_WATCH_CHILD: '1', AEK_DEV_WEB_READY_FILE: '/tmp/ready', AEK_DEV_WEB_POLL: '250' })
  })

  it('resolves true once the marker appears, false when the wait is aborted', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-ready-'))
    try {
      const readyFile = join(root, 'ready')
      const appearing = waitWatchReady(readyFile, () => false, 5000, 20)
      await new Promise(resolve => setTimeout(resolve, 60))
      await writeFile(readyFile, 'now')
      expect(await appearing).toBe(true)

      let abortNow = false
      const aborted = waitWatchReady(join(root, 'never'), () => abortNow, 5000, 20)
      abortNow = true
      expect(await aborted).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('resolves false when the child never reports ready within the deadline', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-readyto-'))
    try {
      const started = Date.now()
      expect(await waitWatchReady(join(root, 'never'), () => false, 150, 20)).toBe(false)
      expect(Date.now() - started).toBeLessThan(1500)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

it('rebuilds a client-plugin bundle after its source changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-dev-web-watch-'))
  let bundles: TsdownBundle[] = []
  try {
    await symlink(join(import.meta.dirname, '..', 'node_modules'), join(root, 'node_modules'), 'dir')
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: '@dsh-test/dev-web-watch', private: true, type: 'module' }))
    await writeFile(join(root, 'tsdown.config.ts'), `
import { defineConfig } from 'tsdown'
export default defineConfig({
  entry: { client: 'src.ts' }, outDir: 'lib', format: 'cjs', platform: 'browser', dts: false, clean: false,
  outputOptions: { entryFileNames: 'client.js' },
  hooks: { 'build:done': async () => {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(new URL('./hook-complete', import.meta.url), 'ready')
  } },
})
`)
    const sourcePath = join(root, 'src.ts')
    const bundlePath = join(root, 'lib/client.js')
    await writeFile(sourcePath, 'export const version = "watch-v1"\n')
    bundles = await watchClientPlugins(root, ['.'], 50)
    expect(await readFile(bundlePath, 'utf8')).toContain('watch-v1')
    expect(await readFile(join(root, 'hook-complete'), 'utf8')).toBe('ready')

    await new Promise(resolve => setTimeout(resolve, 1_000))
    await writeFile(sourcePath, `export const version = "watch-v2-${'x'.repeat(100)}"\n`)
    await expect.poll(async () => (await readFile(bundlePath, 'utf8')).includes('watch-v2-'), {
      timeout: 10_000,
    }).toBe(true)
  } finally {
    for (const bundle of bundles) await bundle[Symbol.asyncDispose]()
    await rm(root, { recursive: true, force: true })
  }
}, 20_000)
