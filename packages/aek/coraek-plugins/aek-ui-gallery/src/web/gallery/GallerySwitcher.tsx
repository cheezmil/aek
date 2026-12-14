/**
 * The quick switcher — aek-web's own port of the style-gallery reference's
 * Switcher IA: a pill with prev / 浅色 / 深色 / next + the current item's
 * name and position, an expandable searchable item list, and the
 * immersive-mode exit button. BP round ⑦ (m02138): the random button is
 * retired — the two tone buttons pick the active pool (prev/next/list move
 * only inside it), and each list row carries a click-mark that overrides
 * the automatic light/dark classification.
 * P16: aek's own widgets only — the reference's ScrollArea becomes a
 * native overflow scroll, its lucide glyphs become aek Icons.
 * BQ11 (m00951): by default the pill + its dropdowns portal into the SPA
 * shell's TopBar row (`actionsSlot`) — no more floating bottom-right layer;
 * without a slot the component falls back to its original in-panel
 * floating position.
 *
 * @module @cheezmil/aek-web/src/webui-art-gallery/GallerySwitcher
 */
import { useMemo, useState } from 'react'
import type { JSX } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../Icons.tsx'
import { useI18n } from '../i18n.tsx'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import type { GalleryItem, FavGroup, Tone, ViewSel } from './spec.ts'

export interface GallerySwitcherProps {
  items: GalleryItem[]
  /** Every item in BOTH families — group rows resolve item names cross-family. */
  allItems: GalleryItem[]
  curId: string
  curIdx: number
  onPrev: () => void
  onNext: () => void
  onSelect: (id: string) => void
  /** BQ11 (m00951): the SPA shell's TopBar row element — when provided the
   * pill + dropdowns portal into it; absent = the legacy floating layer. */
  actionsSlot?: HTMLElement | null
  /** BQ4 round (m00001): the active chip pool + its sun/moon switcher. */
  viewSel: ViewSel
  onSelectView: (view: ViewSel) => void
  /** BQ4 round: the explicit 浅/深色 mark from the unclass prompt (persisted). */
  onMarkTone: (id: string, tone: Tone) => void
  /** The effective tone of one item (user mark beats auto-classification). */
  toneOf: (id: string) => Tone
  onToggleToneMark: (id: string) => void
  /** N round (m03493 ⑤): the shadcn entry button is retired with its prop. */
  /** BO round ⑪: the groupable-favorites CRUD surface. */
  groups: FavGroup[]
  onAddGroup: (name: string) => void
  onRenameGroup: (id: string, name: string) => void
  onRemoveGroup: (id: string) => void
  onAssignGroup: (groupId: string, itemId: string) => void
  onUnassignGroup: (groupId: string, itemId: string) => void
}

export function GallerySwitcher(p: GallerySwitcherProps): JSX.Element {
  const { t } = useI18n()
  const [open, setOpen] = useState<'list' | 'groups' | false>(false)
  const [q, setQ] = useState('')
  // ⑪ local UI state: new-group input + which group is being renamed /
  // expanded. All persistence goes through the panel's group handlers.
  const [newName, setNewName] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set())

  const list = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return p.items
    return p.items.filter(x => `${x.spec.name} ${x.desc} ${x.spec.mode}`.toLowerCase().includes(s))
  }, [p.items, q])

  const cur = p.items.find(x => x.id === p.curId) ?? null
  const nameOf = (id: string): string => p.allItems.find(x => x.id === id)?.spec.name ?? id

  const toggleOpenGroup = (id: string): void => {
    setOpenGroups((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // M round: the list is grouped by category so the ~400 items are scannable —
  // skills bucket by their source repo, styles by their family. Names only
  // (no descriptions, no mode text); each row keeps its 3 palette dots + tone
  // mark so the colors stay visible at a glance.
  const catOf = (x: GalleryItem): string =>
    x.kind === 'skill' ? (x.repoName ?? '') : (x.kindName ?? '')
  const groups: { key: string; items: GalleryItem[] }[] = []
  {
    const m = new Map<string, GalleryItem[]>()
    for (const x of list) {
      const k = catOf(x)
      const arr = m.get(k)
      if (arr) arr.push(x)
      else m.set(k, [x])
    }
    groups.push(...[...m.entries()].map(([key, items]) => ({ key, items })))
  }

  const listPanel = open === 'list' ? (
    <div className="border-border bg-popover text-foreground flex w-78 max-h-95 flex-col overflow-hidden rounded-lg border shadow-xl">
      <div className="border-b p-2">
        <Input autoFocus type="text" value={q} onChange={(e) => { setQ(e.target.value) }} placeholder={t('art.switcherSearch')} />
      </div>
      <div className="max-h-75 overflow-auto p-1.5">
        {groups.map(g => (
          <div key={g.key} className="mb-1.5">
            <div className="text-muted-foreground px-2 pb-0.5 pt-1.5 text-2xxs font-bold uppercase tracking-wide">
              {g.key || t('art.switcherOther')}
              <span className="ml-1 font-normal tabular-nums opacity-70">{g.items.length}</span>
            </div>
            {g.items.map((x) => {
              const on = x.id === p.curId
              const mark = p.toneOf(x.id)
              return (
                <div
                  key={x.id}
                  className={cn(
                    'flex items-center gap-1 rounded-sm px-2 py-1.5 text-xs transition-colors',
                    on ? 'bg-primary text-primary-foreground' : 'hover:bg-muted',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => { p.onSelect(x.id); setOpen(false) }}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 bg-transparent"
                  >
                    <span className="flex shrink-0 gap-0.5">
                      {[x.spec.p[0], x.spec.p[4], x.spec.p[5]].map((c, i) => (
                        <span key={i} className="size-2 rounded-xs" style={{ background: c }} />
                      ))}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{x.spec.name}</span>
                  </button>
                  {/* BP round ⑦: the click-mark — flip this item's light/dark
                          tone when the automatic classification is wrong. */}
                  <button
                    type="button"
                    onClick={() => { p.onToggleToneMark(x.id) }}
                    title={t('art.toneMark')}
                    aria-label={t('art.toneMark')}
                    className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-xs text-muted-foreground hover:bg-background/60 hover:text-foreground"
                  >
                    <Icon name={mark === 'light' ? 'sun' : 'moon'} size={12} />
                  </button>
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  ) : null

  /* BO round ⑪: the favorites-group CRUD panel — reachable in BOTH
      normal and immersive mode, so grouping never depends on the
      sidebar chrome being visible. */
  const groupsPanel = open === 'groups' ? (
    <div className="border-border bg-popover text-foreground flex w-78 max-h-95 flex-col overflow-hidden rounded-lg border shadow-xl">
      <div className="border-b flex items-center gap-2 p-2">
        <span className="text-xs font-bold">{t('art.favGroups')}</span>
        <span className="text-muted-foreground ml-auto text-2xxs tabular-nums">{p.groups.length}</span>
      </div>
      <div className="flex max-h-75 flex-col gap-1.5 overflow-auto p-2">
        <div className="flex items-center gap-1.5">
          <Input
            type="text"
            value={newName}
            onChange={(e) => { setNewName(e.target.value) }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { p.onAddGroup(newName); setNewName('') }
            }}
            placeholder={t('art.favGroupPlaceholder')}
            className="h-7 min-w-0 flex-1 text-xs"
          />
          <Button variant="outline" size="sm" className="gap-1" onClick={() => { p.onAddGroup(newName); setNewName('') }}>
            <Icon name="plus" size={13} />{t('art.favGroupNew')}
          </Button>
        </div>
        {p.groups.map((g) => {
          const label = g.name || t('art.favGroupDefault')
          const editing = editingId === g.id
          const expanded = openGroups.has(g.id)
          return (
            <div key={g.id} className="border-border rounded-lg border">
              <div className="flex items-center gap-1 px-2 py-1.5">
                {editing ? (
                  <Input
                    autoFocus
                    type="text"
                    value={editName}
                    onChange={(e) => { setEditName(e.target.value) }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { p.onRenameGroup(g.id, editName); setEditingId(null) }
                      if (e.key === 'Escape') setEditingId(null)
                    }}
                    onBlur={() => { p.onRenameGroup(g.id, editName); setEditingId(null) }}
                    className="h-6 min-w-0 flex-1 text-xs"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => { toggleOpenGroup(g.id) }}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left text-xs font-semibold"
                  >
                    <Icon
                      name="chevronDown"
                      size={13}
                      className={cn('text-muted-foreground flex-none transition-transform', expanded && 'rotate-180')}
                    />
                    <span className="truncate">{label}</span>
                    <span className="text-muted-foreground text-2xxs tabular-nums">{g.items.length}</span>
                  </button>
                )}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="size-6"
                      onClick={() => { p.onAssignGroup(g.id, p.curId) }}
                      aria-label={t('art.favGroupAssign')}
                      disabled={g.items.includes(p.curId)}
                    >
                      <Icon name="plus" size={12} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t('art.favGroupAssign')}</TooltipContent>
                </Tooltip>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-6"
                  onClick={() => { setEditingId(g.id); setEditName(g.name) }}
                  aria-label={t('art.favGroupRename')}
                >
                  <Icon name="edit" size={12} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-danger size-6 hover:text-danger"
                  onClick={() => {
                    p.onRemoveGroup(g.id)
                    setOpenGroups((cur) => { const n = new Set(cur); n.delete(g.id); return n })
                  }}
                  aria-label={t('art.favGroupDelete')}
                >
                  <Icon name="trash" size={12} />
                </Button>
              </div>
              {expanded ? (
                <div className="border-border border-t px-2 py-1.5">
                  {g.items.length ? (
                    <ul className="flex flex-col gap-1">
                      {g.items.map(id => (
                        <li key={id} className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => { p.onSelect(id); setOpen(false) }}
                            className="min-w-0 flex-1 cursor-pointer truncate rounded px-1.5 py-0.5 text-left text-xs hover:bg-muted"
                          >
                            {nameOf(id)}
                          </button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="size-5"
                            onClick={() => { p.onUnassignGroup(g.id, id) }}
                            aria-label={t('art.favGroupUnassign')}
                          >
                            <Icon name="close" size={11} />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="text-muted-foreground px-1.5 py-1 text-2xxs">{t('art.favGroupEmpty')}</div>
                  )}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  ) : null

  /* BU round (m12968 ⑤): the bare icon buttons read as "dead
      elements" — every one now carries a hover tooltip naming its
      action.
     BQ4 round (m00001): the 程序无法分类 view prompts the user to mark
     the current item's style as 浅色 or 深色; the mark is persisted via
     the panel's onMarkTone (writeToneOverride), so it is remembered. */
  const tonePrompt = p.viewSel === 'unclass' && p.items.length ? (
    <div className="border-border bg-background text-foreground flex w-78 flex-col gap-1.5 rounded-lg border p-2.5 shadow-xl">
      <div className="text-xs leading-snug">
        <b>{cur ? cur.spec.name : ''}</b>
        <div className="text-muted-foreground text-2xxs">{t('art.tonePrompt')}</div>
      </div>
      <div className="flex gap-1.5">
        <Button size="sm" className="h-6 flex-1 gap-1 text-2xxs" onClick={() => { p.onMarkTone(p.curId, 'light') }}>
          <Icon name="sun" size={12} />{t('art.toneLight')}
        </Button>
        <Button size="sm" variant="outline" className="h-6 flex-1 gap-1 text-2xxs" onClick={() => { p.onMarkTone(p.curId, 'dark') }}>
          <Icon name="moon" size={12} />{t('art.toneDark')}
        </Button>
      </div>
    </div>
  ) : null

  const pill = (
    <TooltipProvider delayDuration={250}>
      <div
        className={cn(
          'border-border bg-background flex items-center gap-1 rounded-full border px-2 py-1.5',
          p.actionsSlot ? 'h-7' : 'shadow-xl',
        )}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" onClick={p.onPrev} aria-label={t('art.switcherPrev')}>
              <Icon name="chevronLeft" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('art.switcherPrev')}</TooltipContent>
        </Tooltip>
        {/* BP round ⑦: the random button is retired — the pill now holds
              the two tone-pool switches (prev/next/list stay inside the
              active pool). The active pool's button reads as filled. */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => { p.onSelectView('light') }}
              aria-label={t('art.toneLight')}
              className={cn(p.viewSel === 'light' && 'bg-muted text-foreground')}
            >
              <Icon name="sun" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('art.toneLight')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => { p.onSelectView('dark') }}
              aria-label={t('art.toneDark')}
              className={cn(p.viewSel === 'dark' && 'bg-muted text-foreground')}
            >
              <Icon name="moon" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('art.toneDark')}</TooltipContent>
        </Tooltip>
        {/* N round (m03493 ⑤): the shadcn entry button is retired — the shadcn/ui
              grid is the SPA's main view directly, so there is no "enter shadcn"
              action left to reach. */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" onClick={p.onNext} aria-label={t('art.switcherNext')}>
              <Icon name="chevronRight" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('art.switcherNext')}</TooltipContent>
        </Tooltip>
        <span className="max-w-48 truncate text-xs font-bold">{cur ? cur.spec.name : '—'}</span>
        <span className="text-muted-foreground text-2xxs tabular-nums">
          {p.curIdx + 1}/{p.items.length}{cur && cur.spec.mode ? ` · ${cur.spec.mode}` : ''}
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => { setOpen(v => (v === 'list' ? false : 'list')) }}
              aria-label={t('art.switcherList')}
              className={cn(open === 'list' && 'bg-muted')}
            >
              <Icon name="list" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{open === 'list' ? t('art.switcherListClose') : t('art.switcherList')}</TooltipContent>
        </Tooltip>
        {/* BO round ⑪: favorites-group CRUD (add / rename / delete / read). */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => { setOpen(v => (v === 'groups' ? false : 'groups')) }}
              aria-label={t('art.favGroups')}
              className={cn(open === 'groups' && 'bg-muted')}
            >
              <Icon name="layers" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{open === 'groups' ? t('art.switcherListClose') : t('art.favGroups')}</TooltipContent>
        </Tooltip>
        {/* The global 应用/恢复 button is retired: selecting ANY item applies it
              to the whole webui by default (the panel's auto-apply effect), so
              the explicit button was redundant — reset happens by picking the
              base style. */}
        {/* BQ11 (m00951): the 重置筛选 button is retired — the pill itself now
               lives in the shell TopBar. BQ13 (m01855): the 沉浸 / 退出沉浸
               buttons are retired too — the panel chrome (sidebar) is always
               shown, so there is no immersive mode to toggle or exit. */}
      </div>
    </TooltipProvider>
  )

  /* BQ11 (m00951): the pill + its dropdowns portal into the shell's TopBar
     row (right-aligned, opening DOWNWARD); without a slot the legacy
     floating bottom-right layer is kept as the fallback. */
  if (p.actionsSlot) {
    return createPortal(
      <div className="relative flex items-center">
        {listPanel ? <div className="absolute right-0 top-full z-50 mt-2">{listPanel}</div> : null}
        {groupsPanel ? <div className="absolute right-0 top-full z-50 mt-2">{groupsPanel}</div> : null}
        {tonePrompt ? <div className="absolute right-0 top-full z-50 mt-2">{tonePrompt}</div> : null}
        {pill}
      </div>,
      p.actionsSlot,
    )
  }
  return (
    <div className="absolute right-4 bottom-4 z-40 flex flex-col items-end gap-2">
      {listPanel}
      {groupsPanel}
      {tonePrompt}
      {pill}
    </div>
  )
}
