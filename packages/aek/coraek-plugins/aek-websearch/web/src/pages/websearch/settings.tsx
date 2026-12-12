/**
 * The web-search SPA settings page (`/ui/websearch/#/settings`).
 *
 * Owns the three web-search host preferences (the host's
 * `WEBSEARCH_SETTINGS_SCHEMA` moved out of apps/aek-web, m04192): the
 * "no ranking classification" switch, the ranking refresh interval and the
 * key-recycle retention window. Values live in the HOST preferences store
 * (`/api/aek/preferences`) through PrefProvider — never localStorage (C11).
 *
 * Presentation layer (2026-12-12, house-style rewrite): the page speaks the
 * console's house language — a glyph-tile header with a back link, and the
 * three preference rows inside one beUI Card with hairline dividers. The
 * beUI motion kit (`components/beui/` — switch, press-scale link, card)
 * renders every control; the data flow (usePref → host preferences store)
 * is untouched.
 *
 * @module @cheezmil/aek-websearch/web/src/pages/websearch/settings
 */
import { ButtonLink } from '@/components/beui/button'
import { Card, CardContent } from '@/components/beui/card'
import { Switch } from '@/components/beui/switch'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { ReactNode } from 'react'
import { Icon } from '../../Icons.tsx'
import { useI18n } from '../../i18n.tsx'
import { PREF_KEYS, parseBoolean, usePref } from '../../preferences.tsx'
import { ViewHeader } from '../../ui-kit.tsx'

/* House display-surface class strings. */
const ROW = 'flex items-center justify-between gap-4 border-b border-border/70 py-3.5 last:border-b-0'
const ROW_TEXT = 'flex min-w-0 flex-col gap-0.5'
const ROW_LABEL = 'text-xs-plus font-medium text-text'
const ROW_HINT = 'text-2xs leading-[1.5] text-muted-foreground'
const RANGE_UNIT = 'shrink-0 text-2xs text-muted-foreground'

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
    <div className="flex flex-col items-center">
      <div className="flex w-full max-w-100 flex-col gap-4">
        <ViewHeader
          icon="globe"
          title={t('settings.group.websearch')}
        >
          <ButtonLink
            variant="ghost"
            size="sm"
            href="#/"
            className="border border-border bg-surface-subtle text-text-secondary hover:text-primary hover:border-accent-border hover:bg-accent-soft"
          >
            <Icon name="arrowLeft" size={13} />
            {t('websearch.back')}
          </ButtonLink>
        </ViewHeader>

        <Card size="compact">
          <CardContent className="flex flex-col">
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
                <Input
                  type="number"
                  min={1}
                  max={168}
                  step={1}
                  value={ttlHours}
                  onChange={(event) => {
                    const value = Number(event.target.value)
                    if (Number.isFinite(value) && value >= 1 && value <= 168) setTtlHours(Math.round(value))
                  }}
                  aria-label={t('settings.websearchRankingTtl')}
                  className={cn('w-24 h-8.5 shrink-0 text-xs-plus cursor-text bg-background')}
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
                <Input
                  type="number"
                  min={1}
                  max={90}
                  step={1}
                  value={retentionDays}
                  onChange={(event) => {
                    const value = Number(event.target.value)
                    if (Number.isFinite(value) && value >= 1 && value <= 90) setRetentionDays(Math.round(value))
                  }}
                  aria-label={t('settings.keyRetentionDays')}
                  className={cn('w-24 h-8.5 shrink-0 text-xs-plus cursor-text bg-background')}
                />
                <span className={RANGE_UNIT}>{t('common.days')}</span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
