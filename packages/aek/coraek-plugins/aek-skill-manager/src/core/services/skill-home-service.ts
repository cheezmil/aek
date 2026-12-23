import path from 'node:path'
import type { SkillHome } from '../model/index.js'
import type { FileSystemPort } from '../ports/filesystem.js'

/** The registry file shipped today (JSON5) and the pre-cutover YAML twin. */
export const REGISTRY_FILENAME = 'registry.json5'
export const REGISTRY_LEGACY_FILENAME = 'registry.yaml'

/** The legacy twin sitting next to a registry file. */
export function registryLegacyFile(registryFile: string): string {
  return path.join(path.dirname(registryFile), REGISTRY_LEGACY_FILENAME)
}

export function createSkillHome(root: string): SkillHome {
  return {
    root: path.resolve(root),
    skillsDir: path.resolve(root, 'skills'),
    viewsDir: path.resolve(root, 'views'),
    collectionsDir: path.resolve(root, 'collections'),
    registryFile: path.resolve(root, REGISTRY_FILENAME),
    activityFile: path.resolve(root, '.skills', 'activity.jsonl'),
  }
}

/** The byte-exact empty registry `ensure()` writes. Sync's placeholder probe
 *  (ticket 07) matches against this single definition: a registry whose whole
 *  content is this carries zero user data by construction. */
export const EMPTY_REGISTRY_FILE = '{"skills":{}}\n'

export class SkillHomeService {
  constructor(private readonly fs: FileSystemPort, readonly home: SkillHome) {}

  isSkillHome(root = this.home.root) {
    const dir = this.fs.kind(path.join(root, 'skills')) === 'directory'
    if (!dir) return false
    return this.fs.kind(path.join(root, REGISTRY_FILENAME)) === 'file'
      || this.fs.kind(path.join(root, REGISTRY_LEGACY_FILENAME)) === 'file'
  }

  ensure() {
    this.fs.makeDirectory(this.home.root)
    this.fs.makeDirectory(this.home.skillsDir)
    this.fs.makeDirectory(this.home.collectionsDir)
    // A hub still on the pre-JSON5 twin migrates on read/save; only create
    // the empty placeholder when NEITHER form exists yet.
    if (!this.fs.exists(this.home.registryFile) && !this.fs.exists(registryLegacyFile(this.home.registryFile))) {
      this.fs.writeText(this.home.registryFile, EMPTY_REGISTRY_FILE)
    }
    return this.home
  }

  path(...parts: string[]) {
    return path.join(this.home.root, ...parts)
  }
}
