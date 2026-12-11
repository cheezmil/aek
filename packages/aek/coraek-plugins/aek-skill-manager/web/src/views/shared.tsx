/**
 * The skill-manager view tier's shared pieces: the view context (the root
 * panel's data + cross-tab navigation + the shared floating toast stack), the sheet
 * frame every overlay renders into, and the row-shape helpers the library
 * view and its sheets share.
 *
 * P16: our own shadcn/radix + console primitives — never the reference's
 * component source.
 */
import { createContext, useCallback, useContext } from 'react'
import type { ReactNode } from 'react'
import type { AgentInfo, DistributionBySkill, SkillsState, SkillRow } from '../useSkills.ts'
import { Icon, type IconName } from '../Icons.tsx'
import { useI18n } from '../i18n.tsx'
import type { PanelId } from '../nav-model.ts'
import { cn } from '@/lib/utils'
import type { DistributionTarget } from '../domain/distribution.ts'
import type { RowStatus } from '../domain/rowStatus.ts'
import type { PickerAgent } from '../domain/picker.ts'

/** The panel's view set. m03804: the family home face (dashboard) now
 *  renders the local skill library directly — the 本地技能中心 entry was
 *  folded into the home row and the 备份 face dropped. add is a panel-local
 *  drill; workspace is the 各个agent per-agent skill set; project is the
 *  engine-supported empty state. BI round: the reference's Preset face is
 *  dropped (the engine keeps it CLI-side, ADR-0019). */
export type SkillViewId = 'dashboard' | 'add' | 'project' | 'workspace'

/** The view ids in the reference's sidebar order. */
export const SKILL_VIEW_IDS: readonly SkillViewId[] = ['dashboard', 'add', 'project', 'workspace']

/** The sidebar glyph per view (the app's own icon set, P16). */
export const SKILL_VIEW_ICONS: Record<SkillViewId, IconName> = {
  dashboard: 'layout',
  add: 'save',
  project: 'puzzle',
  workspace: 'globe',
}

/** The single TOP-LEVEL view the console rail's skills-family home row owns
 *  (Plan C: the rail row's panel id drives the panel's base view). m03804:
 *  the 本地技能中心 and 备份 entries were deleted, so the home row renders the
 *  library face directly — the add face and the per-agent drill-throughs stay
 *  panel-local. */
export type TopLevelSkillView = 'dashboard'

/** The host panel id that renders the top-level skill view. */
export const SKILL_VIEW_PANELS: Record<TopLevelSkillView, PanelId> = {
  dashboard: 'skills',
}

/**
 * The top-level view a host panel renders (the rail owns it; every other
 * panel id — the family's settings page, a deep link, ... — falls back to
 * the family home so the keep-alive tree never shows a dead view).
 */
export function skillViewOfPanel(panel: PanelId): SkillViewId {
  const match = (Object.keys(SKILL_VIEW_PANELS) as TopLevelSkillView[])
    .find(view => SKILL_VIEW_PANELS[view] === panel)
  return match ?? 'dashboard'
}

/** A sidebar navigation target (the view + the drill-down payload). */
export interface SkillNav {
  view: SkillViewId
  /** `workspace` view: the agent to drill into; null/absent = all agents. */
  agentId?: string | null
  /** `project` view: the project root the empty state displays. */
  projectRoot?: string | null
}

export interface SkillViewEnv {
  /** The root-owned skill-hub state (one `useSkills` for every view). */
  skills: SkillsState
  /** The panel-local navigation target (the reference's sidebar owns it). */
  nav: SkillNav
  /** Cross-view navigation (panel-local state, NOT the console rail). */
  goNav: (next: SkillNav) => void
  /** The shared floating toast stack (bottom-right island; ok → success, err → error). */
  notify: (kind: 'ok' | 'error', text: string) => void
}

const SkillViewContext = createContext<SkillViewEnv | null>(null)

export function SkillViewProvider({ env, children }: { env: SkillViewEnv; children: ReactNode }) {
  return <SkillViewContext.Provider value={env}>{children}</SkillViewContext.Provider>
}

/** @throws when a view renders outside the panel root. */
export function useSkillView(): SkillViewEnv {
  const env = useContext(SkillViewContext)
  if (env === null) throw new Error('skill-manager view rendered outside the panel root')
  return env
}

/** Run a write-domain action and announce its result into the shared floating
 *  toast stack (ok → the label as a success toast; failure → the label as an
 *  error toast — the toast's status icon carries the ok/err state, so no text
 *  suffix is needed). */
export function useRunWrite(): (label: string, action: () => Promise<boolean>) => Promise<void> {
  const { notify } = useSkillView()
  return useCallback(async (label: string, action: () => Promise<boolean>): Promise<void> => {
    const ok = await action()
    notify(ok ? 'ok' : 'error', label)
  }, [notify])
}

/** One row's derived state (the registry `SkillRow` spread + the four fields
 *  the row-status / filter / update domains reason about). */
export interface RowState {
  name: string
  title: string
  category: string
  tags: string[]
  categories: string[]
  consumers: string[]
  description: string
  source: SkillRow['source']
  hasUpdate: boolean
  warning: string | null
  distributedAgents: string[]
  distribution: DistributionTarget[]
}

/** Read one skill's wiring out of the per-skill map (absent = unlinked). */
export function wiringOf(map: DistributionBySkill, name: string): DistributionBySkill[string] | undefined {
  return map[name]
}

/** A uniform agent row for the picker (the catalog has no families yet). */
export function toPickerAgents(agents: AgentInfo[]): PickerAgent[] {
  return agents.map(agent => ({
    id: agent.id,
    label: agent.label,
    detected: agent.detected,
    familyKey: null,
    invalidReason: null,
  }))
}

/** The status-dot palette: theme chart tokens (danger / neutral / accent / success / muted). */
export function statusDotClass(status: RowStatus): string {
  switch (status.kind) {
    case 'warning': return 'bg-chart-4'
    case 'detectionFailed': return 'bg-chart-3'
    case 'updatable': return 'bg-chart-1'
    case 'distributed': return 'bg-chart-2'
    case 'unlinked': return 'bg-chart-5'
  }
}

/** The top overlay frame: a right-side sheet over a dimmed backdrop. */
export function SheetFrame({ title, onClose, children, wide }: {
  title: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
}) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className={cn('flex h-full flex-col border-l border-border bg-background shadow-lg', wide ? 'w-full max-w-2xl' : 'w-full max-w-lg')}>
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <div className="text-sm font-bold text-text">{title}</div>
          <button type="button" onClick={onClose} className="rounded-md p-1 text-muted-foreground hover:bg-secondary" aria-label="close">
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="flex-1 overflow-auto px-5 py-4">{children}</div>
      </div>
    </div>
  )
}

/**
 * The BM-round house view header: an optional back button (drill-through
 * pages), an optional icon tile, the title + one muted subtitle line, and
 * right-aligned actions. Every skill-manager view starts with this — the
 * panel-local pages carry no other heading furniture.
 */
export function ViewHeader({ icon, iconNode, title, subtitle, onBack, children }: {
  icon?: IconName
  /** A custom tile node (e.g. an agent brand icon) in place of `icon`. */
  iconNode?: ReactNode
  title: string
  subtitle?: ReactNode
  /** Present = a drill-through page: the back button is the exit. */
  onBack?: () => void
  /** Right-aligned actions. */
  children?: ReactNode
}) {
  const { t } = useI18n()
  return (
    <div className="flex items-center gap-3">
      {onBack !== undefined && (
        <button
          type="button"
          onClick={onBack}
          aria-label={t('skills.back')}
          className="flex h-7 w-7 flex-none items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:bg-secondary hover:text-text"
        >
          <Icon name="arrowLeft" size={14} />
        </button>
      )}
      {iconNode !== undefined
        ? <span className="flex h-8 w-8 flex-none items-center justify-center rounded-md border border-border bg-secondary/60">{iconNode}</span>
        : icon !== undefined && (
          <span className="flex h-8 w-8 flex-none items-center justify-center rounded-md bg-accent-soft text-accent-ink">
            <Icon name={icon} size={15} />
          </span>
        )}
      <div className="min-w-0 flex-1">
        {/* m03871: the house title was 16px — visually outclassed by the KPI
           numbers (26px), so the page had no protagonist. 20px semibold puts
           the hierarchy back in the right order. */}
        <h2 className="truncate text-xl font-semibold tracking-tight text-text">{title}</h2>
        {subtitle !== undefined && (
          <div className="mt-1 truncate text-xs text-muted-foreground">{subtitle}</div>
        )}
      </div>
      {children !== undefined && <div className="flex flex-none items-center gap-2">{children}</div>}
    </div>
  )
}
