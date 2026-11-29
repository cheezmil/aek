/**
 * Path display formatting for the quick-prompt SPA (BQ21-3).
 *
 * Client-side mirror of the console's `apps/aek-web/src/paths.ts`
 * `formatDisplayPath(absPath, home, platform, style)`: the host reports ABSOLUTE
 * paths (a Unix home path or a Windows drive path); the display form is a
 * rendering concern only — copy buttons ALWAYS copy the raw absolute
 * path. `home` / `platform` come from the host (`GET /meta`), never from the
 * client machine: the SPA may run in a browser on machine A against a host on
 * machine B. The display style follows the host preference
 * `aek-home.pathStyle` (default `abbreviated`), read via
 * `GET /api/aek/preferences` when the endpoint exists.
 *
 * 路径展示格式（BQ21-3）：宿主 console `formatDisplayPath` 的 SPA 端镜像。
 * 宿主报绝对路径，展示形式只是渲染关注点——复制按钮永远复制原始绝对路径。
 * home/platform 来自宿主 /meta（SPA 与宿主可能不同机）；展示风格跟随宿主偏好
 * aek-home.pathStyle（缺省 abbreviated）。
 */

/** The two display styles the host settings expose. */
export type PathStyle = 'abbreviated' | 'full'

/**
 * Render one host-absolute path in the user's chosen display style.
 * Mirrors the host implementation 1:1 (same edge cases, same output).
 */
export function formatDisplayPath(
  absPath: string | undefined,
  home: string | undefined,
  platform: string | undefined,
  style: PathStyle,
): string {
  if (absPath === undefined || absPath.length === 0 || style === 'full') return absPath ?? ''
  if (home === undefined || home.length === 0) return absPath
  if (platform === 'win32') {
    // Windows: home is the user's profile dir; show `%USERPROFILE%\rest` with
    // backslashes, normalizing any forward slashes the host slipped in.
    const separator = home.endsWith('\\') ? '' : '\\'
    let rest = ''
    if (absPath.startsWith(home + separator)) {
      rest = absPath.slice(home.length + separator.length)
    } else if (absPath.startsWith(home + '/')) {
      rest = absPath.slice(home.length + 1)
    } else {
      return absPath
    }
    return `%USERPROFILE%\\${rest.split('/').join('\\')}`
  }
  // posix: home is `/Users/<user>` or `/home/<user>`; show `~/rest`.
  return absPath.startsWith(home + '/') ? `~${absPath.slice(home.length)}` : absPath
}

/** Parse the stored `aek-home.pathStyle` value (host defaults when unknown). */
export function parsePathStyle(raw: unknown): PathStyle {
  return raw === 'full' ? 'full' : 'abbreviated'
}
