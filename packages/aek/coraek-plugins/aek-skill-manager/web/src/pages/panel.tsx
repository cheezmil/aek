/**
 * The skill-manager panel — the BH round: the xingkongliang skills-manager
 * front IA re-voiced for the aeksm engine (route A: the reference's UI
 * shapes, our own widgets — P16; the webui + backend stay the center — P15).
 *
 * Plan C (2026-11-20 user ruling m02462, supersedes Plan B's in-panel
 * sidebar): the reference's LEFT COLUMN lives in the HOST's secondary rail
 * (`PluginSubNav`) — the flat skills-family routes (技能库 / 安装 Skills /
 * 备份 / Skill 设置) plus the plugin-filled extras sections (the 各个agent
 * sub-list, each agent row with its brand icon, the optional Projects
 * group), published through the `rail-extras` store. BI round: the
 * reference's Preset face is dropped (ADR-0019 stays engine-side only).
 * M round: the secondary rail (PluginSubNav + rail-extras) was deleted and
 * collapsed into the single console tree — this panel now re-published the
 * agent list as a NESTED tree-extras group under its own family folder
 * (the `setTreeExtras('skills', …)` effect in `SkillsPanelBody`).
 * The panel renders the single view column: the base view is derived from
 * the host's active panel (`skillViewOfPanel`); the workspace / project
 * drill-throughs are panel-local state the extras rows drive.
 *
 * Data: one `useSkills` for the whole panel (the host's `/api/aek/skills/*`,
 * the SAME in-process engine the `aeksm` CLI drives); the shared notice slot
 * (single line, 4s TTL) is owned here. When the host predates the API
 * (404 = `unsupported`), the panel degrades to the thin CLI-bridge surface
 * (the `SkillsPanel`) instead of a dead page.
 *
 * @module @cheezmil/aek-web/src/SkillsManagerPanel
 */
import { useCallback, useEffect, useState } from 'react'
import { Icon } from '../Icons.tsx'
import { useI18n } from '../i18n.tsx'
import { PanelCard, Spinner } from '../ui-kit.tsx'
import { useSkills } from '../useSkills.ts'
import {
  expireNotice,
  idleNotice,
  showNotice,
  type NoticeSlot,
} from '../domain/noticeSlot.ts'
import {
  SkillViewProvider,
  type SkillNav,
} from '../views/shared.tsx'
import { LibraryView } from '../views/LibraryView.tsx'
import { AddView } from '../views/AddView.tsx'
import { EmptyStateView } from '../views/EmptyStateView.tsx'
import { AgentWorkspaceView } from '../views/AgentWorkspaceView.tsx'
import { agentSkillCounts } from '../domain/workspace.ts'
import { agentIconUrl } from '../domain/agentIcons.ts'
import {
  setTreeExtras,
  useExtrasDrill,
  useExtrasNavClear,
  type TreeExtrasGroup,
} from '../host-extras.ts'

import { SkillsPanel } from '../ConsolePanels.tsx'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * The skill-manager panel — the SPA root face (m04192③).
 *
 * The host embeds this document at its declared `aek.panels` URL
 * (`/ui/skills/`); the panel face is the dashboard view with its panel-local
 * drill-throughs (add / workspace / project). The 各个agent list lives in the
 * HOST's single console tree (a tree-extras GROUP under this family folder)
 * — published across the iframe boundary by {@link setTreeExtras} (plain
 * data + same-origin icon URLs), and driven back by the host's `drill` /
 * `nav-clear` messages ({@link useExtrasDrill} / {@link useExtrasNavClear}).
 * The base view is always the dashboard (the SPA owns only its two faces —
 * panel + settings — so there is no host panel pref to read).
 *
 * @param refreshSignal - a number bump re-fetches the overview (0: the SPA
 *   has no sidebar refresh button; the panel's own `refresh()` covers
 *   post-action reloads, exactly like the web-search SPA).
 */
export function SkillsManagerPanel({ refreshSignal }: { refreshSignal: number }) {
  const { t } = useI18n()
  const skills = useSkills(refreshSignal)
  // Older host (no skill-hub API): degrade to the CLI-bridge console, never
  // render a dead page.
  if (skills.unsupported) return <SkillsPanel refreshSignal={refreshSignal} />

  if (skills.error !== undefined && skills.overview === undefined) {
    return (
      <PanelCard>
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <Icon name="alert" size={20} />
          <div className="text-sm text-muted-foreground">{t('skills.error')}: {skills.error}</div>
          <Button variant="secondary" size="sm" onClick={skills.refresh}>{t('skills.retry')}</Button>
        </div>
      </PanelCard>
    )
  }

  if (skills.overview === undefined) {
    return (
      <PanelCard>
        <div className="flex items-center justify-center gap-3 py-16"><Spinner /><span className="text-sm text-muted-foreground">{t('skills.loading')}</span></div>
      </PanelCard>
    )
  }

  return <SkillsPanelBody skills={skills} />
}

/**
 * The loaded body: the dashboard face + its panel-local drill-throughs.
 * The 各个agent rows are published to the host tree (tree-extras bridge);
 * a host row click drills back through {@link useExtrasDrill} and a host
 * rail click / panel switch clears the drill through {@link useExtrasNavClear}
 * (the same semantics the in-host `railNavSignal` bump had).
 */
function SkillsPanelBody({ skills }: { skills: ReturnType<typeof useSkills> }) {
  const { t } = useI18n()
  const [drill, setDrill] = useState<SkillNav | null>(null)
  const [noticeSlot, setNoticeSlot] = useState<NoticeSlot>(idleNotice)

  const notify = useCallback((kind: 'ok' | 'error', text: string): void => {
    setNoticeSlot(previous => showNotice(previous, kind, text, Date.now()))
  }, [])

  // The single notice line expires on its own (the domain's 4s TTL).
  useEffect(() => {
    if (noticeSlot.dismissAt === null) return
    const remaining = noticeSlot.dismissAt - Date.now()
    if (remaining <= 0) {
      setNoticeSlot(current => expireNotice(current, Date.now()))
      return
    }
    const timer = setTimeout(() => { setNoticeSlot(current => expireNotice(current, Date.now())) }, remaining)
    return () => { clearTimeout(timer) }
  }, [noticeSlot])

  // Panel-local navigation: add / workspace / project are drill-throughs
  // (the reference's standalone install page was dropped); dashboard is the
  // base face. The base is always the dashboard — the SPA owns only its two
  // faces, so there is no host panel pref to read.
  const goNav = useCallback((next: SkillNav): void => {
    if (next.view === 'workspace' || next.view === 'project' || next.view === 'add') {
      setDrill(next)
      return
    }
    setDrill(null)
  }, [])

  // A host rail click / panel switch clears the panel-local drill — the SPA
  // half of the cross-iframe bridge (the in-host `railNavSignal` bump's job).
  const clearDrill = useCallback((): void => { setDrill(null) }, [])
  useExtrasNavClear(clearDrill)
  // A tree row the host posted back drills this face into that agent's
  // workspace ('all' = the card grid of every agent).
  const onDrill = useCallback((rowId: string): void => {
    setDrill(rowId === 'all' ? { view: 'workspace', agentId: null } : { view: 'workspace', agentId: rowId })
  }, [])
  useExtrasDrill('skills', onDrill)

  const nav: SkillNav = drill !== null ? drill : { view: 'dashboard' }

  // The 各个agent list re-nests as a tree-extras GROUP inside the host's
  // single console tree, under this panel's own family folder. Rows: the
  // 「支持的Agent概览」 all-agents row (back to the card grid) + one
  // brand-icon row per agent (its installed-skill count as a badge,
  // undetected ones dimmed). The publish is plain data across the boundary —
  // the brand glyph is a same-origin `iconUrl` (the SPA's own assets under
  // its `/ui/skills/` prefix), never a React node; the host renders it as a
  // 13px `<img>` and posts row clicks back as `drill`.
  //
  // Deps are `drill` (stable state), NOT the derived `nav` object (a fresh
  // identity every render would re-run this effect per render). And there is
  // NO cleanup clear: a transient unpublish between two identical publishes
  // crosses the postMessage boundary ASYNC, so the host tree renders an
  // intermediate frame in which its cached ex-ids no longer resolve and the
  // headless tree crashes (the whole panel tree → "Try again"). True
  // unmount is covered host-side by `unregisterExtrasIframe` (FollowStyleIframe
  // unmount effect clears the family); StrictMode's simulated unmount must
  // never clear either.
  const drillView = drill?.view
  const drillAgentId = drill?.agentId
  useEffect(() => {
    const overview = skills.overview
    if (overview === undefined || overview.agents.length === 0) {
      setTreeExtras('skills', [])
      return
    }
    const inWorkspace = drillView === 'workspace'
    const counts = agentSkillCounts(overview.agents, overview.skills, overview.distributionBySkill)
    const groups: TreeExtrasGroup[] = [{
      key: 'agents',
      title: t('skills.nav.globalWorkspace'),
      icon: 'globe',
      rows: [
        {
          id: 'all',
          label: t('skills.nav.allAgents'),
          active: inWorkspace && (drillAgentId === undefined || drillAgentId === null),
        },
        ...overview.agents.map(agent => ({
          id: agent.id,
          label: agent.label,
          iconUrl: agentIconUrl(agent.id) ?? undefined,
          badge: counts.get(agent.id) ?? null,
          active: inWorkspace && drillAgentId === agent.id,
          className: agent.detected ? undefined : 'opacity-60',
        })),
      ],
    }]
    setTreeExtras('skills', groups)
  }, [drillView, drillAgentId, skills.overview, t])

  return (
    <SkillViewProvider env={{ skills, nav, goNav, notify }}>
      {/* BO round (m07690 item 5): the old outer frame card
          (min-h-130 + border + bg-card/40) wrapped every view's own
          PanelCards — a card-in-card, color-on-color stack the user
          called 「叠叠乐」. The faces now sit directly on the page
          background: one page, one ground; a PanelCard inside a face
          is the only card. */}
      {/* h-full flex column: the skill faces (esp. the library's virtual
          list) pin to the shell bottom. The SPA shell (App.tsx) owns the
          page gutter (h-full p-6 self-scrolling container), so this face's
          h-full resolves against the shell's content box — the list stops
          24px short of the window edge. Content-sized views simply don't
          stretch. */}
      <div className="flex h-full min-h-0 flex-col">
        {/* The shared notice line (every write's result, single slot, 4s TTL) */}
        {noticeSlot.notice !== null && (
          <div className={cn(
            'mb-4 rounded-md border px-3 py-2 text-xs',
            noticeSlot.notice.kind === 'ok'
              ? 'border-border bg-secondary/40 text-text'
              : 'border-destructive/40 bg-destructive/10 text-destructive',
          )}>
            {noticeSlot.notice.text}
          </div>
        )}
        {/* The ANCHOR sites: the host's anchor-scroll effect (and the
            verify-plugin-rails gate) greps these STATIC containers. */}
        {nav.view === 'dashboard'
          ? <div className="flex min-h-0 flex-1 flex-col"><LibraryView /></div>
          : nav.view === 'add'
            ? <AddView />
            : nav.view === 'workspace'
              ? <AgentWorkspaceView />
              : <EmptyStateView view={nav.view} projectRoot={nav.projectRoot} />}
      </div>
    </SkillViewProvider>
  )
}
