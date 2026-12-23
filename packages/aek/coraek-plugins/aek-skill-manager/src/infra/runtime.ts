import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCoreServices } from '../core/index.js'
import { SkillHomeResolver, type SkillHomeResolution } from '../core/services/skill-home-resolver.js'
import type { CatalogSnapshot } from '../core/model/catalog.js'
import { NodeFileSystem } from './fs-skill-home.js'
import { GitCli } from './git-cli.js'
import { HttpDownloadClient } from './http-download-client.js'
import { ShellRunner } from './shell-runner.js'

export type RuntimeOptions = {
  home?: string
  cwd?: string
  env?: Record<string, string | undefined>
  userHome?: string
  catalogSnapshot?: CatalogSnapshot
  /**
   * Environment used for CATALOG path-variable resolution only (agent global
   * skill dirs like `$dshHome/skills` and their detection probes). When
   * omitted, `env` is used — the right default for the CLI, where the
   * operator's own environment is authoritative. The in-process host passes
   * a de-pinned copy instead: coraek's home layer pins `DSH_HOME` to the AEK
   * slot (so the host's OWN home resolves there), while the catalog's `dsh`
   * agent describes the EXTERNAL DSH product — resolving it against the
   * pinned value would distribute skills into the AEK slot's own skills dir,
   * which the real DSH never reads. Stripping the pinned value falls back
   * to the variable's declared default.
   */
  catalogEnv?: Record<string, string | undefined>
  /** Ensure the default hub when missing (bootstrap only, ADR-0014). An explicit home is always ensured. */
  ensureDefaultHub?: boolean
}

/** The full engine composition plus the hub resolution — what the CLI and the host service build. */
export type RuntimeServices = ReturnType<typeof createCoreServices> & { resolution: SkillHomeResolution }

export function projectRootFromImportMeta(metaUrl: string) {
  return path.resolve(path.dirname(fileURLToPath(metaUrl)), '..', '..')
}

/**
 * The version the frontmatter mirror stamps as its writer identity — read
 * from THIS package's own root (src/infra or dist/infra both resolve two
 * levels up to it), never from the operator's project: stamping a foreign
 * version would corrupt the "who wrote this evidence" claim (US14). An
 * unreadable package.json degrades to null (version key omitted), never a
 * crash at the composition root.
 */
function ownCliVersion(fs: NodeFileSystem): string | null {
  try {
    return (JSON.parse(fs.readText(path.join(projectRootFromImportMeta(import.meta.url), 'package.json'))) as { version: string }).version
  } catch {
    return null
  }
}

export function createRuntimeServices(options: RuntimeOptions = {}, projectRoot = process.cwd()): RuntimeServices {
  const fs = new NodeFileSystem()
  const resolver = new SkillHomeResolver(fs)
  const resolution = resolver.resolve({
    explicitHome: options.home,
    cwd: options.cwd || process.cwd(),
    env: options.env || process.env,
    createDefault: Boolean(options.ensureDefaultHub),
  })
  const git = new GitCli()
  const processRunner = new ShellRunner()
  const env = options.env || process.env
  const userHome = options.userHome || env.SKILLS_MANAGER_USER_HOME
  const cliVersion = ownCliVersion(fs)
  const services = createCoreServices({
    skillHomeRoot: resolution.root,
    projectRoot,
    fs,
    git,
    processRunner,
    userHome,
    env: options.env,
    catalogEnv: options.catalogEnv,
    catalogSnapshot: options.catalogSnapshot,
    http: new HttpDownloadClient(),
    cliVersion,
  })
  if (options.ensureDefaultHub) services.skillHome.ensure()
  return { ...services, resolution } satisfies ReturnType<typeof createCoreServices> & { resolution: SkillHomeResolution }
}
