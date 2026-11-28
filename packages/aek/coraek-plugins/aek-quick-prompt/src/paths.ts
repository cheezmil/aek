/**
 * Data-root resolution + the traversal guard for prompt file paths.
 *
 * The data root is ALWAYS resolved through `@cheezmil/coraek/home`
 * (`aekHomePath('quick-prompt')`), which follows the container manifest and
 * the active slot (`current` / `next`). No absolute path or username is
 * hardcoded anywhere in this package.
 *
 * Path semantics mirror aekqp `electron/main.ts resolvePathFromAppRoot`:
 *   - an ABSOLUTE path passes through untouched (user-chosen external dirs
 *     like `fixedPromptDirPath` are legitimate user data);
 *   - a RELATIVE path must stay inside the data root — `..` that escapes the
 *     root is rejected (the aekqp incident that created this guard: a
 *     renderer once wrote `../.cheezmil_task_manager/…` next to the root).
 *
 * @module @cheezmil/aek-quick-prompt/paths
 */

import { isAbsolute, relative, resolve, sep } from 'node:path'
import { aekHomePath } from '@cheezmil/coraek/home'

/** Error code for a relative path that would escape the data root. */
export const CODE_PATH_ESCAPE = 'path-escape'

/** Thrown when a relative prompt path escapes the quick-prompt data root. */
export class PathEscapeError extends Error {
  readonly code = CODE_PATH_ESCAPE
  constructor(targetPath: string, resolved: string, dataRoot: string) {
    super(
      `拒绝越界路径 (path escapes the quick-prompt data root): ${targetPath} -> ${resolved} (must stay inside ${dataRoot})`,
    )
    this.name = 'PathEscapeError'
  }
}

/**
 * @returns the absolute quick-prompt data root of the active slot
 * (`<slotHome>/quick-prompt`, manifest-aware).
 */
export function quickPromptDataRoot(): string {
  return aekHomePath('quick-prompt')
}

/**
 * Resolve a prompt-file path under the data root with the aekqp guard.
 * @param targetPath - relative path from the data root, or an absolute user path.
 * @param dataRoot - explicit root (tests); defaults to {@link quickPromptDataRoot}.
 * @throws {PathEscapeError} when a relative path escapes the root.
 */
export function resolvePromptPath(targetPath: string, dataRoot?: string): string {
  const root = dataRoot ?? quickPromptDataRoot()
  if (isAbsolute(targetPath)) return targetPath
  const resolved = resolve(root, targetPath)
  const rel = relative(root, resolved)
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new PathEscapeError(targetPath, resolved, root)
  }
  return resolved
}

/** True when `resolved` stays inside `dataRoot` (absolute user paths pass). */
export function isInsideDataRoot(resolved: string, dataRoot: string): boolean {
  if (isAbsolute(resolved) && !resolved.startsWith(dataRoot)) return false
  const rel = relative(dataRoot, resolved)
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}
