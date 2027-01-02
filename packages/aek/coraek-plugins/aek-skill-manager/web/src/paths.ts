/**
 * Path display formatting for the AEK console (Q round, 2026-11-12).
 *
 * The host reports ABSOLUTE paths (`/Users/<user>/.aek/...` or
 * `C:\Users\<user>\.aek\...`). The user asked for the home prefix to show
 * as `~/` on macOS / Linux and as `%USERPROFILE%` (with BACKSLASHES) on
 * Windows, switchable to "full" in the settings. The display form is a
 * rendering concern only: copy buttons ALWAYS copy the raw absolute path.
 *
 * The home directory and platform come from the host facts
 * (`/api/aek/console/facts`), never from the client machine: the console
 * may run in a browser on machine A against a host on machine B.
 *
 * @module @cheezmil/aek-websearch/web/src/paths
 */

/** The two display styles the settings expose. */
type PathStyle = 'abbreviated' | 'full'
