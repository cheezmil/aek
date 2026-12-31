// slim-r5b: dsh-settings cut (B族) — the settings service no longer composes in the
// slim host, so the auto-configure call is gone; the panel renders from Config directly.
/** Host registration of shared Web and desktop developer-tool preferences. */

import type { Volatile, Context } from '@deepseek-ai/cordis'

import z from '@deepseek-ai/schemastery'
import { DeveloperToolsSettingsFields } from './developer-tools-settings.ts'

/** Runtime preferences projected to the browser. */
export interface Config {
  /** Whether developer tools are enabled. */
  enabled: Volatile<boolean>
}

/** Live preferences projected to the browser. */
export const Config = z.object({
  enabled: DeveloperToolsSettingsFields['enabled'].volatile(),
})

/** Host preferences are consumed through the configuration form projection.
 * @param _ctx Plugin context used for optional settings presentation.
 */
export function apply(_ctx: Context): void {
  // slim-r5b: the dsh-settings auto-configure call is gone with the cut service;
  // the developer-tools panel is projected from Config at render time instead.
}
