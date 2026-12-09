/**
 * The icon settings face (`/ui/icons/#/settings`).
 *
 * The icon-manager schema is empty (nothing to configure yet — the column
 * density is intentionally not persisted, and the locale follows the
 * console), so the face is a single notice card. The rail row stays,
 * because every plugin family declares a settings entry (the two-word
 * label iron rule: this row renders 「设置」/ "Settings").
 *
 * @module @cheezmil/aek-icon-manager/web/src/pages/settings
 */
import type { ReactNode } from 'react'
import { PanelCard } from '../ui-kit.tsx'
import { useI18n } from '../i18n.tsx'

/** One unified outer-card body (32px, IV-round scale). */
const BODY = 'p-8'
/** The section-title style shared by every panel. */
const TITLE = 'relative mb-4 pl-3 text-base font-bold tracking-normal text-text before:absolute before:content-[""] before:left-0 before:top-0.75 before:h-4 before:w-1 before:rounded-3xs before:bg-primary'

/**
 * The icons settings page.
 * @returns the notice card.
 */
export function IconsSettingsPage(): ReactNode {
  const { t } = useI18n()
  return (
    <PanelCard>
      <div className={BODY}>
        <h2 className={TITLE}>{t('panel.iconsSettings')}</h2>
        <p className="text-xs-plus text-text-muted">{t('icons.noSettings')}</p>
      </div>
    </PanelCard>
  )
}
