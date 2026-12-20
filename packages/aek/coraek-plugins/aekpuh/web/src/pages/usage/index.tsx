/**
 * 端口占用 panel — the aekpuh feature surface:
 *   - live port-usage table with inline purpose-name editing (PUT /ports/purpose)
 *   - quick register / span / release actions
 *   - banned & reserved ports, project rows, GC
 * / the main aekpuh console panel. All copy resolves through useI18n()
 * (the shipped i18n/ resources), so the panel speaks the console's language.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { host, type AekPuhMeta, type AekPuhSnapshot } from '@/api/host-api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Check, Copy } from 'lucide-react'
import { useI18n } from '@/i18n'

/** Format an ISO timestamp in the active console locale. */
const useFmtTs = (locale: 'zh-CN' | 'en-US') =>
  useCallback(
    (iso: string | undefined | null): string => {
      if (!iso) return '—'
      const d = new Date(iso)
      if (Number.isNaN(d.getTime())) return iso
      return d.toLocaleString(locale === 'en-US' ? 'en-US' : 'zh-CN', { hour12: false })
    },
    [locale],
  )

export default function UsagePage() {
  const { t, tf, locale } = useI18n()
  const fmtTs = useFmtTs(locale)

  const [snap, setSnap] = useState<AekPuhSnapshot | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // host meta (skill 路径等宿主侧事实)
  const [meta, setMeta] = useState<AekPuhMeta | null>(null)
  const [skillCopied, setSkillCopied] = useState(false)
  // inline-edited purpose drafts: port -> draft text
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  const [busyPort, setBusyPort] = useState<number | null>(null)

  // quick-register form
  const [qrProject, setQrProject] = useState('')
  const [qrPort, setQrPort] = useState('')
  const [qrPurpose, setQrPurpose] = useState('')
  const [qrSpan, setQrSpan] = useState('')

  const refresh = useCallback(async (showError: boolean) => {
    try {
      setSnap(await host.snapshot())
      setLoadError(null)
    } catch (err) {
      if (showError) setLoadError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  useEffect(() => {
    void refresh(false)
  }, [refresh])

  useEffect(() => {
    host.meta()
      .then(setMeta)
      .catch(() => setMeta(null))
  }, [])

  const flash = (msg: string) => {
    setNotice(msg)
    window.setTimeout(() => setNotice(null), 4000)
  }

  /** 复制「引导语 + skill 路径」给 AI 的粘贴文本：clipboard API，受限环境回落 execCommand。 */
  const copyText = useCallback(
    async (text: string, okMsg: string, failMsg: string) => {
      let ok = false
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text)
          ok = true
        }
      } catch {
        ok = false
      }
      if (!ok) {
        try {
          const ta = document.createElement('textarea')
          ta.value = text
          ta.style.position = 'fixed'
          ta.style.opacity = '0'
          document.body.appendChild(ta)
          ta.select()
          ok = document.execCommand('copy')
          document.body.removeChild(ta)
        } catch {
          ok = false
        }
      }
      if (ok) {
        setSkillCopied(true)
        window.setTimeout(() => setSkillCopied(false), 2000)
        flash(okMsg)
      } else {
        flash(failMsg)
      }
    },
    [flash],
  )

  const skillPath = meta?.skillPath ?? null

  /** 粘贴给 AI 的简短引导：只指路（skill 里已有完整规则，不赘述）。 */
  const skillGuide = skillPath
    ? [t('skill.guide'), `${skillPath}/SKILL.md`].join('\n')
    : null

  const commitPurpose = useCallback(
    async (port: number, project: string, saved: string) => {
      const draft = (drafts[port] ?? '').trim()
      if (!draft || draft === saved) {
        setDrafts((d) => {
          const n = { ...d }
          delete n[port]
          return n
        })
        return
      }
      setBusyPort(port)
      try {
        await host.renamePortPurpose(port, draft, project)
        flash(tf('msg.purposeRenamed', { port, name: draft }))
        await refresh(true)
      } catch (err) {
        flash(tf('msg.renameFailed', { message: err instanceof Error ? err.message : String(err) }))
      } finally {
        setBusyPort(null)
      }
    },
    [drafts, refresh, tf],
  )

  const releaseOne = useCallback(
    async (port: number) => {
      try {
        await host.releasePorts([port])
        flash(tf('msg.portReleased', { port }))
        await refresh(true)
      } catch (err) {
        flash(tf('msg.releaseFailed', { message: err instanceof Error ? err.message : String(err) }))
      }
    },
    [refresh, tf],
  )

  const quickRegister = useCallback(async () => {
    const project = qrProject.trim()
    if (!project) return
    const port = qrPort.trim() === '' ? null : Number(qrPort)
    try {
      const r = await host.usePort(project, port, qrPurpose.trim() || t('field.unnamed'))
      flash(
        tf('msg.registered', {
          project,
          mode: r.autoChosen ? t('register.auto') : t('register.assigned'),
          port: r.port,
        }),
      )
      setQrPort('')
      setQrPurpose('')
      await refresh(true)
    } catch (err) {
      flash(tf('msg.registerFailed', { message: err instanceof Error ? err.message : String(err) }))
    }
  }, [qrProject, qrPort, qrPurpose, refresh, t, tf])

  const quickSpan = useCallback(async () => {
    const project = qrProject.trim()
    const n = Number(qrSpan)
    if (!project || !Number.isInteger(n) || n <= 0) return
    try {
      const r = await host.spanPort(project, n)
      flash(
        tf('msg.spanReserved', {
          project,
          range: `${r.start}–${r.start + r.len - 1}`,
          n: r.len,
        }),
      )
      setQrSpan('')
      await refresh(true)
    } catch (err) {
      flash(tf('msg.spanFailed', { message: err instanceof Error ? err.message : String(err) }))
    }
  }, [qrProject, qrSpan, refresh, tf])

  const runGc = useCallback(async () => {
    try {
      const r = await host.gc(false)
      flash(
        r.reclaimed.length === 0
          ? t('msg.gcNone')
          : tf('msg.gcReclaimed', { n: r.reclaimed.length, list: r.reclaimed.join('、') }),
      )
      await refresh(true)
    } catch (err) {
      flash(tf('msg.gcFailed', { message: err instanceof Error ? err.message : String(err) }))
    }
  }, [refresh, t, tf])

  const banned = useMemo(() => snap?.banned ?? [], [snap])
  const used = useMemo(() => snap?.used ?? [], [snap])
  const projects = useMemo(() => snap?.projects ?? [], [snap])
  const reserved = useMemo(() => snap?.reserved ?? [], [snap])

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">{t('panel.title')}</h1>
          <p className="text-2xs text-muted-foreground">{t('panel.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <a href="#/settings" className="text-2xs text-muted-foreground underline underline-offset-4">
            {t('action.settings')}
          </a>
          <Button variant="outline" size="sm" onClick={() => void refresh(true)}>
            {t('action.refresh')}
          </Button>
        </div>
      </div>

      {notice && <div className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-2xs">{notice}</div>}
      {loadError && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-2xs text-destructive">
          {tf('msg.loadFailed', { message: loadError })}
        </div>
      )}

      {skillPath && skillGuide && (
        <section className="flex items-center gap-3 rounded-lg border bg-card p-3">
          <Button
            variant="outline"
            size="icon"
            aria-label={t('skill.copyAria')}
            title={t('skill.copyTitle')}
            onClick={() => void copyText(skillGuide, t('msg.copied'), `${t('msg.copyFail')}\n${skillGuide}`)}
          >
            {skillCopied ? <Check className="size-4 text-primary" /> : <Copy className="size-4" />}
          </Button>
          <p className="min-w-0 flex-1 text-2xs text-muted-foreground">{t('skill.hint')}</p>
          <span
            className={`hidden shrink-0 truncate font-mono text-2xxs text-muted-foreground lg:block lg:max-w-64 ${
              skillCopied ? 'text-primary' : ''
            }`}
            title={skillPath}
          >
            {skillPath}
          </span>
        </section>
      )}

      {!snap && !loadError && <p className="text-2xs text-muted-foreground">{t('common.loading')}</p>}

      {snap && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label={t('stat.used')} value={String(snap.totalUsed)} />
            <Stat label={t('stat.banned')} value={String(snap.banned.length)} />
            <Stat label={t('stat.projects')} value={String(snap.projects.length)} />
            <Stat
              label={t('stat.firstFree')}
              value={snap.firstFree === null ? t('stat.none') : String(snap.firstFree)}
            />
          </div>

          <section className="space-y-2">
            <h2 className="text-sm font-medium">{t('section.used')}</h2>
            {used.length === 0 ? (
              <p className="text-2xs text-muted-foreground">{t('used.empty')}</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-2xs">
                  <thead>
                    <tr className="border-b bg-muted/40 text-left">
                      <th className="px-3 py-2 font-medium">{t('col.port')}</th>
                      <th className="px-3 py-2 font-medium">{t('col.project')}</th>
                      <th className="px-3 py-2 font-medium">{t('col.purpose')}</th>
                      <th className="px-3 py-2 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {used.map(u => (
                      <tr key={`${u.project}-${u.port}`} className="border-b last:border-0">
                        <td className="px-3 py-2 font-mono">{u.port}</td>
                        <td className="px-3 py-2">{u.project}</td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <Input
                              className="h-6 min-w-40 flex-1 text-2xs"
                              value={drafts[u.port] ?? u.purpose}
                              placeholder={u.purpose}
                              onChange={e =>
                                setDrafts(d => ({ ...d, [u.port]: e.target.value }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  void commitPurpose(u.port, u.project, u.purpose)
                                }
                              }}
                              onBlur={() => void commitPurpose(u.port, u.project, u.purpose)}
                              disabled={busyPort === u.port}
                            />
                            {busyPort === u.port && <span className="text-muted-foreground">{t('common.saving')}</span>}
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => void releaseOne(u.port)}
                          >
                            {t('action.release')}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h2 className="text-sm font-medium">{t('section.register')}</h2>
            <div className="flex flex-wrap items-end gap-3 rounded-lg border p-3">
              <label className="space-y-1 text-2xs text-muted-foreground">
                {t('field.project')}
                <Input
                  className="h-7 w-40"
                  value={qrProject}
                  placeholder="my-project"
                  onChange={e => setQrProject(e.target.value)}
                />
              </label>
              <label className="space-y-1 text-2xs text-muted-foreground">
                {t('field.port')}
                <Input
                  className="h-7 w-24"
                  value={qrPort}
                  placeholder={t('field.portPlaceholder')}
                  onChange={e => setQrPort(e.target.value)}
                />
              </label>
              <label className="space-y-1 text-2xs text-muted-foreground">
                {t('field.purpose')}
                <Input
                  className="h-7 w-40"
                  value={qrPurpose}
                  placeholder={t('field.purposePlaceholder')}
                  onChange={e => setQrPurpose(e.target.value)}
                />
              </label>
              <Button size="sm" onClick={() => void quickRegister()} disabled={!qrProject.trim()}>
                {t('action.register')}
              </Button>
              <label className="space-y-1 text-2xs text-muted-foreground">
                {t('field.spanCount')}
                <Input
                  className="h-7 w-20"
                  value={qrSpan}
                  placeholder="5"
                  onChange={e => setQrSpan(e.target.value)}
                />
              </label>
              <Button size="sm" variant="secondary" onClick={() => void quickSpan()}>
                {t('action.span')}
              </Button>
            </div>
          </section>

          <div className="grid gap-6 md:grid-cols-2">
            <section className="space-y-2">
              <h2 className="text-sm font-medium">
                {t('section.banned')} <Badge variant="secondary">{banned.length}</Badge>
              </h2>
              {banned.length === 0 ? (
                <p className="text-2xs text-muted-foreground">{t('banned.empty')}</p>
              ) : (
                <div className="space-y-1">
                  {banned.map(b => (
                    <div key={b.port} className="flex items-center justify-between gap-2 rounded border px-2 py-1 text-2xs">
                      <span className="font-mono">{b.port}</span>
                      <span className="flex-1 truncate text-muted-foreground" title={b.reason}>
                        {b.reason} · {fmtTs(b.at)}
                      </span>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={async () => {
                          try {
                            await host.unbanPort(b.port)
                            flash(tf('msg.unbanned', { port: b.port }))
                            await refresh(true)
                          } catch (err) {
                            flash(tf('msg.opFailed', { message: err instanceof Error ? err.message : String(err) }))
                          }
                        }}
                      >
                        {t('action.unban')}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="space-y-2">
              <h2 className="text-sm font-medium">{t('section.reserved')}</h2>
              {reserved.length === 0 ? (
                <p className="text-2xs text-muted-foreground">{t('reserved.empty')}</p>
              ) : (
                <div className="space-y-1">
                  {reserved.map(r => (
                    <div key={r.port} className="flex items-center justify-between gap-2 rounded border px-2 py-1 text-2xs">
                      <span className="font-mono">{r.port}</span>
                      <span className="flex-1 truncate text-muted-foreground">{r.purpose}</span>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => void releaseOne(r.port)}
                      >
                        {t('action.unreserve')}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium">{t('section.projects')}</h2>
              <Button size="xs" variant="secondary" onClick={() => void runGc()}>
                {t('action.gc')}
              </Button>
            </div>
            {projects.length === 0 ? (
              <p className="text-2xs text-muted-foreground">{t('projects.empty')}</p>
            ) : (
              <div className="space-y-1">
                {projects.map(p => (
                  <div key={p.name} className="flex items-center justify-between gap-2 rounded border px-2 py-1.5 text-2xs">
                    <div className="flex flex-1 items-center gap-2">
                      <span className="font-medium">{p.name}</span>
                      <span className="text-muted-foreground">
                        {tf('project.used', { n: p.usedCount })}
                        {p.span ? tf('project.spanSuffix', { range: `${p.span.start}–${p.span.start + p.span.len - 1}` }) : ''}
                      </span>
                      {p.gcEligible && <Badge variant="outline">{t('project.reclaimable')}</Badge>}
                    </div>
                    <span className="text-2xxs text-muted-foreground">
                      {tf('project.timestamps', { at: fmtTs(p.at), touched: fmtTs(p.touched) })}
                    </span>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={async () => {
                        try {
                          await host.releaseProject(p.name)
                          flash(tf('msg.projectReleased', { name: p.name }))
                          await refresh(true)
                        } catch (err) {
                          flash(tf('msg.releaseFailed', { message: err instanceof Error ? err.message : String(err) }))
                        }
                      }}
                    >
                      {t('action.releaseProject')}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="text-2xxs text-muted-foreground">{label}</div>
      <div className="mt-1 text-lg font-semibold">{value}</div>
    </div>
  )
}
