/**
 * The web-search SPA settings page (`/ui/websearch/#/settings`).
 *
 * Owns the three web-search host preferences (the host's
 * `WEBSEARCH_SETTINGS_SCHEMA` moved out of apps/aek-web, m04192): the
 * "no ranking classification" switch, the ranking refresh interval and the
 * key-recycle retention window. Values live in the HOST preferences store
 * (`/api/aek/preferences`) through PrefProvider — never localStorage (C11).
 *
 * Presentation layer (2026-12-10 rewrite): the shadcn `@/components/ui`
 * switch and the plain back-link are replaced by the beUI motion kit
 * (`components/beui/` — a springy switch and a press-scale ghost link). The
 * data flow (usePref → host preferences store) is untouched.
 *
 * @module @cheezmil/aek-websearch/web/src/pages/websearch/settings
 */
import { ButtonLink } from '@/components/beui/button'
import { Switch } from '@/components/beui/switch'
import { cn } from '@/lib/utils'
import type { ReactNode } from 'react'
import { Icon } from '../../Icons.tsx'
import { useI18n } from '../../i18n.tsx'
import { PREF_KEYS, parseBoolean, usePref } from '../../preferences.tsx'

/* Host-parity class strings (verbatim from apps/aek-web/src/ui-kit.tsx). */
const CARD = 'bg-card border border-border rounded-lg shadow-sm'
const CARD_BODY = 'p-6'

const ROW = 'flex items-start justify-between gap-4 py-3.5 border-b border-border last:border-b-0 last:pb-0'
const ROW_TEXT = 'flex flex-col gap-0.5 min-w-0'
const ROW_LABEL = 'text-xs-plus font-semibold text-text'
const ROW_HINT = 'text-text-secondary text-xs leading-160'
const RANGE_INPUT = 'w-24.5 shrink-0 h-8.5 px-2.5 border border-input rounded-sm bg-card text-text text-xs cursor-text outline-none focus:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
const RANGE_UNIT = 'text-text-muted text-2xs shrink-0 mt-1.5'

/** The ranking-TTL parser: a whole number within 1–168, else undefined. */
function parseTtlHours(raw: unknown): number | undefined {
  const value = typeof raw === 'number' ? raw : Number(raw)
  return Number.isFinite(value) && value >= 1 && value <= 168 ? Math.round(value) : undefined
}

/** The retention parser: a whole number within 1–90, else undefined. */
function parseRetentionDays(raw: unknown): number | undefined {
  const value = typeof raw === 'number' ? raw : Number(raw)
  return Number.isFinite(value) && value >= 1 && value <= 90 ? Math.round(value) : undefined
}

/**
 * The settings page. Every control writes optimistically to the host store;
 * the page links back to the panel root (`#/`) where changes take effect.
 * @returns the page.
 */
export function WebSearchSettingsPage(): ReactNode {
  const { t } = useI18n()
  const [noRanking, setNoRanking] = usePref(PREF_KEYS.websearchNoRanking, false, parseBoolean)
  const [ttlHours, setTtlHours] = usePref(PREF_KEYS.websearchRankingTtlHours, 24, parseTtlHours)
  const [retentionDays, setRetentionDays] = usePref(PREF_KEYS.keyRetentionDays, 7, parseRetentionDays)

  return (
    <div className="flex flex-col items-center min-h-full">
      <div className={cn(CARD, 'w-full max-w-100')}>
        <div className={CARD_BODY}>
          <div className="flex items-center justify-between gap-3 mb-4">
            <h1 className="text-base font-bold text-text m-0">{t('settings.group.websearch')}</h1>
            <ButtonLink
              variant="ghost"
              size="sm"
              href="#/"
              className="border border-border bg-surface-subtle text-text-secondary hover:text-primary hover:border-accent-border hover:bg-accent-soft"
            >
              <Icon name="chevronDown" size={12} className="-rotate-90" />
              {t('websearch.back')}
            </ButtonLink>
          </div>
          <div>
            <div className={ROW}>
              <div className={ROW_TEXT}>
                <span className={ROW_LABEL}>{t('settings.websearchNoRanking')}</span>
                <span className={ROW_HINT}>{t('settings.websearchNoRankingHint')}</span>
              </div>
              <Switch
                checked={noRanking}
                onCheckedChange={(checked) => { setNoRanking(checked) }}
                ariaLabel={t('settings.websearchNoRanking')}
              />
            </div>
            <div className={ROW}>
              <div className={ROW_TEXT}>
                <span className={ROW_LABEL}>{t('settings.websearchRankingTtl')}</span>
                <span className={ROW_HINT}>{t('settings.websearchRankingTtlHint')}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  className={RANGE_INPUT}
                  min={1}
                  max={168}
                  step={1}
                  value={ttlHours}
                  onChange={(event) => {
                    const value = Number(event.target.value)
                    if (Number.isFinite(value) && value >= 1 && value <= 168) setTtlHours(Math.round(value))
                  }}
                  aria-label={t('settings.websearchRankingTtl')}
                />
                <span className={RANGE_UNIT}>{t('common.hours')}</span>
              </div>
            </div>
            <div className={ROW}>
              <div className={ROW_TEXT}>
                <span className={ROW_LABEL}>{t('settings.keyRetentionDays')}</span>
                <span className={ROW_HINT}>{t('settings.keyRetentionDaysHint')}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  className={RANGE_INPUT}
                  min={1}
                  max={90}
                  step={1}
                  value={retentionDays}
                  onChange={(event) => {
                    const value = Number(event.target.value)
                    if (Number.isFinite(value) && value >= 1 && value <= 90) setRetentionDays(Math.round(value))
                  }}
                  aria-label={t('settings.keyRetentionDays')}
                />
                <span className={RANGE_UNIT}>{t('common.days')}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
