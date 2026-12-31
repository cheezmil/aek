// slim-r5b: dsh-settings cut (B族) — minimal ctx.settings face for the auto-configure call below.
declare module '@deepseek-ai/cordis' {
  interface Context {
    readonly settings: {
      configure(config: { readonly auto?: boolean }, fiber: unknown): void
    }
  }
}
/** Host registration for the browser locale preference. */

import type { Volatile, Context } from '@deepseek-ai/cordis'

import z from '@deepseek-ai/schemastery'
import { LOCALE_PREFERENCE_FIELD } from './locale-settings.ts'

import { LocaleSettingsFields } from './locale-settings.ts'

export {
  LOCALE_IDS, LOCALE_PREFERENCE_FIELD, LOCALE_SETTINGS_NAMESPACE,
  type BuiltInLocaleId, type LocaleId, type LocaleSettings,
} from './locale-settings.ts'

/** Runtime preferences projected to the browser. */
export interface Config {
  /** Explicit locale; omission follows the browser. */
  preference: Volatile<string | undefined>
}

/** Live preferences projected to the browser. */
export const Config = z.object({
  [LOCALE_PREFERENCE_FIELD]: LocaleSettingsFields[LOCALE_PREFERENCE_FIELD].volatile(),
})

/** Host preferences are consumed through the configuration form projection.
 * @param _ctx Plugin context used for optional settings presentation.
 */
export function apply(_ctx: Context): void {
  // slim-r5b: the dsh-settings auto-configure call is gone with the cut service;
  // the locale preference is projected from Config at render time instead.
}
