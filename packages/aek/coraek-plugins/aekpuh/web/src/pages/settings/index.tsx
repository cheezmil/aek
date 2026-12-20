/**
 * 端口占用 settings panel — aekpuh global settings
 * (allocation start / GC days / frontier window) + config file location.
 * / the aekpuh settings panel. Copy resolves through useI18n() so the
 * panel follows the console's active language.
 */
import { useCallback, useEffect, useState } from 'react'
import { host, type AekPuhMeta } from '@/api/host-api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useI18n } from '@/i18n'

export default function SettingsPage() {
  const { t, tf } = useI18n()

  const [meta, setMeta] = useState<AekPuhMeta | null>(null)
  const [start, setStart] = useState('')
  const [gcDays, setGcDays] = useState('')
  const [frontierWindow, setFrontierWindow] = useState('')
  const [msg, setMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const m = await host.meta()
      setMeta(m)
      setStart(String(m.settings.start))
      setGcDays(String(m.settings.gcDays))
      setFrontierWindow(String(m.settings.frontierWindow))
    } catch (err) {
      setMsg(tf('settings.loadFailed', { message: err instanceof Error ? err.message : String(err) }))
    }
  }, [tf])

  useEffect(() => {
    void load()
  }, [load])

  const save = useCallback(async () => {
    setMsg(null)
    try {
      await host.patchSettings({
        start: Number(start) || undefined,
        gcDays: Number(gcDays) || undefined,
        frontierWindow: Number(frontierWindow) || undefined,
      })
      setMsg(t('settings.saved'))
      await load()
    } catch (err) {
      setMsg(tf('settings.saveFailed', { message: err instanceof Error ? err.message : String(err) }))
    }
  }, [start, gcDays, frontierWindow, load, t, tf])

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">{t('settings.title')}</h1>
          <p className="text-2xs text-muted-foreground">{t('settings.subtitle')}</p>
        </div>
        <a
          href="#/"
          className="text-2xs text-muted-foreground underline underline-offset-4"
        >
          {t('settings.back')}
        </a>
      </div>

      {msg && (
        <div className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-2xs">{msg}</div>
      )}

      {meta ? (
        <div className="space-y-4 rounded-lg border p-4">
          <div className="space-y-1 text-2xs text-muted-foreground">
            <Label>{t('settings.configFile')}</Label>
            <div className="truncate rounded bg-muted px-2 py-1 font-mono" title={meta.configFile}>
              {meta.configFile}
            </div>
            <div>{tf('settings.protocol', { protocol: meta.protocol })}</div>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="space-y-1">
              <Label>{t('settings.start')}</Label>
              <Input value={start} onChange={e => setStart(e.target.value)} inputMode="numeric" />
            </div>
            <div className="space-y-1">
              <Label>{t('settings.gcDays')}</Label>
              <Input value={gcDays} onChange={e => setGcDays(e.target.value)} inputMode="numeric" />
            </div>
            <div className="space-y-1">
              <Label>{t('settings.frontierWindow')}</Label>
              <Input
                value={frontierWindow}
                onChange={e => setFrontierWindow(e.target.value)}
                inputMode="numeric"
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => void save()}>
              {t('settings.save')}
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-2xs text-muted-foreground">{meta ? '' : t('common.loading')}</p>
      )}
    </div>
  )
}
