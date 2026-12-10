/**
 * The library view's overlay sheets: the agent picker (user/project scope,
 * per-scope memory = the last confirmed apply), the undistribute confirm,
 * the skill detail (markdown / source, source meta, the operable category
 * axis, distribution), and the batch categorize.
 *
 * Every confirm is in-UI (P15/P16 + the no-native-dialog rule): the host's
 * 428 confirm-required rule is satisfied by `useSkills` sending
 * `confirm: true`; the sheet's own button is the human confirmation.
 */
import { useEffect, useMemo, useState } from 'react'
import { useI18n } from '../i18n.tsx'
import { Icon } from '../Icons.tsx'
import { Spinner } from '../ui-kit.tsx'
import {
  type SkillsOverview,
} from '../useSkills.ts'
import { sourceLink } from '../domain/sourceLink.ts'
import { distCountsText } from '../domain/distribution.ts'
import { DEFAULT_GROUP_ID } from '../domain/agentGroups.ts'
import { removeConsequence } from '../domain/remove.ts'
import { togglePreviewView, type PreviewView } from '../domain/previewView.ts'
import {
  defaultProjectRoot,
  type PickerAgent,
  type Scope,
} from '../domain/picker.ts'
import { SheetFrame, useRunWrite, useSkillView, wiringOf } from './shared.tsx'
import { renderMarkdownLite } from './markdown.ts'
import { type AgentGroupsController } from './useAgentGroups.ts'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/** The agent picker sheet (user/project scope). ⑤ (m00001) rewrite: the drawer
 *  is GROUP-SELECTION ONLY — pick one group (默认分组 or a named group) and the
 *  skill distributes to that group's members. All group CRUD + member choice
 *  lives on the home face via {@link GroupManagerSheet}. */
export function AgentPickerSheet({ agents, scope, knownProjects, busy, onConfirm, onClose, groups }: {
  agents: PickerAgent[]
  scope: Scope
  knownProjects: string[]
  busy: boolean
  onConfirm: (agents: string[], projectRoot: string | undefined, scope: Scope) => string[]
  onClose: () => void
  groups: AgentGroupsController
}) {
  const { t, tf } = useI18n()
  const [pickerScope, setPickerScope] = useState<Scope>(scope)
  const [projectRoot, setProjectRoot] = useState(() => defaultProjectRoot(knownProjects))
  /** ⑤ (m00001): the drawer is GROUP-SELECTION ONLY. The user manages groups
   *  (CRUD + member choice) on the home face (GroupManagerSheet); here they just
   *  pick which group a skill distributes to — no agent picking, no group CRUD. */
  const defaultIds = groups.state.defaultAgents
  const groupOptions = useMemo(() => [
    { id: DEFAULT_GROUP_ID, name: t('skills.group.default'), count: defaultIds.length, isDefault: true },
    ...groups.state.groups.map(group => ({ id: group.id, name: group.name, count: group.agents.length, isDefault: false })),
  ], [groups, t, defaultIds])
  const [selectedGroup, setSelectedGroup] = useState<string>(() => groupOptions[0]?.id ?? DEFAULT_GROUP_ID)

  const switchScope = (next: Scope): void => {
    setPickerScope(next)
    setProjectRoot(defaultProjectRoot(knownProjects))
  }

  const membersOf = (groupId: string): readonly string[] =>
    groupId === DEFAULT_GROUP_ID ? groups.state.defaultAgents : groups.state.groups.find(group => group.id === groupId)?.agents ?? []
  const validIds = useMemo(() => new Set(agents.map(agent => agent.id)), [agents])
  const selectedMembers = membersOf(selectedGroup).filter(id => validIds.has(id))

  const confirm = (): void => {
    onConfirm([...new Set(selectedMembers)].sort(), pickerScope === 'project' ? projectRoot : undefined, pickerScope)
  }

  return (
    <SheetFrame title={t('skills.picker.title')} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="flex gap-2">
          <Button size="sm" variant={pickerScope === 'user' ? 'default' : 'secondary'} onClick={() => { switchScope('user') }}>{t('skills.picker.user')}</Button>
          <Button size="sm" variant={pickerScope === 'project' ? 'default' : 'secondary'} onClick={() => { switchScope('project') }}>{t('skills.picker.project')}</Button>
        </div>
        {pickerScope === 'project' && (
          <div>
            <Label className="text-xs text-muted-foreground">{t('skills.picker.projectRoot')}</Label>
            <Input value={projectRoot} onChange={(e) => { setProjectRoot(e.target.value) }} className="mt-1 text-xs" />
          </div>
        )}

        {/* ⑤: the 选分组面 — pick one group; the distribution targets that group's
            members. Member counts are live from the host-persisted controller. */}
        <div>
          <div className="mb-2 flex items-center gap-1.5">
            <Icon name="tags" size={14} className="text-muted-foreground" />
            <span className="text-xs font-bold text-muted-foreground">{t('skills.picker.distributeTo')}</span>
          </div>
          {groupOptions.length === 0
            ? <div className="text-2xxs text-muted-foreground">{t('skills.picker.noGroupHint')}</div>
            : (
              <div className="flex flex-col gap-1.5">
                {groupOptions.map(group => (
                  <label
                    key={group.id}
                    className={cn(
                      'flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm transition-colors',
                      selectedGroup === group.id ? 'border-primary/50 bg-primary/10' : 'border-border bg-card hover:border-accent/40',
                    )}
                  >
                    <input
                      type="radio"
                      name="aek-distribute-group"
                      className="accent-primary"
                      checked={selectedGroup === group.id}
                      onChange={() => { setSelectedGroup(group.id) }}
                    />
                    <Icon name={group.isDefault ? 'star' : 'tags'} size={13} className={cn('shrink-0', group.isDefault && 'text-accent-ink')} />
                    <span className="flex-1 text-text">{group.name}</span>
                    <Badge variant="secondary" className="tabular-nums text-2xxs">{tf('skills.picker.groupCount', { n: group.count })}</Badge>
                  </label>
                ))}
              </div>
            )}
        </div>

        <Separator />
        <div className="flex items-center justify-between">
          <div className="text-xs text-muted-foreground">
            {selectedMembers.length > 0
              ? tf('skills.picker.groupCount', { n: selectedMembers.length })
              : t('skills.picker.noGroupHint')}
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={onClose}>{t('skills.cancel')}</Button>
            <Button size="sm" disabled={busy || selectedMembers.length === 0} onClick={confirm}>{t('skills.distribute')}</Button>
          </div>
        </div>
      </div>
    </SheetFrame>
  )
}

/** ⑤ (m00001): the group MANAGEMENT sheet — lives on the home face. The user
 *  does ALL group CRUD + member choice HERE (the 默认分组 quick-pick target and
 *  the named groups); the distribute drawer only picks a group. Every change is
 *  host-persisted through the `groups` controller (useAgentGroups). */
export function GroupManagerSheet({ agents, groups, onClose }: {
  agents: PickerAgent[]
  groups: AgentGroupsController
  onClose: () => void
}) {
  const { t, tf } = useI18n()
  const [newGroupName, setNewGroupName] = useState('')
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({})
  const agentById = useMemo(() => new Map(agents.map(agent => [agent.id, agent])), [agents])
  const defaultIds = groups.state.defaultAgents
  const selectableAgents = useMemo(() => agents.filter(agent => agent.invalidReason === null), [agents])

  const commitRename = (groupId: string, groupName: string): void => {
    // The drafts record is `Record<string, string>` without
    // noUncheckedIndexedAccess, so an absent draft is a runtime gap — guard
    // with a property-presence check instead of an undefined test.
    if (Object.hasOwn(nameDrafts, groupId)) {
      const draft = nameDrafts[groupId]
      if (draft.trim() !== '' && draft.trim() !== groupName) {
        groups.rename(groupId, draft.trim())
      }
    }
    setNameDrafts((prev) => {
      return Object.fromEntries(Object.entries(prev).filter(([key]) => key !== groupId))
    })
  }

  return (
    <SheetFrame title={t('skills.group.manageTitle')} onClose={onClose}>
      <div className="flex flex-col gap-4">
        {/* The 默认分组: free member choice, the 分发 quick-pick target. */}
        <div className="rounded-lg border border-primary/30 bg-secondary/30 p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Icon name="star" size={14} className="text-accent-ink" />
            <span className="text-sm font-bold text-text">{t('skills.group.default')}</span>
            <span className="text-2xxs text-muted-foreground">{t('skills.group.defaultHint')}</span>
            <Badge variant="secondary" className="ml-auto tabular-nums text-2xxs">{tf('skills.picker.groupCount', { n: defaultIds.length })}</Badge>
          </div>
          {selectableAgents.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {selectableAgents.map(agent => (
                <GroupChip
                  key={agent.id}
                  agent={agent}
                  active={defaultIds.includes(agent.id)}
                  hint={t('skills.group.toggleHint')}
                  onToggle={() => { groups.toggleAgent(DEFAULT_GROUP_ID, agent.id) }}
                />
              ))}
            </div>
          )}
        </div>

        {/* The named groups: CRUD + member toggle, host-persisted. */}
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-1.5">
            <Icon name="tags" size={14} className="text-muted-foreground" />
            <span className="text-xs font-bold text-muted-foreground">{t('skills.group.title')}</span>
          </div>
          {groups.state.groups.length === 0 && (
            <div className="text-2xxs text-muted-foreground">{t('skills.group.empty')}</div>
          )}
          {groups.state.groups.map(group => (
            <div key={group.id} className="rounded-lg border border-border bg-card p-3">
              <div className="flex items-center gap-2">
                <Tooltip delayDuration={300}>
                  <TooltipTrigger asChild>
                    <span className="inline-flex">
                      <Input
                        value={nameDrafts[group.id] ?? group.name}
                        onChange={(e) => { setNameDrafts(prev => ({ ...prev, [group.id]: e.target.value })) }}
                        onBlur={() => { commitRename(group.id, group.name) }}
                        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                        className="h-7 w-32 text-xs"
                      />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{t('skills.group.rename')}</TooltipContent>
                </Tooltip>
                <Tooltip delayDuration={300}>
                  <TooltipTrigger asChild>
                    <Button size="xs" variant="ghost" aria-label={t('skills.group.remove')} onClick={() => { groups.remove(group.id) }}>
                      <Icon name="trash" size={13} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t('skills.group.remove')}</TooltipContent>
                </Tooltip>
                <Badge variant="secondary" className="ml-auto tabular-nums text-2xxs">{tf('skills.picker.groupCount', { n: group.agents.length })}</Badge>
              </div>
              {group.agents.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {group.agents.map((id) => {
                    const agent = agentById.get(id)
                    if (agent === undefined) return null
                    return (
                      <GroupChip
                        key={id}
                        agent={agent}
                        active
                        hint={t('skills.group.toggleHint')}
                        onToggle={() => { groups.toggleAgent(group.id, id) }}
                      />
                    )
                  })}
                </div>
              )}
            </div>
          ))}
        </div>

        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            groups.add(newGroupName.trim())
            setNewGroupName('')
          }}
        >
          <Input
            value={newGroupName}
            onChange={(e) => { setNewGroupName(e.target.value) }}
            placeholder={t('skills.group.namePlaceholder')}
            className="h-8 text-xs"
          />
          <Button size="sm" type="submit" variant="secondary" disabled={newGroupName.trim() === ''}>
            <Icon name="plus" size={14} />
            {t('skills.group.add')}
          </Button>
        </form>

        <div className="flex justify-end">
          <Button size="sm" variant="ghost" onClick={onClose}>{t('skills.cancel')}</Button>
        </div>
      </div>
    </SheetFrame>
  )
}

/** One group member: a pressable chip, active while the agent sits in the group. */
function GroupChip({ agent, active, hint, onToggle }: {
  agent: PickerAgent
  active: boolean
  hint: string
  onToggle: () => void
}) {
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onToggle}
          aria-pressed={active}
          className={cn(
            'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-2xs transition-colors',
            active
              ? 'border-primary/50 bg-primary/10 font-bold text-primary-foreground'
              : 'border-border bg-card text-muted-foreground hover:border-accent/40',
          )}
        >
          {active && <Icon name="check" size={11} />}
          {agent.label}
        </button>
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  )
}

/** ⑥ (m00001): the category MANAGEMENT sheet — lives on the home face. The
 *  user lists the hub's category vocabulary (查), renames a category across
 *  every skill (改), deletes a category from every skill (删), and creates a
 *  fresh one (增): a new category enters the vocabulary by being tagged onto
 *  a skill — the ADR-0015 category axis is free-form and lives ON skills,
 *  there is no standalone category store, so 增 = type the name + pick the
 *  skill it attaches to. Every op is host-authoritative + atomic via
 *  `skills.renameCategory` / `skills.deleteCategory` / `skills.applyCategories`
 *  (the bulk `/categories` actions). */
export function CategoryManagerSheet({ onClose }: {
  onClose: () => void
}) {
  const { t, tf } = useI18n()
  const { skills } = useSkillView()
  const runWrite = useRunWrite()
  const [renameDrafts, setRenameDrafts] = useState<Record<string, string>>({})
  /** ⑥ (m00001): the 增 (create) row — the new category's name + the skill it
   *  attaches to. */
  const [newCategoryName, setNewCategoryName] = useState('')
  const [newCategorySkill, setNewCategorySkill] = useState('')
  const skillNames = useMemo(
    () => (skills.overview?.skills ?? []).filter(row => !row.archived).map(row => row.name).sort(),
    [skills.overview],
  )

  const commitRename = (original: string): void => {
    // `Record<string,string>` without noUncheckedIndexedAccess: guard with a
    // property-presence check; an absent draft means no rename was typed.
    if (!Object.hasOwn(renameDrafts, original)) return
    const draft = (renameDrafts[original] ?? '').trim()
    if (draft === '' || draft === original) return
    void runWrite(tf('skills.category.renameDone', { from: original, to: draft }), async () => {
      const ok = await skills.renameCategory(original, draft)
      if (ok) setRenameDrafts((prev) => {
        const next = { ...prev }
        delete next[original]
        return next
      })
      return ok
    })
  }

  const removeNow = (category: string): void => {
    void runWrite(tf('skills.category.deleteDone', { category }), () => skills.deleteCategory(category))
  }

  /** ⑥ (m00001): 增 — create a fresh category by attaching it to a skill
   *  (`applyCategories('add', …)` is host-authoritative + atomic). */
  const createNow = (): void => {
    const name = newCategoryName.trim()
    if (name === '' || newCategorySkill === '') return
    void runWrite(tf('skills.category.createDone', { category: name }), async () => {
      const ok = await skills.applyCategories('add', newCategorySkill, [name])
      if (ok) setNewCategoryName('')
      return ok
    })
  }

  return (
    <SheetFrame title={t('skills.category.manageTitle')} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground">
          <Icon name="tags" size={14} />
          {t('skills.category.title')}
        </div>

        {skills.categories.length === 0 && (
          <div className="text-2xxs text-muted-foreground">{t('skills.category.hubEmpty')}</div>
        )}

        {/* ⑥ (m00001): 增 — the create affordance: type the new category name +
            pick the skill it attaches to (the ADR-0015 axis lives on skills). */}
        {skillNames.length > 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-dashed border-border bg-card p-2.5">
            <Icon name="plus" size={14} className="shrink-0 text-muted-foreground" />
            <Input
              value={newCategoryName}
              onChange={(e) => { setNewCategoryName(e.target.value) }}
              onKeyDown={(e) => { if (e.key === 'Enter') createNow() }}
              placeholder={t('skills.category.createNamePlaceholder')}
              className="h-7 min-w-0 flex-1 text-xs"
            />
            <select
              value={newCategorySkill}
              onChange={(e) => { setNewCategorySkill(e.target.value) }}
              className="h-7 w-36 shrink-0 rounded-md border border-border bg-background px-2 text-xs text-text focus:outline-none focus:ring-2 focus:ring-ring"
              aria-label={t('skills.category.createSkillPlaceholder')}
            >
              <option value="">{t('skills.category.createSkillPlaceholder')}</option>
              {skillNames.map(name => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
            <Button
              size="xs"
              disabled={newCategoryName.trim() === '' || newCategorySkill === ''}
              onClick={createNow}
            >
              {t('skills.category.create')}
            </Button>
          </div>
        )}

        <div className="flex flex-col gap-2">
          {skills.categories.map((entry) => {
            const draft = renameDrafts[entry.category]
            const name = draft === undefined ? entry.category : draft
            return (
              <div key={entry.category} className="flex items-center gap-2 rounded-lg border border-border bg-card p-2.5">
                <Input
                  value={name}
                  onChange={(e) => { setRenameDrafts(prev => ({ ...prev, [entry.category]: e.target.value })) }}
                  onBlur={() => { commitRename(entry.category) }}
                  onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                  className="h-7 min-w-0 flex-1 text-xs"
                />
                <Badge variant="secondary" className="tabular-nums text-2xxs">{tf('skills.category.count', { n: entry.count })}</Badge>
                <Tooltip delayDuration={300}>
                  <TooltipTrigger asChild>
                    <Button size="xs" variant="ghost" aria-label={t('skills.category.delete')} onClick={() => { removeNow(entry.category) }}>
                      <Icon name="trash" size={13} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t('skills.category.delete')}</TooltipContent>
                </Tooltip>
              </div>
            )
          })}
        </div>

        <div className="flex justify-end">
          <Button size="sm" variant="ghost" onClick={onClose}>{t('skills.cancel')}</Button>
        </div>
      </div>
    </SheetFrame>
  )
}

/** The undistribute confirm sheet. */
export function UndistributeSheet({ overview, skills, busy, onConfirm, onClose }: {
  overview: SkillsOverview
  skills: string[]
  busy: boolean
  onConfirm: (scope: Scope, agents: string[], projectRoot?: string) => void
  onClose: () => void
}) {
  const { t, tf } = useI18n()
  const [scope, setScope] = useState<Scope>('user')
  const [projectRoot, setProjectRoot] = useState(() => defaultProjectRoot(overview.projects))
  const targetRows = skills.map(name => ({ name, row: overview.skills.find(candidate => candidate.name === name) }))
  const consequence = removeConsequence(targetRows.map((target) => {
    const wiring = wiringOf(overview.distributionBySkill, target.name)
    return { distributedAgents: wiring?.agents ?? [] }
  }))

  const confirmNow = (): void => {
    onConfirm(scope, overview.agents.map(agent => agent.id), scope === 'project' ? projectRoot : undefined)
  }

  return (
    <SheetFrame title={t('skills.undist.title')} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="flex gap-2">
          <Button size="sm" variant={scope === 'user' ? 'default' : 'secondary'} onClick={() => { setScope('user') }}>{t('skills.picker.user')}</Button>
          <Button size="sm" variant={scope === 'project' ? 'default' : 'secondary'} onClick={() => { setScope('project') }}>{t('skills.picker.project')}</Button>
        </div>
        {scope === 'project' && (
          <div>
            <Label className="text-xs text-muted-foreground">{t('skills.picker.projectRoot')}</Label>
            <Input value={projectRoot} onChange={(e) => { setProjectRoot(e.target.value) }} className="mt-1 text-xs" />
          </div>
        )}
        <div className="rounded-md bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
          {tf('skills.undist.consequence', { skills: consequence.skillCount, agents: consequence.agentCount })}
        </div>
        <ul className="text-sm text-text">
          {targetRows.map(target => <li key={target.name} className="py-0.5">{target.row?.title ?? target.name}</li>)}
        </ul>
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={onClose}>{t('skills.cancel')}</Button>
          <Button size="sm" variant="destructive" disabled={busy} onClick={confirmNow}>{t('skills.undist.confirm')}</Button>
        </div>
      </div>
    </SheetFrame>
  )
}

/** One skill's detail sheet: the light-markdown body + source meta + the
 *  operable category axis + distribution wiring. */
export function DetailSheet({ skill, onClose, onUndistribute }: {
  skill: string
  onClose: () => void
  onUndistribute: (skill: string) => void
}) {
  const { t, tf } = useI18n()
  const { skills } = useSkillView()
  const runWrite = useRunWrite()
  const [view, setView] = useState<PreviewView>('rendered')
  const [body, setBody] = useState('')
  const [newCategory, setNewCategory] = useState('')

  useEffect(() => {
    let cancelled = false
    void skills.refreshDetail(skill).then((detail) => {
      if (!cancelled && detail !== undefined) setBody(detail.body)
    })
    return () => { cancelled = true }
  }, [skills, skill])

  const overview = skills.overview as SkillsOverview
  const row = overview.skills.find(candidate => candidate.name === skill)
  // The update flag is derived from the update plan, not the overview row
  // (the SkillRow DTO carries no timestamps — same source as buildRows).
  const updatable = new Set((skills.updatePlan ?? []).flatMap(group => group.skills.map(item => item.skill)))
  const wiring = wiringOf(overview.distributionBySkill, skill)
  const source = row?.source ?? null
  const link = source !== null
    ? sourceLink({
      type: source.type ?? 'local',
      url: source.url ?? '',
      subpath: source.subpath ?? null,
      ref: source.ref ?? null,
    })
    : null

  const addCategory = (): void => {
    const value = newCategory.trim()
    if (value === '') return
    void runWrite(tf('skills.categorizeDone', { n: 1 }), async () => {
      const ok = await skills.applyCategories('add', skill, [value])
      if (ok) setNewCategory('')
      return ok
    })
  }

  const removeCategory = (value: string): void => {
    void runWrite(tf('skills.categorizeDone', { n: 1 }), () => skills.applyCategories('remove', skill, [value]))
  }

  const updateNow = (): void => {
    void runWrite(t('skills.detail.updateNow'), () => skills.update({ skills: [skill] }))
  }

  return (
    <SheetFrame title={row?.title ?? skill} onClose={onClose} wide>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {row?.archived === true && <Badge variant="ghost">{t('skills.archived')}</Badge>}
          <div className="flex-1" />
          {updatable.has(skill) && (
            <Button size="sm" variant="secondary" disabled={skills.busy} onClick={updateNow}>{t('skills.detail.updateNow')}</Button>
          )}
          {wiring !== undefined && wiring.targets.length > 0 && (
            <Button size="sm" variant="secondary" onClick={() => { onUndistribute(skill) }}>{t('skills.undistribute')}</Button>
          )}
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <div className="text-xs font-bold text-muted-foreground">{t('skills.detail.preview')}</div>
            <Button size="sm" variant="ghost" onClick={() => { setView(current => togglePreviewView(current)) }}>
              {view === 'rendered' ? t('skills.preview.source') : t('skills.preview.rendered')}
            </Button>
          </div>
          {body === ''
            ? <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground"><Spinner /> {t('skills.loading')}</div>
            : view === 'rendered'
              ? <div className="text-foreground" dangerouslySetInnerHTML={{ __html: renderMarkdownLite(body) }} />
              : <pre className="overflow-auto rounded-md bg-secondary p-3 text-xs text-foreground">{body}</pre>}
        </div>

        {link !== null && (
          <div>
            <Separator />
            <div className="mt-3 flex flex-col gap-1 text-xs text-muted-foreground">
              <div className="text-sm font-bold text-text">{t('skills.detail.sourceMeta')}</div>
              <div>
                <span className="mr-2">{source?.type ?? 'local'}</span>
                {link.href !== null
                  ? <a href={link.href} target="_blank" rel="noreferrer" className="text-primary underline">{link.label}</a>
                  : <span>{link.label}</span>}
              </div>
              {source?.subpath !== null && source?.subpath !== undefined && <div>subpath: {source.subpath}</div>}
              {source?.ref !== null && source?.ref !== undefined && <div>ref: {source.ref}</div>}
              {source?.upstream_tree !== null && source?.upstream_tree !== undefined && (
                <div>{t('skills.detail.upstream')}: {source.upstream_tree}</div>
              )}
            </div>
          </div>
        )}

        <div>
          <Separator />
          <div className="mt-3 text-sm font-bold text-text">{t('skills.detail.categories')}</div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {(row?.categories ?? []).map(category => (
              <span key={category} className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary px-2 py-0.5 text-xs text-text">
                {category}
                <button
                  type="button"
                  aria-label={`${t('skills.detail.removeCategory')} ${category}`}
                  onClick={() => { removeCategory(category) }}
                  className="rounded-sm px-0.5 text-muted-foreground hover:bg-background"
                >
                  ×
                </button>
              </span>
            ))}
            <Input
              value={newCategory}
              onChange={(e) => { setNewCategory(e.target.value) }}
              onKeyDown={(e) => { if (e.key === 'Enter') addCategory() }}
              placeholder={t('skills.detail.addCategory')}
              className="h-6 w-48 text-xs"
              disabled={skills.busy}
            />
          </div>
        </div>

        <div>
          <Separator />
          <div className="mt-3 text-sm font-bold text-text">{t('skills.preview.distribution')}</div>
          {wiring !== undefined && wiring.targets.length > 0 ? (
            <div className="mt-2 flex flex-col gap-2">
              <ul className="text-xs text-text">
                {wiring.targets.map(target => (
                  <li key={`${target.kind}-${target.targetRoot}`} className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary">{target.kind}</Badge>
                    <span>{target.targetRoot}</span>
                    <span className="text-muted-foreground">
                      {distCountsText((key, n) => tf(key, { n }), target.entries.reduce((sum, entry) => sum + entry.agents.length, 0), target.kind === 'project' ? 1 : 0)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="mt-2 text-xs text-muted-foreground">{t('skills.detail.notDistributed')}</div>
          )}
        </div>
      </div>
    </SheetFrame>
  )
}

/** The batch categorize (one category value onto every selected skill). */
export function CategorizeSheet({ skillsNames, onDone, onClose }: {
  skillsNames: string[]
  onDone: () => void
  onClose: () => void
}) {
  const { t, tf } = useI18n()
  const { skills } = useSkillView()
  const runWrite = useRunWrite()
  const [value, setValue] = useState('')

  const confirm = (): void => {
    const target = value.trim()
    if (target === '') return
    void runWrite(tf('skills.categorizeDone', { n: skillsNames.length }), async () => {
      const results = await Promise.all(skillsNames.map(name => skills.applyCategories('add', name, [target])))
      const ok = results.every(Boolean)
      if (ok) {
        onDone()
        setValue('')
      }
      return ok
    })
  }

  return (
    <SheetFrame title={t('skills.categorize.title')} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div>
          <Label className="text-xs text-muted-foreground">{t('skills.categorize.placeholder')}</Label>
          <Input
            value={value}
            onChange={(e) => { setValue(e.target.value) }}
            onKeyDown={(e) => { if (e.key === 'Enter') confirm() }}
            className="mt-1"
            autoFocus
          />
        </div>
        <div className="rounded-md bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
          {value.trim() === ''
            ? tf('skills.categorize.hint', { name: '…', n: skillsNames.length })
            : tf('skills.categorize.hint', { name: value.trim(), n: skillsNames.length })}
        </div>
        <ul className="text-sm text-text">
          {skillsNames.map(name => <li key={name} className="py-0.5">{name}</li>)}
        </ul>
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={onClose}>{t('skills.cancel')}</Button>
          <Button size="sm" disabled={skills.busy || value.trim() === ''} onClick={confirm}>{t('skills.categorize.confirm')}</Button>
        </div>
      </div>
    </SheetFrame>
  )
}
