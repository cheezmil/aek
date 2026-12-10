import type { FileSystemPort } from '../ports/filesystem.js'
import { SkillsManagerError } from '../../shared/errors.js'
import { isSafeSkillName } from '../../shared/validation.js'
import { closestMatches } from '../../shared/text-distance.js'
import type { RegistryService } from './registry-service.js'

export type GetTarget = {
  name: string
  /** The canonical hub directory the skill lives in. */
  dir: string
  skillMd: string
}

/**
 * The reference layer (ADR-0017, CONTEXT "Reference layer"): a hub-only,
 * zero-retention read channel. Resolution never consults distribution state.
 */
export class GetService {
  constructor(
    private readonly fs: FileSystemPort,
    private readonly registry: RegistryService,
  ) {}

  /** Resolve a hub skill by name; a miss suggests near names (US21). */
  resolve(skill: string): GetTarget {
    const found = this.find(skill)
    if (found) return found
    const suggestions = closestMatches(skill, this.suggestionPool())
    throw new SkillsManagerError(
      'get_skill_missing',
      `Skill not found: ${skill}.${suggestions.length > 0 ? ` Did you mean: ${suggestions.join(', ')}?` : ' Run `aeksm list` to see hub skills.'}`,
      { skill, suggestions },
    )
  }

  /** The skill file verbatim — frontmatter (provenance mirror included) + body, byte-exact. */
  read(target: GetTarget): string {
    return this.fs.readText(target.skillMd)
  }

  private find(skill: string): GetTarget | undefined {
    if (isSafeSkillName(skill) && this.registry.skillExists(skill)) {
      return { name: skill, dir: this.registry.skillDir(skill), skillMd: this.registry.skillMdPath(skill) }
    }
    return undefined
  }

  /** Names a miss can suggest — every canonical hub skill is gettable. */
  private suggestionPool(): string[] {
    return this.registry.listCanonicalSkills()
  }
}
