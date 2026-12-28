/**
 * The library face (本地技能中心) — re-voiced in shadcn/ui (the user's ruling,
 * 2026-11-24: "那些 shadcn ui 用起来"): the hub-state card, the search +
 * pill-filter toolbar, and every row / tile control now render through the
 * app's own shadcn component set (Card, Input, Badge, Button, Checkbox,
 * Separator) instead of hand-rolled boxes. The data flow
 * (useSkills, the domain modules, the overlay sheets) is untouched — only the
 * rendering layer changed. Per-row / per-tile actions are an inline icon
 * cluster (RowActions, 2026-12-07 user ruling: options are icons, not a text
 * menu), each a real affordance with a tooltip naming its function.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from '../i18n.tsx'
import { Icon, type IconName } from '../Icons.tsx'
import { formatDisplayPath, parsePathStyle } from '../paths.ts'
import { PREF_KEYS, usePref } from '../preferences.tsx'
import { useConsoleFacts } from '../useConsoleFacts.ts'
import { Table, type TableColumn } from '@/components/beui/table'
import { NumberTicker } from '@/components/beui/number-ticker'
import { AnimatedBadge } from '@/components/beui/animated-badge'
import { ScrollReveal } from '@/components/beui/scroll-reveal'
import { RefreshButton } from '@/components/beui/refresh-button'
import { Switch as BeuiSwitch } from '@/components/beui/switch'
import { Button as BeuiButton } from '@/components/beui/button/base'
import { type DoctorWarning, type DoctorWarningCode, type SkillsOverview } from '../useSkills.ts'
import { filterSkills } from '../domain/filterSkills.ts'
import { buildCategoryPills, filterByLink, filterByPills, linkCounts, rowLinked, type LinkFilterKey } from '../domain/categoryPills.ts'
import { distCountsText, projectRootsOf } from '../domain/distribution.ts'
import { showUpdateStrip, updatableNames } from '../domain/updateStrip.ts'
import { showCostLine, costCaliber, formatApproxTokens, skillResidentTokens } from '../domain/costLedger.ts'
import {
  exitSelection,
  idleSelection,
  isSelected,
  selectionCount,
  type SelectionState,
} from '../domain/selection.ts'
import {
  type RowState,
  toPickerAgents,
  useRunWrite,
  useSkillView,
  ViewHeader,
  wiringOf,
} from './shared.tsx'
import { AgentPickerSheet, CategorizeSheet, CategoryManagerSheet, DetailSheet, GroupManagerSheet, SkillGroupManagerSheet, UndistributeSheet } from './sheets.tsx'
import { useAgentGroups } from './useAgentGroups.ts'
import { useSkillGroups } from './useSkillGroups.ts'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/beui/card'
import { Alert, AlertContent, AlertDescription, AlertIcon, AlertTitle } from '@/components/beui/alert'
import { MorphingModal } from '@/components/beui/morphing-modal'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/** The beUI Table's row height (m04304②: the vendored @tanstack virtualizer
    replaces the hand-rolled VirtualList that white-screened on fast scroll;
    2026-12-11 m10597: 52 — the library's own data-table template row height,
    single-line cells, no two-line card rows). */
const ROW_HEIGHT = 52

/** The derived rows (the registry skill + the four status domains). */
function buildRows(overview: SkillsOverview, updatePlan: ReadonlyArray<{ skills: Array<{ skill: string }> }> | undefined): RowState[] {
  const updatable = new Set((updatePlan ?? []).flatMap(group => group.skills.map(item => item.skill)))
  const erroredBySkill = new Map<string, string>()
  for (const entry of overview.distribution.errored) {
    if (entry.error !== null) erroredBySkill.set(entry.skill, `${entry.skill} @ ${entry.runtimePath}: ${entry.error}`)
  }
  return overview.skills.map((skill) => {
    const wiring = wiringOf(overview.distributionBySkill, skill.name)
    return {
      name: skill.name,
      title: skill.title,
      category: skill.category,
      tags: skill.tags,
      categories: skill.categories,
      consumers: skill.consumers,
      description: skill.description,
      source: skill.source,
      hasUpdate: updatable.has(skill.name),
      warning: erroredBySkill.get(skill.name) ?? null,
      distributedAgents: wiring?.agents ?? [],
      distribution: wiring?.targets ?? [],
    }
  })
}

/** The row / tile overflow menu's actions. */
type CardAction = 'detail' | 'update' | 'distribute' | 'undistribute' | 'categorize' | 'toggle'

/** The inline action cluster (2026-12-07 user ruling: the row's options are
 *  icons, not a text menu — "将这些选项变成图标…指针放在图标上需要提示这个
 *  图标是什么功能"). Each icon is a real, tested affordance (its onClick fires
 *  the same CardAction pipeline the old dropdown did), with a tooltip naming
 *  the function. 2026-12-08 ruling (m05302 ②): the enable/disable control is
 *  a shadcn Switch (not an icon button) — it flips the skill's wiring
 *  immediately, no confirmation sheet. */
function RowActions({ row, onAction }: {
  row: RowState
  onAction: (action: CardAction) => void
}) {
  const { t } = useI18n()
  const linked = rowLinked(row)
  const items: Array<{ icon: IconName; action: CardAction; label: string; tip: string }> = [
    { icon: 'list', action: 'detail', label: t('skills.menu.detail'), tip: t('skills.tooltip.detail') },
    ...(row.hasUpdate ? [{ icon: 'download' as const, action: 'update' as const, label: t('skills.menu.update'), tip: t('skills.tooltip.update') }] : []),
    { icon: 'link2', action: 'distribute', label: t('skills.menu.distribute'), tip: t('skills.tooltip.distribute') },
    { icon: 'tags', action: 'categorize', label: t('skills.menu.categorize'), tip: t('skills.tooltip.categorize') },
  ]
  return (
    <div className="flex shrink-0 items-center gap-1.5" role="group" aria-label={t('skills.menu.more')}>
      {items.map(({ icon, action, label, tip }) => (
        <Tooltip key={action} delayDuration={300}>
          <TooltipTrigger asChild>
            <BeuiButton
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              aria-label={label}
              onClick={() => { onAction(action) }}
            >
              <Icon name={icon} size={16} />
            </BeuiButton>
          </TooltipTrigger>
          <TooltipContent>{tip}</TooltipContent>
        </Tooltip>
      ))}
      {/* m05302 ② re-voiced on the beUI Switch: the library's spring thumb
          (heavy mass, press squish, disabled shake) replaces the hand-rolled
          shadcn switch. No tooltip: the control's own aria-label names it. */}
      <BeuiSwitch
        checked={linked}
        ariaLabel={t('skills.tooltip.toggle')}
        onCheckedChange={() => { onAction('toggle') }}
      />
    </div>
  )
}

/** One filter pill — the beUI Button (press-spring + the library's rounded
 *  shape) wearing the house pill metrics. */
function FilterPill({ label, count, active, onToggle }: {
  label: string
  count: number
  active: boolean
  onToggle: () => void
}) {
  return (
    <BeuiButton
      size="sm"
      variant={active ? 'secondary' : 'outline'}
      aria-pressed={active}
      onClick={onToggle}
      className={cn('h-6 px-2.5 gap-1.5 text-2xxs font-normal', !active && 'text-muted-foreground')}
    >
      {label}
      <span className={cn('tabular-nums', !active && 'text-muted-foreground')}>{count}</span>
    </BeuiButton>
  )
}

/** One cell of the quiet stat band (m04015 whole-page pass: no box, no icon
 *  block — a hairline-grid cell, small label over the value. `hot` tints the
 *  value with the brand accent so the actionable stat (可更新 > 0) is the
 *  only number that shouts). */
function StatCell({ label, value, hot = false }: {
  label: string
  value: number
  hot?: boolean
}) {
  return (
    <div className="flex flex-col gap-1.5 bg-background px-4 py-3">
      <span className="text-2xs font-medium tracking-wide text-muted-foreground">{label}</span>
      <NumberTicker value={value} className={cn('text-2xl font-semibold tabular-nums', hot ? 'text-primary' : 'text-text')} />
    </div>
  )
}

/** The hub-status cell: the beUI `AnimatedBadge` (icon + label roll when the
 *  hub state changes) in the value slot. Degraded → the yellow warning badge
 *  is a button that opens the warnings modal (m05772: the in-page danger-red
 *  collapsible strip is gone; findings open a modal instead). */
function StatusCell({ label, warnings, onOpen }: {
  label: string
  warnings: number
  onOpen: () => void
}) {
  const { t, tf } = useI18n()
  const healthy = warnings === 0
  return (
    <div className="flex flex-col gap-1.5 bg-background px-4 py-3">
      <span className="text-2xs font-medium tracking-wide text-muted-foreground">{label}</span>
      <div className="flex items-center">
        {healthy ? (
          <AnimatedBadge status="success" size="sm">{t('skills.stat.value.healthy')}</AnimatedBadge>
        ) : (
          <button
            type="button"
            onClick={onOpen}
            title={t('skills.status.doctorDetails')}
            className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <AnimatedBadge status="warning" size="sm">{tf('skills.stat.value.warnings', { n: warnings })}</AnimatedBadge>
          </button>
        )}
      </div>
    </div>
  )
}

/** Doctor codes that mark a structurally broken hub (danger) vs a
 *  hygiene advisory (warning). Drives the row icon / text color. */
const DOCTOR_DANGER_CODES: ReadonlySet<DoctorWarningCode> = new Set([
  'registry-missing',
  'skills-dir-missing',
  'missing-distributed',
  'security-high',
])

/**
 * One localized doctor warning row: severity icon + i18n text resolved by
 * stable `code` (never the raw English `message`) + a monospace fix-command
 * chip when the check knows a remediation.
 */
/**
 * One doctor finding row. Tolerates BOTH wire shapes so a host older than the
 * structured-warning contract (which still serves a plain string finding)
 * renders its text instead of an empty row:
 *   - structured `{ code, params, remediation, message }` → localized by
 *     stable `code`, with a monospace remediation chip when the check knows one;
 *   - legacy `string` → shown verbatim as the label (no code, no chip).
 */
function DoctorWarningRow({ warning }: { warning: DoctorWarning | string }) {
  const { t, tf } = useI18n()
  // Legacy host: the finding is a raw (English) string, not a structured object.
  if (typeof warning === 'string') {
    return (
      <li className="flex items-start gap-1.5">
        {/* m05772: doctor findings are warnings, not errors — amber, not grey. */}
        <Icon name="alert" size={12} className="mt-0.5 flex-none text-warning" />
        <span className="min-w-0 flex-1 break-words text-text-muted">{warning}</span>
      </li>
    )
  }
  const danger = DOCTOR_DANGER_CODES.has(warning.code)
  const key = `skills.doctor.${warning.code}`
  const text = tf(key, warning.params)
  // Unknown code → tf returns the key itself; fall back to the machine `message`
  // (never an empty label). Known code → the localized interpolation wins.
  const label = text === key ? (warning.message ?? text) : text
  return (
    <li className="flex items-start gap-1.5">
      <Icon
        name="alert"
        size={12}
        className={`mt-0.5 flex-none ${danger ? 'text-danger' : 'text-warning'}`}
      />
      <span className={`min-w-0 flex-1 break-words ${danger ? 'text-text' : 'text-text-muted'}`}>{label}</span>
      {warning.remediation ? (
        <Tooltip delayDuration={200}>
          <TooltipTrigger asChild>
            <code
              className="flex-none cursor-help rounded bg-secondary px-1.5 py-0.5 font-mono text-2xs text-text-muted"
              title={warning.remediation}
            >
              {warning.remediation}
            </code>
          </TooltipTrigger>
          <TooltipContent>{t('skills.doctor.fix')}</TooltipContent>
        </Tooltip>
      ) : null}
    </li>
  )
}

export function LibraryView() {
  const { t, tf } = useI18n()
  const { skills, goNav, notify } = useSkillView()
  const runWrite = useRunWrite()
  const overview = skills.overview as SkillsOverview
  const [pathCopied, setPathCopied] = useState(false)
  /** BO round (m00001 ③): the 本地技能中心 path obeys the global path display
      style; home + platform come from the host facts, never the client. */
  const [pathStyle] = usePref(PREF_KEYS.pathStyle, 'abbreviated', parsePathStyle)
  const { facts } = useConsoleFacts()

  const [query, setQuery] = useState('')
  const [activeCats, setActiveCats] = useState<ReadonlySet<string>>(new Set())
  /** m05302 ①: the link-state pseudo-category (未启用/已启用) — one of two, exclusive. */
  const [linkFilter, setLinkFilter] = useState<LinkFilterKey>('all')
  const [selection, setSelection] = useState<SelectionState>(idleSelection)
  // Overlays: at most one open; each keeps its session payload separately.
  const [detailSkill, setDetailSkill] = useState<string | null>(null)
  const [picker, setPicker] = useState<{ skills: string[] } | null>(null)
  const [undistribute, setUndistribute] = useState<{ skills: string[] } | null>(null)
  const [categorizing, setCategorizing] = useState<string[] | null>(null)
  /** ⑤ (m00001): the group MANAGEMENT sheet — the home face owns group CRUD +
   *  member choice; the distribute drawer only picks a group. */
  const [groupMgr, setGroupMgr] = useState(false)
  /** ⑥ (m00001): the category MANAGEMENT sheet — the home face owns the hub
   *  category vocabulary CRUD (list / rename / delete, host-authoritative). */
  const [catMgr, setCatMgr] = useState(false)
  /** ⑤-b (m02060⑤): the SKILL-group management sheet (增删改查 + 分发) — a
   *  separate axis from the agent groups; a skill group is a named set of
   *  hub skills (enabled or 未启用). */
  const [sgMgr, setSgMgr] = useState(false)
  /** m05772: the status band's yellow badge opens the warnings MODAL —
   *  the in-page collapsible strip (DoctorStrip) is deleted. */
  const [doctorOpen, setDoctorOpen] = useState(false)
  /** m05772: 全部更新 needs an explicit confirmation step before the write. */
  const [updateAllOpen, setUpdateAllOpen] = useState(false)

  const rows = useMemo(() => buildRows(overview, skills.updatePlan), [overview, skills.updatePlan])
  const agents = useMemo(() => toPickerAgents(overview.agents), [overview.agents])
  /** The persisted agent grouping (m01268): the 默认分组 + the named groups.
   *  Host-persisted, pruned against the live agent catalog. */
  const agentGroups = useAgentGroups(overview.agents.map(agent => agent.id))
  const defaultAgentIds = agentGroups.state.defaultAgents
  /** ⑤-b (m02060⑤): the persisted SKILL grouping — pruned against the live
   *  skill catalog so a deleted skill leaves every group. */
  const skillGroups = useSkillGroups(rows.map(row => row.name))
  const catPills = useMemo(() => buildCategoryPills(skills.categories), [skills.categories])
  const linkTally = useMemo(() => linkCounts(rows), [rows])

  const searched = useMemo(() => filterSkills(rows, query), [rows, query])
  const filtered = useMemo(() => {
    const byCat = filterByPills(searched, activeCats)
    return linkFilter === 'all' ? byCat : filterByLink(byCat, linkFilter)
  }, [searched, activeCats, linkFilter])

  const updatableCount = updatableNames(rows).length
  const selectedRows = useMemo(() => rows.filter(row => isSelected(selection, row.name)), [rows, selection])

  // Esc: the topmost sheet, else the selection mode.
  useEffect(() => {
    const onKeydown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      if (detailSkill !== null || picker !== null || undistribute !== null || categorizing !== null || groupMgr || catMgr || sgMgr) {
        setDetailSkill(null)
        setPicker(null)
        setUndistribute(null)
        setCategorizing(null)
        setGroupMgr(false)
        setCatMgr(false)
        setSgMgr(false)
        return
      }
      setSelection(exitSelection)
    }
    window.addEventListener('keydown', onKeydown)
    return () => { window.removeEventListener('keydown', onKeydown) }
  }, [detailSkill, picker, undistribute, categorizing, groupMgr, catMgr, sgMgr])

  // Selection-bar writes exit the selection mode on success. A distribute
  // that took over unmanaged same-name paths announces the takeovers in the
  // same toast as the success — the archived foreign state is the write's
  // own recovery point.
  const runSelectionWrite = (label: string, action: () => Promise<boolean>): void => {
    void runWrite(label, async () => {
      const ok = await action()
      if (ok) {
        const takenOver = skills.lastWriteNow()?.takenOver ?? []
        if (takenOver.length > 0) notify('ok', tf('skills.writeTakenOverNote', { n: takenOver.length, path: takenOver[0].runtimePath }))
        setSelection(exitSelection)
      }
      return ok
    })
  }

  /** m05772: 全部更新 — the write runs only after the confirmation modal. */
  const runUpdateAll = (): void => {
    void runWrite(t('skills.updateAll'), () => skills.update({ skills: updatableNames(rows) }))
  }

  /**
   * The 分发 action's routing (m01268 ruling): when the 默认分组 is non-empty
   * the write goes STRAIGHT to the default group (no picker); only when it
   * is empty does the picker open, where the group can also be managed.
   */
  const distributeNames = (names: string[]): void => {
    if (names.length === 0) return
    if (defaultAgentIds.length > 0) {
      runSelectionWrite(tf('skills.distributeDone', { n: names.length }), async () => {
        const result = await skills.distribute({ to: 'user', skills: names, agents: defaultAgentIds })
        return result.ok
      })
      return
    }
    setPicker({ skills: names })
  }

  /** ④ (m00001): the one-click 分发给默认分组 — every LIVE library skill goes to
     the DEFAULT GROUP's agents (defaultAgentIds), not the whole catalog. The
     default group is seeded with the known agent set (see agentGroups). */
  const distributeToDefaultGroup = (): void => {
    // m02060④ (2026-12-28 user ruling): a 未启用 (not-wired) skill is NEVER
    // enabled by this one-click — it re-points only the skills already wired
    // to ≥1 agent/target; disabled skills stay disabled.
    const enabledRows = rows.filter(row => rowLinked(row))
    if (enabledRows.length === 0 || defaultAgentIds.length === 0) return
    void runWrite(tf('skills.distributeDone', { n: enabledRows.length }), async () =>
      (await skills.distribute({ to: 'user', skills: enabledRows.map(row => row.name), agents: defaultAgentIds })).ok,
    )
  }

  /** ⑤-b (m02060⑤): 分发 a SKILL GROUP's members to the default agent group.
   *  Unlike the one-click toolbar action above, this is an EXPLICIT group
   *  operation — a 未启用 member is intentionally enabled here, because the
   *  group exists to collect skills for exactly this write. */
  const distributeSkillGroup = (skillNames: string[]): void => {
    if (skillNames.length === 0 || defaultAgentIds.length === 0) return
    void runWrite(tf('skills.distributeDone', { n: skillNames.length }), async () =>
      (await skills.distribute({ to: 'user', skills: skillNames, agents: defaultAgentIds })).ok,
    )
  }

  const togglePill = (set: ReadonlySet<string>, key: string, apply: (next: ReadonlySet<string>) => void): void => {
    const next = new Set(set)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    apply(next)
  }

  const openAction = (action: CardAction, names: string[]): void => {
    switch (action) {
      case 'detail': setDetailSkill(names[0]); return
      case 'update':
        runSelectionWrite(t('skills.menu.update'), () => skills.update({ skills: names }))
        return
      case 'distribute': distributeNames(names); return
      case 'undistribute': setUndistribute({ skills: names }); return
      case 'toggle': {
        // m05302 ②: the row switch is instant — no confirmation sheet. ON
        // distributes to the auto-detected agents; OFF clears every managed
        // user-scope entry for the skill (agents omitted = all).
        const linked = rows.some(row => names.includes(row.name) && rowLinked(row))
        if (linked) {
          runSelectionWrite(tf('skills.undistributeDone', { n: names.length }), async () => {
            const ok = await skills.undistribute({ to: 'user', skills: names })
            return ok
          })
        } else {
          runSelectionWrite(tf('skills.distributeDone', { n: names.length }), async () => {
            const result = await skills.distribute({ to: 'user', skills: names })
            return result.ok
          })
        }
        return
      }
      case 'categorize': setCategorizing(names); return
    }
  }

  const cost = skills.cost
  const doctor = overview.doctor
  const caliber = cost !== undefined ? costCaliber(cost) : null
  const skillsPath = overview.home.replace(/[/\\]+$/, '') + '/skills/'
  const filtersActive = activeCats.size > 0 || linkFilter !== 'all'

  /** The beUI Table's columns (m10597: the library's own data-table template —
      single-line 52px rows; the name cell is the template's `font-medium`
      cell; the distributed-agent count and the resident tokens follow the
      template's right-aligned `tabular-nums` MRR column pattern; the icon
      cluster stays right-pinned in its own column.

      m05772: the 描述 and 状态 columns are deleted (the status only ever said
      「可更新」 — which the 操作 column's update icon already shows), so the
      set is: narrow (<760) → [skill, agents, actions]; wide (≥760) → + tokens.
      An updatable skill earns the update icon in its 操作 cluster (RowActions,
      the `row.hasUpdate` download icon), not a pill of its own. */
  const widthRef = useRef<HTMLDivElement>(null)
  const [faceW, setFaceW] = useState(0)
  useLayoutEffect(() => {
    const el = widthRef.current
    if (!el) return undefined
    const ro = new ResizeObserver(() => { setFaceW(el.clientWidth) })
    ro.observe(el)
    setFaceW(el.clientWidth)
    return () => { ro.disconnect() }
  }, [])
  const narrow = faceW > 0 && faceW < 760
  const columns: TableColumn<RowState>[] = [
    {
      key: 'skill',
      header: t('skills.table.header.skill'),
      /* Auto width: with filler off it is the sole auto column, so it owns
         all leftover space (the '1fr' form was silently dropped by CSSOM —
         fr is not a legal value for the width property, m06118). */
      cell: row => <SkillRowCell row={row} onOpen={() => { setDetailSkill(row.name) }} />,
    },
    {
      key: 'agents',
      header: t('skills.table.header.agents'),
      align: 'right',
      width: '110px',
      cell: row => <AgentsCell row={row} />,
    },
    ...(!narrow ? [({
      key: 'tokens',
      header: t('skills.table.header.tokens'),
      align: 'right',
      width: '130px',
      cell: row => <TokensCell tokens={skillResidentTokens(cost ?? null, row.name)} />,
    } satisfies TableColumn<RowState>)] : []),
    {
      key: 'actions',
      header: t('skills.table.header.actions'),
      align: 'right',
      width: '200px',
      cell: row => (
        <div className="flex h-full items-center justify-end">
          <RowActions row={row} onAction={(action) => { openAction(action, [row.name]) }} />
        </div>
      ),
    },
  ]

  /** BO round: the path chip's copy button (m07690 item 2). */
  const copyPath = (): void => {
    void navigator.clipboard.writeText(skillsPath).then(() => {
      setPathCopied(true)
      notify('ok', t('skills.copied'))
      window.setTimeout(() => { setPathCopied(false) }, 2000)
    })
  }

  /** m04304②: the beUI Table is a fixed-height scroll box. The flex-1 wrapper
   *  collapses to 0 as soon as the toolbar overflows the keep-alive face, so
   *  a viewport-derived height (0.7 × window, clamped 360–720) is the stable
   *  box height; the page keeps its natural document scroll. */
  const [listHeight, setListHeight] = useState(
    () => Math.min(720, Math.max(360, Math.round(window.innerHeight * 0.7))),
  )
  useLayoutEffect(() => {
    const fit = (): void => {
      setListHeight(Math.min(720, Math.max(360, Math.round(window.innerHeight * 0.7))))
    }
    window.addEventListener('resize', fit)
    return () => { window.removeEventListener('resize', fit) }
  }, [])

  return (
    /* The view fills the keep-alive face (m04304②): the beUI Table owns its
       own scroll box at a viewport-derived height; the page keeps its
       natural document scroll. */
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {/* The house header + the face's actions (add + the shadcn view toggle). */}
      <ViewHeader
        icon="bookOpenText"
        title={t('panel.skillsLibrary')}
        subtitle={(
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate" title={skillsPath}>{formatDisplayPath(skillsPath, facts?.home, facts?.platform, pathStyle)}</span>
            <button
              type="button"
              onClick={copyPath}
              aria-label={t('skills.copyPath')}
              title={t('skills.copyPath')}
              className="flex h-4.5 w-4.5 flex-none items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-text"
            >
              <Icon name={pathCopied ? 'check' : 'copy'} size={11} />
            </button>
          </span>
        )}
      >
        {/* The beUI RefreshButton: the full refresh choreography (wound
            arrows, spin-up, breathing arc, coast-to-upright, the check
            draw) with the label morphing 刷新 → 刷新中 → 已更新. */}
        <RefreshButton
          onRefresh={() => skills.refresh()}
          disabled={skills.busy}
          labels={{
            refresh: t('skills.refreshShort'),
            refreshing: t('skills.refreshing'),
            updated: t('skills.refreshDone'),
          }}
          className="h-8 shrink-0 gap-1.5 text-2xs"
        />
        <BeuiButton variant="primary" size="sm" onClick={() => { goNav({ view: 'add' }) }}>
          <Icon name="plus" size={14} />
          {t('skills.add')}
        </BeuiButton>
      </ViewHeader>

      {/* The page entrance is the beUI ScrollReveal choreography (fade +
          rise + a ≤8px blur, reduced-motion aware): the overview sheet, the
          sticky toolbar and the table list reveal in staggered order.
          shrink-0 so the sheet doesn't collapse inside the face's
          `flex min-h-0 flex-1 flex-col`. */}
      <ScrollReveal delay={0.05} className="shrink-0">
        {/* One flat sheet: the quiet stat band (2×2 on the narrow shell
            ~574px, 4-up when roomy; 1px gaps read as dividers) plus the
            bulk-action row under a single hairline. The beUI Card wrapper
            was dropped (2026-12-24 「卡片包卡片」 round): its rounded-2xl
            frame stacked a second border around the band's own
            rounded-xl border and doubled the padding. */}
        <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
          <div className="grid grid-cols-2 gap-px bg-border/50 sm:grid-cols-4">
            <StatCell label={t('skills.stat.label.skills')} value={rows.length} />
            <StatCell label={t('skills.stat.label.agents')} value={overview.agents.length} />
            <StatCell label={t('skills.stat.label.updatable')} value={updatableCount} hot={updatableCount > 0} />
            <StatusCell
              label={t('skills.stat.label.status')}
              warnings={doctor.warnings.length}
              onOpen={() => { setDoctorOpen(true) }}
            />
          </div>

          {/* Contextual bulk actions + the quiet admin pair, over a hairline. */}
          <div className="flex flex-wrap items-center gap-2 border-t border-border/70 px-4 py-3">
            {/* m05772: ghost like every sibling; the write runs only after
                  the explicit confirmation modal. */}
            {showUpdateStrip(updatableCount) && (
              <BeuiButton
                size="sm"
                variant="ghost"
                className="whitespace-nowrap"
                disabled={skills.busy}
                onClick={() => { setUpdateAllOpen(true) }}
              >
                <Icon name="refresh" size={14} />
                {t('skills.updateAll')}
              </BeuiButton>
            )}
            <Tooltip delayDuration={300}>
              <TooltipTrigger asChild>
                <BeuiButton
                  size="sm"
                  variant="ghost"
                  className="whitespace-nowrap"
                  disabled={skills.busy || rows.length === 0 || overview.agents.length === 0}
                  onClick={distributeToDefaultGroup}
                >
                  <Icon name="star" size={14} />
                  {t('skills.distributeAll')}
                </BeuiButton>
              </TooltipTrigger>
              <TooltipContent>{t('skills.tooltip.distributeAll')}</TooltipContent>
            </Tooltip>
            <BeuiButton
              size="sm"
              variant="ghost"
              className="whitespace-nowrap"
              disabled={skills.busy || rows.length === 0 || overview.agents.length === 0}
              onClick={() => {
                const all = rows.map(row => row.name)
                if (all.length > 0) setPicker({ skills: all })
              }}
            >
              <Icon name="link2" size={14} />
              {t('skills.distributeOther')}
            </BeuiButton>
            <span className="h-4 w-px flex-none bg-border" aria-hidden="true" />
            <BeuiButton size="sm" variant="ghost" onClick={() => { setGroupMgr(true) }}>
              <Icon name="folderTree" size={14} />
              {t('skills.group.manage')}
            </BeuiButton>
            {/* ⑤-b (m02060⑤): the SKILL-group management entry point. */}
            <BeuiButton size="sm" variant="ghost" onClick={() => { setSgMgr(true) }}>
              <Icon name="list" size={14} />
              {t('skills.sg.manage')}
            </BeuiButton>
            <BeuiButton size="sm" variant="ghost" onClick={() => { setCatMgr(true) }}>
              <Icon name="tags" size={14} />
              {t('skills.category.manage')}
            </BeuiButton>
            <div className="ml-auto flex flex-wrap items-center gap-1.5 text-2xs text-text-muted">
              {showCostLine(cost ?? null) && cost !== undefined && caliber !== null && (
                <Tooltip delayDuration={300}>
                  <TooltipTrigger asChild>
                    <span className="cursor-help tabular-nums">{t('skills.cost')} {formatApproxTokens(caliber.max)} {t('skills.costUnit')}</span>
                  </TooltipTrigger>
                  <TooltipContent>
                    {tf('skills.costCaliber', {
                      n: caliber.dirs,
                      avg: formatApproxTokens(caliber.avg),
                      max: formatApproxTokens(caliber.max),
                    })}
                  </TooltipContent>
                </Tooltip>
              )}
              {overview.distribution.status.outdated > 0 && <AnimatedBadge status="warning" size="sm">{tf('skills.outdated', { n: overview.distribution.status.outdated })}</AnimatedBadge>}
              {!overview.bootstrapped && <AnimatedBadge status="danger" size="sm">{t('skills.notBootstrapped')}</AnimatedBadge>}
            </div>
          </div>

          {/* m05772: the in-page hub-health strip is deleted — the findings
                open the warnings modal from the status band's badge. */}
        </div>
      </ScrollReveal>

      {/* m03871 v2: the not-bootstrapped banner is a beUI Alert (destructive
          variant, rounded-2xl motion surface, animated icon + close button). */}
      {!overview.bootstrapped && (
        <Alert variant="destructive">
          <AlertIcon />
          <AlertContent>
            <AlertTitle>{t('skills.notBootstrappedTitle')}</AlertTitle>
            <AlertDescription>{t('skills.notBootstrappedHint')}</AlertDescription>
          </AlertContent>
        </Alert>
      )}

      {/* The search + filter toolbar — pinned to the page top while the table
          scrolls (the SPA's own frosted `aek-sticky-panel-search` rule in
          globals.css — the host's same-named rule does not cross the iframe
          boundary; beUI Card compact, shadcn input + pills). */}
      <Card size="compact" className="aek-sticky-panel-search gap-0">
        <CardContent>
          <div className="relative">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground">
              <Icon name="search" size={14} />
            </span>
            <Input
              value={query}
              onChange={(e) => { setQuery(e.target.value) }}
              onKeyDown={(e) => { if (e.key === 'Escape') setQuery('') }}
              placeholder={t('skills.search')}
              className="h-9 pl-9 pr-12 text-sm"
            />
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2">
              <Badge variant="secondary" className="tabular-nums text-2xxs">{filtered.length}</Badge>
            </span>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span className="text-2xxs font-bold text-muted-foreground">{t('skills.filter.category')}</span>
            {catPills.map(pill => (
              <FilterPill
                key={pill.key}
                label={pill.label}
                count={pill.count}
                active={activeCats.has(pill.key)}
                onToggle={() => { togglePill(activeCats, pill.key, setActiveCats) }}
              />
            ))}
            <FilterPill
              label={t('skills.filter.disabled')}
              count={linkTally.disabled}
              active={linkFilter === 'disabled'}
              onToggle={() => { setLinkFilter(linkFilter === 'disabled' ? 'all' : 'disabled') }}
            />
            <FilterPill
              label={t('skills.filter.enabled')}
              count={linkTally.enabled}
              active={linkFilter === 'enabled'}
              onToggle={() => { setLinkFilter(linkFilter === 'enabled' ? 'all' : 'enabled') }}
            />
            <div className="ml-auto flex items-center gap-1.5">
              {filtersActive && (
                <BeuiButton size="sm" variant="ghost" className="h-6 px-2.5 text-2xxs" onClick={() => { setActiveCats(new Set()); setLinkFilter('all') }}>
                  {t('skills.filter.clear')}
                </BeuiButton>
              )}
              <Tooltip delayDuration={300}>
                <TooltipTrigger asChild>
                  <BeuiButton
                    size="sm"
                    variant={selection.active ? 'secondary' : 'ghost'}
                    className="h-6 px-2.5 text-2xxs"
                    disabled={filtered.length === 0}
                    onClick={() => {
                      setSelection(selection.active ? idleSelection : { active: true, names: filtered.map(row => row.name) })
                    }}
                  >
                    {selection.active ? t('skills.clearSelection') : t('skills.selectAll')}
                  </BeuiButton>
                </TooltipTrigger>
                <TooltipContent>{t('skills.tooltip.selectall')}</TooltipContent>
              </Tooltip>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* The selection bar */}
      {selection.active && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-accent-border/70 bg-accent-soft/50 px-3.5 py-2.5">
          <Badge variant="secondary" className="tabular-nums text-2xxs">{selectionCount(selection)} {t('skills.selected')}</Badge>
          <BeuiButton size="sm" variant="secondary" onClick={() => { openAction('distribute', [...selection.names]) }}><Icon name="link2" size={14} />{t('skills.distribute')}</BeuiButton>
          <BeuiButton size="sm" variant="ghost" onClick={() => { setPicker({ skills: [...selection.names] }) }}>{t('skills.picker.agentSelection')}</BeuiButton>
          <BeuiButton size="sm" variant="secondary" onClick={() => { openAction('undistribute', [...selection.names]) }}>{t('skills.undistribute')}</BeuiButton>
          <BeuiButton size="sm" variant="secondary" onClick={() => { runSelectionWrite(t('skills.updateSelected'), () => skills.update({ skills: updatableNames(selectedRows) })) }}><Icon name="refresh" size={14} />{t('skills.updateSelected')}</BeuiButton>
          <BeuiButton size="sm" variant="secondary" onClick={() => { openAction('categorize', [...selection.names]) }}>{t('skills.batch.categorize')}</BeuiButton>
          <BeuiButton size="sm" variant="ghost" className="ml-auto" onClick={() => { setSelection(exitSelection(selection)) }}>{t('skills.clearSelection')}</BeuiButton>
        </div>
      )}

      {/* m04304②: the library list is now the beUI vendored Table (the
          @tanstack/react-virtual engine — the hand-rolled VirtualList
          white-screened on fast wheel scroll, BQ18). It owns the scroll box;
          its height tracks the flex-1 wrapper measured above. The empty case
          renders as the table's own emptyState row. */}
      <div ref={widthRef} className="min-h-0 [&_table]:w-full">
        <Table
          data={filtered}
          columns={columns}
          getRowId={row => row.name}
          selectable
          selectedRowIds={[...selection.names]}
          onSelectionChange={(ids) => { setSelection(ids.length > 0 ? { active: true, names: ids } : idleSelection) }}
          rowHeight={ROW_HEIGHT}
          /* m10597: the template default header height (= rowHeight) is the
             library's own data-table look — no more giant empty 80px bar. */
          height={listHeight}
          overscan={16}
          /* The table owns the full panel width: the single auto skill column
             stretches to absorb the leftover space instead of sharing it with
             the trailing filler column (that split is the "dead zone" bug,
             m06118). */
          filler={false}
          className="rounded-2xl"
          emptyState={t('skills.empty')}
          labels={{
            empty: t('skills.table.label.empty'),
            selectAll: t('skills.table.label.selectAll'),
            selectRow: t('skills.table.label.selectRow'),
          }}
        />
      </div>

      {/* Overlays */}
      {detailSkill !== null && (
        <DetailSheet
          skill={detailSkill}
          onClose={() => { setDetailSkill(null) }}
          onUndistribute={(skillName) => {
            setUndistribute({ skills: [skillName] })
            setDetailSkill(null)
          }}
        />
      )}
      {picker !== null && (
        <AgentPickerSheet
          agents={agents}
          scope="user"
          knownProjects={overview.projects}
          busy={skills.busy}
          groups={agentGroups}
          onConfirm={(agentsSel, projectRoot, scope) => {
            runSelectionWrite(tf('skills.distributeDone', { n: picker.skills.length }), async () => {
              const result = await skills.distribute({ to: scope, skills: picker.skills, agents: agentsSel, projectRoot })
              if (result.ok) setPicker(null)
              return result.ok
            })
            return agentsSel
          }}
          onClose={() => { setPicker(null) }}
        />
      )}
      {undistribute !== null && (
        <UndistributeSheet
          overview={overview}
          skills={undistribute.skills}
          busy={skills.busy}
          onConfirm={(scope, agentsSel, projectRoot) => {
            runSelectionWrite(tf('skills.undistributeDone', { n: undistribute.skills.length }), async () => {
              const ok = await skills.undistribute({ to: scope, skills: undistribute.skills, agents: agentsSel, projectRoot })
              if (ok) setUndistribute(null)
              return ok
            })
          }}
          onClose={() => { setUndistribute(null) }}
        />
      )}
      {categorizing !== null && (
        <CategorizeSheet
          skillsNames={categorizing}
          onDone={() => {
            setCategorizing(null)
            setSelection(exitSelection)
          }}
          onClose={() => { setCategorizing(null) }}
        />
      )}
      {/* ⑤ (m00001): group management — CRUD + member choice on the home face. */}
      {groupMgr && (
        <GroupManagerSheet
          agents={agents}
          groups={agentGroups}
          onClose={() => { setGroupMgr(false) }}
        />
      )}
      {/* ⑥ (m00001): category management — list / rename / delete on the home face. */}
      {catMgr && (
        <CategoryManagerSheet
          onClose={() => { setCatMgr(false) }}
        />
      )}
      {/* ⑤-b (m02060⑤): skill-group management — CRUD + one-click 分发 that
          wires the group's skills (enabled or 未启用) to the default agent
          group. */}
      {sgMgr && (
        <SkillGroupManagerSheet
          skills={rows.map(row => ({ name: row.name, title: row.title, linked: rowLinked(row) }))}
          groups={skillGroups}
          onDistribute={distributeSkillGroup}
          onClose={() => { setSgMgr(false) }}
        />
      )}
      {/* m05772: the hub warnings open a MODAL (the in-page DoctorStrip is
          deleted) — the yellow badge in the status band is its trigger. */}
      <MorphingModal
        viewId={doctorOpen ? 'doctor' : null}
        onClose={() => { setDoctorOpen(false) }}
        placement="center"
        ariaLabel={t('skills.status.doctorModalTitle')}
        className="max-w-lg"
      >
        <div className="flex flex-col gap-2">
          <h2 className="text-sm font-bold text-text">{t('skills.status.doctorModalTitle')}</h2>
          <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto pr-1">
            {doctor.warnings.map((w, i) => <DoctorWarningRow key={i} warning={w} />)}
          </ul>
        </div>
      </MorphingModal>
      {/* m05772: 全部更新 needs an explicit confirmation before the write. */}
      <MorphingModal
        viewId={updateAllOpen ? 'update-all' : null}
        onClose={() => { setUpdateAllOpen(false) }}
        placement="center"
        ariaLabel={t('skills.updateAll.confirmTitle')}
      >
        <div className="flex flex-col gap-3">
          <h2 className="text-sm font-bold text-text">{t('skills.updateAll.confirmTitle')}</h2>
          <p className="text-xs leading-5 text-muted-foreground">
            {tf('skills.updateAll.confirmBody', { n: updatableCount })}
          </p>
          <div className="flex items-center justify-end gap-2">
            <BeuiButton size="sm" variant="ghost" onClick={() => { setUpdateAllOpen(false) }}>
              {t('skills.cancel')}
            </BeuiButton>
            <BeuiButton
              size="sm"
              variant="primary"
              disabled={skills.busy}
              onClick={() => {
                setUpdateAllOpen(false)
                runUpdateAll()
              }}
            >
              <Icon name="refresh" size={14} />
              {t('skills.updateAll.confirm')}
            </BeuiButton>
          </div>
        </div>
      </MorphingModal>
    </div>
  )
}

/** The beUI Table's skill column cell (m10597, the library's own data-table
 *  template: a single-line `font-medium` truncated name — no two-line card,
 *  no stacked badges, no status dot). Clicking it opens the detail sheet
 *  (the description + the resident footprint live in the sheet, not the row). */
function SkillRowCell({ row, onOpen }: { row: RowState; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="block w-full min-w-0 truncate text-left text-sm font-medium text-text hover:underline"
    >
      {row.title || row.name}
    </button>
  )
}

/** The distributed-agent count column (the template's right-aligned
 *  `tabular-nums` MRR pattern: plain small text, no badge box). */
function AgentsCell({ row }: { row: RowState }) {
  const { t, tf } = useI18n()
  const agentCount = row.distributedAgents.length
  const projectCount = projectRootsOf(row.distribution).length
  if (agentCount === 0 && projectCount === 0) return null
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <span className="tabular-nums text-xs text-muted-foreground">
          {distCountsText((key, n) => tf(key, { n }), agentCount, projectCount)}
        </span>
      </TooltipTrigger>
      <TooltipContent>{t('skills.tooltip.distBadge')}</TooltipContent>
    </Tooltip>
  )
}

/** The resident-tokens column (the template's right-aligned `tabular-nums`
 *  pattern; empty when the skill is not in the cost ledger). */
function TokensCell({ tokens }: { tokens: number | null }) {
  const { t } = useI18n()
  if (tokens === null) return null
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <span className="tabular-nums text-xs text-muted-foreground">
          {formatApproxTokens(tokens)} {t('skills.costUnit')}
        </span>
      </TooltipTrigger>
      <TooltipContent>{t('skills.skillCost')}</TooltipContent>
    </Tooltip>
  )
}
