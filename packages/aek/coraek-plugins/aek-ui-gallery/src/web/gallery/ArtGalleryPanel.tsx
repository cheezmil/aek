/**
 * The aek-ui-gallery panel — aek-web's own port of the style-gallery
 * reference frontend IA (P16: same layout/interaction/info density; aek's
 * own widgets + stage.css skin table, no reference source copied):
 *   Host rail (BQ14/M: the retired TopBar's style/compare tabs + the 4 pool
 *   chips 收藏/浅色/深色/程序无法分类 + the N/N stat + the grouped style
 *   list all render in the HOST secondary rail (`PluginSubNav`'s
 *   `<GalleryRail/>`, posted up via the aek-gallery-rail postMessage bridge);
 *   the pool search box lives in this panel's main area (M round))
 *   + CompareGrid (one-screen re-skinned mini cards) / Stage (header +
 *     spec strip + 4 live tabs) driven by the current item's spec.
 *
 * BQ4 round: state = tab (style/compare) + viewSel (the 4-way chip pool
 * fav/light/dark/unclass, cross-family) + search + curId; left/right step
 * within the active chip pool, "/" focus, c copy, f favorite. Favorites
 * persist in localStorage as named groups (BO round: groupable favorites,
 * group CRUD). BQ13 (m01855): the immersive / exit-immersive mode and the
 * panel's own TopBar chrome row are retired — everything lives in the sidebar.
 *
 * @module @cheezmil/aek-web/src/webui-art-gallery/ArtGalleryPanel
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { JSX } from 'react'
import './stage.css'
import { useI18n } from '../i18n.tsx'
import { copyToClipboard } from '../clipboard.ts'
import { REPO_FALLBACK } from './data/skill-styles.ts'
import {

  MODE_COUNT,
  readCurId,
  writeCurId,
  specStyle,
  favsOfGroups,
  readFavGroups,
  writeFavGroups,
  galleryItems,
  ALL_STYLE_KINDS,
  readToneOverrides,
  writeToneOverride,
  effectiveToneOf,
  inUnclassQueue,
  readViewSel,
  writeViewSel,
  type GalleryItem,
  type FavGroup,
  type Tone,
  type ViewSel,
  type StageSpec,
} from './spec.ts'
import type { GalleryTab } from './spec.ts'
import { CompareGrid } from './CompareGrid.tsx'
import {
  globalThemeId,
  resetGlobalTheme,
  saveGlobalTheme,
} from './global-client.ts'
import { GallerySwitcher } from './GallerySwitcher.tsx'
import { Stage, type StageCounts } from './Stage.tsx'
import { Input } from '@/components/ui/input'
import {
  postRailModel,
  listenRailCmd,
  type RailModel,
  type RailSectionModel,
  type RailRowModel,
} from './rail-client.ts'

/** The reference's "detail" stage id for skills when no favorite is set. */
const DEFAULT_SKILL = 'skill-impeccable::impeccable'

// BQ14 (m01855 ①): the retired sidebar's pool grouping — an item groups by its
// OWN family field (skill items carry a repo, style items a kind) so a
// cross-family favorites list groups cleanly instead of collapsing under one
// empty group. Reused here to build the host rail's grouped pool sections.
const groupOf = (item: GalleryItem): string => item.repoId ?? item.kindId ?? ''
const groupName = (item: GalleryItem): string => item.repoName ?? item.kindName ?? ''

export function ArtGalleryPanel({
  active,
  onShowShadcn,
  onSpecChange,
  actionsSlot,
}: {
  active?: boolean
  /** BQ10: open the SPA's top-level shadcn/ui 组件 tab (the panel no longer
      iframes its own SPA; the switcher's shadcn entry routes here). */
  onShowShadcn?: () => void
  /** BQ10: report the selected spec up to the SPA shell so the sibling
      shadcn demo grid re-skins live (same document, no postMessage). */
  onSpecChange?: (spec: { p: string[]; radius: string; dark: boolean } | null) => void
  /** BQ11 (m00951): the SPA shell's TopBar row element — the switcher pill
      portals into it (no floating layer); absent = floating fallback. */
  actionsSlot?: HTMLElement | null
}): JSX.Element {
  const { t } = useI18n()
  // BQ10: the skin-switch glide (`aek-home.skinAnim`) is now gated host-side —
  // the host's slim art-global-theme engine reads that pref itself; the panel
  // no longer syncs it (it can't reach the host DOM from the SPA).
  const { styles, skills } = useMemo(() => galleryItems(), [])
  // BQ14 (m01855 ①): the sidebar's kind-group color map retired with the
  // sidebar — the host rail's grouped pool sections carry each item's own
  // swatch colors instead. `ALL_STYLE_KINDS` is still read for stage counts.
  const [tab, setTab] = useState<GalleryTab>('style')
  // BQ4 round (m00001): the chip-row 4-way pool selector replaces the retired
  // src-family / repoFilter / kindFilter / favOnly / tone states. Default is
  // 浅色; 程序无法分类 is where the user confirms auto-guessed tones.
  // BQ5 round: the active chip pool is remembered across restarts (host yml).
  const [viewSel, setViewSel] = useState<ViewSel>(() => readViewSel() ?? 'light')
  const [search, setSearch] = useState('')
  // M round (m01855): the pool search box returned to the panel's main area,
  // so its ref + the `/` focus shortcut came back with it.
  const searchRef = useRef<HTMLInputElement>(null)
  // BO round (m00001 ⑪): favorites are groupable. The single shared
  // `favs` set is now derived (union of every group), so all existing
  // consumers (sidebar stars, compare grid, fav chip, favOnly filter) keep
  // working unchanged. The group CRUD below is the new surface.
  const [favGroups, setFavGroups] = useState<FavGroup[]>(() => readFavGroups())
  const favs = useMemo(() => favsOfGroups(favGroups), [favGroups])
  // BP round (m02138 ⑦): the user's click-marks — an item the automatic
  // luminance classification got wrong; persisted next to the fav groups.
  const [toneOverrides, setToneOverrides] = useState<Record<string, Tone>>(() => readToneOverrides())

  /** Persist a new group list (mutates only via the CRUD helpers below). */
  const applyGroups = (next: FavGroup[]): void => {
    setFavGroups(next)
    writeFavGroups(next)
  }

  /** ⑪ create: a new named group. */
  const addGroup = (name: string): void => {
    const trimmed = name.trim()
    if (!trimmed) return
    applyGroups([...favGroups, { id: `g${Date.now().toString(36)}`, name: trimmed, items: [] }])
    notify(t('art.favGroupAdded'))
  }

  /** ⑪ update: rename a group (the default group, id '', keeps its name). */
  const renameGroup = (id: string, name: string): void => {
    applyGroups(favGroups.map(g => (g.id === id ? { ...g, name: name.trim() || g.name } : g)))
  }

  /** ⑪ delete: drop the group; its items stay faved if they live in others. */
  const removeGroup = (id: string): void => {
    applyGroups(favGroups.filter(g => g.id !== id))
    notify(t('art.favGroupRemoved'))
  }

  /** ⑪: assign the current item to a specific group. */
  const assignGroup = (groupId: string, itemId: string): void => {
    applyGroups(
      favGroups.map(g =>
        g.id === groupId ? { ...g, items: g.items.includes(itemId) ? g.items : [...g.items, itemId] } : g,
      ),
    )
  }

  /** ⑪: un-assign an item from one group only. */
  const unassignGroup = (groupId: string, itemId: string): void => {
    applyGroups(
      favGroups.map(g => (g.id === groupId ? { ...g, items: g.items.filter(x => x !== itemId) } : g)),
    )
  }
  // BS round (m11967 ③④): open on the persisted whole-webui skin, not the
  // hard default — otherwise the stage preview shows a different (light) spec
  // than the chrome's dark skin on load, reading as "some elements not
  // themed". Falls back to DEFAULT_SKILL when nothing valid is persisted.
  // BL round (m05632 任务 C): first remember the gallery's own last-selected
  // item (aek-art-cur), so a restart lands exactly where the user left off;
  // the global-skin key stays the secondary fallback.
  const [curId, setCurId] = useState<string>(() => {
    const { styles, skills } = galleryItems()
    const valid = (id: string | null): boolean =>
      !!id && (styles.some(i => i.id === id) || skills.some(i => i.id === id))
    const remembered = readCurId()
    // BP round (BP-13): narrow through the null check itself — `valid` is a
    // plain boolean, so returning `remembered` un-narrowed made the initializer
    // `string | null` and broke `useState<string>`.
    if (remembered !== null && valid(remembered)) return remembered
    const themed = globalThemeId()
    if (themed !== null && valid(themed)) return themed
    // BN round (m06297 ①): the gallery now defaults to the style family, so a
    // fresh install (no remembered / no global skin) lands on the first style,
    // not a skill id that the style family cannot resolve.
    return styles[0]?.id ?? DEFAULT_SKILL
  })
  // BL round: persist the selected item on every change so it survives restarts.
  useEffect(() => { writeCurId(curId) }, [curId])
  // BQ13 (m01855): the immersive / exit-immersive mode is retired — the panel
  // chrome (the sidebar that now carries the retired TopBar) is always shown.
  const [toast, setToast] = useState<{ msg: string; key: number } | null>(null)
  const [globalId, setGlobalId] = useState<string | null>(() => globalThemeId())
  const pendingId = useRef<string | null>(null)
  const toastTimer = useRef<number>(0)

  // BQ4 round (m00001): the gallery is now cross-family — every pool (收藏 /
  // 浅色 / 深色 / 程序无法分类) spans BOTH the style and the skill families,
  // since the 按-Skill top pill is banned. `allItems` is the shared universe.
  const allItems = useMemo<GalleryItem[]>(() => [...styles, ...skills], [styles, skills])
  const counts: StageCounts = {
    styles: styles.length,
    skills: skills.length,
    repos: Object.keys(REPO_FALLBACK).length,
    kinds: ALL_STYLE_KINDS.length,
    modes: MODE_COUNT,
  }

  const notify = (msg: string): void => {
    setToast({ msg, key: Date.now() })
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => { setToast(null) }, 1900)
  }

  /** BQ4 round (m00001): filter one chip pool (cross-family) by its rule + the
      search words. fav = favorites; light/dark = the effective tone; unclass
      = BQ9 (m04182): the program could not confidently place this background
      (unparseable, or luminance in the gray band) AND the user has not yet
      marked it — the 程序无法分类 review queue. */
  const filterPool = (view: ViewSel, ovr: Record<string, Tone>): GalleryItem[] => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return allItems.filter((i) => {
      if (view === 'fav' && !favs.has(i.id)) return false
      if (view === 'light' && effectiveToneOf(i, ovr) !== 'light') return false
      if (view === 'dark' && effectiveToneOf(i, ovr) !== 'dark') return false
      if (view === 'unclass' && !inUnclassQueue(i, ovr)) return false
      if (!words.length) return true
      const hay = [i.spec.name, i.desc, i.repoName ?? '', i.spec.mode, i.kindName ?? '', i.src ?? '']
        .join(' ')
        .toLowerCase()
      return words.every(w => hay.includes(w))
    })
  }

  /** BQ4 round: the active chip pool = the sidebar list AND the keyboard/switcher
      pool; left/right step ONLY inside it (the user's tab-driven stepping). */
  const pool = useMemo(() => filterPool(viewSel, toneOverrides), [viewSel, toneOverrides, search, allItems, favs])

  /** Per-chip pool counts (search-insensitive) shown on the sidebar chips. */
  const chipCounts = useMemo(() => {
    let light = 0
    let dark = 0
    let unclass = 0
    for (const i of allItems) {
      const tn = effectiveToneOf(i, toneOverrides)
      if (tn === 'light') light += 1
      else dark += 1
      // BQ9 (m04182): the 程序无法分类 queue = uncertain auto-guess AND no
      // user mark yet — a small review set, NOT the whole (浅色+深色) universe.
      if (inUnclassQueue(i, toneOverrides)) unclass += 1
    }
    return { fav: favs.size, light, dark, unclass }
  }, [allItems, favs, toneOverrides])

  /** BQ4 round: the top tab is chrome only (stage vs the compare grid) — the
  /** pool selector moved to the sidebar chips, so no family reset happens.
  /** A pending compare pick (pickFromCompare) lands on that item's stage.
  /** BQ10: 'shadcn' is no longer a panel tab — it is the SPA's top-level
  /** sibling tab, opened via the switcher's onShowShadcn.
  */
  const switchTab = (next: GalleryTab): void => {
    setTab(next)
    if (next === 'style') {
      const pending = pendingId.current
      if (pending) {
        pendingId.current = null
        setCurId(pending)
      }
    }
  }


  /** BQ4 round: picking a compare card leaves the grid for that item's stage. */
  const pickFromCompare = (id: string): void => {
    pendingId.current = id
    switchTab('style')
  }


  /** BQ4 round: left/right step within the active chip pool (the user's tab-driven stepping). */
  const stepCur = (delta: number): void => {
    if (!pool.length) return
    const idx = pool.findIndex(i => i.id === curId)
    // A first press after the current item fell out of the pool jumps to its head.
    const next = idx === -1 ? pool[0] : pool[(idx + delta + pool.length) % pool.length]
    setCurId(next.id)
  }

  /** BQ4 round: switch the active chip pool; keep the stage inside it. */
  const selectViewSel = (next: ViewSel): void => {
    if (next === viewSel) return
    setViewSel(next)
    writeViewSel(next)
    const p = filterPool(next, toneOverrides)
    if (p.length && !p.some(i => i.id === curId)) setCurId(p[0].id)
  }

  /** BQ4 round: the user's 浅/深色 mark on an auto-guessed item — set an
  /** explicit tone (persisted via writeToneOverride, the user's 记忆要求).
  /** In the 程序无法分类 view the item leaves the pool, so step on to the
  /** next unmarked one; in a tone view it simply moves to its new pool. */
  const markTone = (id: string, next: Tone): void => {
    const nextOverrides = { ...toneOverrides, [id]: next }
    setToneOverrides(nextOverrides)
    writeToneOverride(id, next)
    if (viewSel === 'unclass') {
      const rest = filterPool('unclass', nextOverrides)
      if (rest.length) setCurId(rest[0].id)
    }
  }

  /** BP round ⑦: the list-row click-mark — flip this item's tone, persisted. */
  const toggleToneMark = (id: string): void => {
    const item = allItems.find(i => i.id === id)
    if (!item) return
    markTone(id, effectiveToneOf(item, toneOverrides) === 'light' ? 'dark' : 'light')
  }

  /** BP round: apply this spec to the whole webui, or reset when active. */
  const onGlobal = (): void => {
    if (!curItem) return
    if (globalId === curItem.id) {
      resetGlobalTheme()
      setGlobalId(null)
      notify(t('art.globalReset'))
    } else {
      saveGlobalTheme(curItem.spec)
      setGlobalId(curItem.id)
      notify(t('art.globalApplied'))
    }
  }

  // BQ4 round: pools are cross-family, so the current item resolves across
  // the whole universe (a remembered / global-skin id may be a skill).
  const curItem = allItems.find(i => i.id === curId) ?? null

  /**
   * BQ round (m10857 item 3): switching to any style applies it to the
   * WHOLE webui by default — the stage is just a preview. Runs on every
   * spec change after mount; the mount itself is skipped so a deliberate
   * reset (localStorage cleared) is not immediately re-applied.
   */
  const mountRef = useRef(true)
  useEffect(() => {
    if (mountRef.current) { mountRef.current = false; return }
    if (!curItem) return
    saveGlobalTheme(curItem.spec)
    setGlobalId(curItem.id)
  }, [curItem])

  /** BQ10: report the selected spec up to the SPA shell. The shadcn demo grid
   *  is now a SIBLING top-level tab in the SAME document (no iframe), so the
   *  shell applies it directly via theme-bridge; this effect is the channel. */
  useEffect(() => {
    onSpecChange?.(curItem
      ? { p: curItem.spec.p, radius: curItem.spec.radius, dark: curItem.spec.dark }
      : null)
  }, [curItem, onSpecChange])

  const toggleFav = (id: string): void => {
    const has = favs.has(id)
    // Star = membership in the default group (id ''); un-star removes the
    // item from EVERY group. A missing default group is re-created on demand.
    applyGroups(
      has
        ? favGroups.map(g => ({ ...g, items: g.items.filter(x => x !== id) }))
        : favGroups.some(g => g.id === '')
          ? favGroups.map(g => (g.id === '' ? { ...g, items: [...g.items, id] } : g))
          : [...favGroups, { id: '', name: '', items: [id] }],
    )
    const item = allItems.find(i => i.id === id)
    notify(`${item ? `${item.spec.name} — ` : ''}${has ? t('art.favRemove') : t('art.favAdd')}`)
  }

  // BQ14 (m01855 ①) + M round: build the HOST secondary-rail model from the
  // panel's own state. The rail shows, top to bottom:
  //   • one `views` section — the retired TopBar's style/compare tabs, the 4
  //     pool chips and the `N / N` stat row (a read-only `kind: 'stat'` row,
  //     no command — the pool search box lives in THIS panel's main area, so
  //     no search row / command crosses the wire anymore);
  //   • one section per pool group — the grouped style list (swatch + label +
  //     desc + mode), the active one highlighted.
  // The SPA stays the source of truth: it emits the model up (postRailModel)
  // and applies the host's clicks back (listenRailCmd → switchTab / selectViewSel /
  // setCurId).
  const buildRailModel = (): RailModel => {
    const viewRows: RailRowModel[] = [
      {
        id: 'tab:style',
        label: t('art.tab.style'),
        badge: styles.length,
        active: tab === 'style',
        cmd: { action: 'tab', tab: 'style' },
      },
      {
        id: 'tab:compare',
        label: t('art.tab.compare'),
        active: tab === 'compare',
        cmd: { action: 'tab', tab: 'compare' },
      },
      {
        id: 'view:fav',
        label: t('art.fav'),
        badge: chipCounts.fav || null,
        active: viewSel === 'fav',
        cmd: { action: 'view', view: 'fav' },
      },
      {
        id: 'view:light',
        label: t('art.chipLight'),
        badge: chipCounts.light || null,
        active: viewSel === 'light',
        cmd: { action: 'view', view: 'light' },
      },
      {
        id: 'view:dark',
        label: t('art.chipDark'),
        badge: chipCounts.dark || null,
        active: viewSel === 'dark',
        cmd: { action: 'view', view: 'dark' },
      },
      {
        id: 'view:unclass',
        label: t('art.chipUnclass'),
        badge: chipCounts.unclass || null,
        active: viewSel === 'unclass',
        cmd: { action: 'view', view: 'unclass' },
      },
      {
        // Read-only count line (no command — the host renders it as plain text).
        id: 'stat',
        label: `${pool.length} / ${allItems.length}`,
        kind: 'stat',
      },
    ]
    // Group the visible pool the way the retired sidebar did: contiguous per
    // group in first-seen order, each with its group color + total count.
    const groupOrder = new Map<string, number>()
    pool.forEach((x, i) => {
      const k = groupOf(x)
      if (!groupOrder.has(k)) groupOrder.set(k, i)
    })
    const ordered = [...pool].sort(
      (a, b) => (groupOrder.get(groupOf(a)) ?? 0) - (groupOrder.get(groupOf(b)) ?? 0),
    )
    const groups = new Map<string, GalleryItem[]>()
    for (const x of ordered) {
      const k = groupOf(x)
      const arr = groups.get(k)
      if (arr === undefined) { groups.set(k, [x]) } else { arr.push(x) }
    }
    const listSections: RailSectionModel[] = [...groups.entries()].map(([k, items]) => {
      const head = items[0]
      const name = k === '' ? t('art.fav') : groupName(head)
      return {
        key: `group:${k}`,
        title: name,
        defaultOpen: true,
        rows: items.map(x => ({
          id: x.id,
          label: x.spec.name,
          colors: [x.spec.p[0], x.spec.p[4], x.spec.p[5]],
          active: x.id === curId,
          cmd: { action: 'select', id: x.id },
        })),
      }
    })
    return {
      sections: [
        { key: 'views', title: t('art.railViews'), rows: viewRows },
        ...listSections,
      ],
    }
  }

  useEffect(() => {
    postRailModel(buildRailModel())
    // The model reflects the live panel state; re-emit on every state change
    // that the rail mirrors (tab / view / the search-filtered pool / selection).
  }, [tab, viewSel, search, curId, pool, chipCounts, styles.length])

  // BQ14: apply the host rail's commands back into the panel state. The host
  // posts its own origin, so a foreign-origin message is ignored in
  // listenRailCmd. (M round: the `search` command is gone — the search box
  // lives in this panel's main area and writes its own state directly.)
  useEffect(() => {
    const un = listenRailCmd((cmd) => {
      switch (cmd.action) {
        case 'tab':
          if (cmd.tab !== undefined) switchTab(cmd.tab)
          break
        case 'view':
          if (cmd.view !== undefined) selectViewSel(cmd.view)
          break
        case 'select':
          if (cmd.id !== undefined) {
            if (tab === 'compare') { pickFromCompare(cmd.id) } else { setCurId(cmd.id) }
          }
          break
        default:
          break
      }
    })
    return un
    // The handlers close over the fresh state each render; re-bind when any
    // command's routing inputs change so a stale closure never mis-routes.
  }, [tab])

  useEffect(() => {
    // BT round (m12567 ②): the panel is keep-alive mounted (Home renders every
    // visited panel, the inactive ones with display:none but their effects
    // STILL run). The window-level keyboard handler below must only be bound
    // while THIS panel is the visible one — otherwise ←/→ (and /, c, f) step
    // the gallery skin from every other page, which is the leak the user
    // reported. `active` is the keep-alive visibility flag from Home. The
    // effect still re-runs every render (no dep array), so the inner
    // closures (stepCur/toggleFav/…) stay fresh; the guard just skips the
    // bind when this panel is hidden.
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      const el = e.target as HTMLElement | null
      const inField = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')
      if (inField) {
        if (e.key === 'Escape') (el as HTMLInputElement).blur()
        return
      }
      // BQ10: 'shadcn' is the SPA top-level sibling tab, not a panel tab, so
      // the style-pool keyboard shortcuts always apply to this panel.
      switch (e.key) {
        case 'ArrowLeft':
        case 'ArrowRight': {
          e.preventDefault()
          stepCur(e.key === 'ArrowLeft' ? -1 : 1)
          break
        }
        case '/':
          // M round (m01855): the search box is back in this panel's main
          // area — `/` focuses it again.
          e.preventDefault()
          searchRef.current?.focus()
          break
        case 'c':
          // BP round ① (m02138): c copies the spec NAME only — same as the
          // header copy button; the full usage doc is not copied anywhere.
          if (curItem) void copyToClipboard(curItem.spec.name).then((ok) => { notify(ok ? t('art.copied') : 'copy failed') })
          break
        case 'f':
          if (curItem) toggleFav(curItem.id)
          break
        default:
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  })

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {toast ? (
        <div
          key={toast.key}
          className="border-border bg-background text-foreground absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium shadow-lg animate-tier-in"
        >
          {toast.msg}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1">
        {/* BQ14/M (m01855): the filter controls (the retired TopBar's tabs /
            stat + the 4 pool chips + the grouped style list) live in the HOST
            secondary rail (`PluginSubNav`'s `<GalleryRail/>`, posted up via
            the aek-gallery-rail bridge; the host echoes actions back as
            `aek-gallery-cmd`). The pool SEARCH box stays in this panel's main
            area, where it filters the pool — and therefore the rail's
            grouped list — live. */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-none items-center gap-2 border-b bg-background px-4 py-2">
            <Input
              ref={searchRef}
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('art.search')}
              aria-label={t('art.search')}
              className="max-w-72"
            />
          </div>
          <main className="min-w-0 flex-1 overflow-auto">
            {tab === 'compare' ? (
              <CompareGrid
                visible={pool}
                curId={curId}
                counts={{ styles: styles.length, skills: skills.length, modes: MODE_COUNT }}
                favs={favs}
                onPick={pickFromCompare}
                onToggleFav={toggleFav}
              />
            ) : curItem ? (
              <div
                className="aek-stage min-h-full"
                style={specStyle(curItem.spec)}
                data-mode={curItem.spec.mode}
                data-font={curItem.spec.font}
              >
                {/* BP round (BP-13): Stage no longer owns the global apply/reset
                    button — it moved into the floating pill (BO round ⑦), so the
                    panel passes no global props to Stage. BQ11: the pill now
                    lives in the shell TopBar row (no floating layer). */}
                <Stage
                  item={curItem}
                  counts={counts}
                  faved={favs.has(curItem.id)}
                  onToggleFav={() => { toggleFav(curItem.id) }}
                  onNotify={notify}
                />
              </div>
            ) : (
              <div className="text-muted-foreground p-10 text-center text-xs">{t('art.empty')}</div>
            )}
          </main>
        </div>
      </div>

      <GallerySwitcher
        items={pool}
        allItems={allItems}
        curId={curId}
        curIdx={pool.findIndex(i => i.id === curId)}
        onPrev={() => { stepCur(-1) }}
        onNext={() => { stepCur(1) }}
        onSelect={(id) => { if (tab === 'compare') { pickFromCompare(id) } else { setCurId(id) } }}
        onGlobal={onGlobal}
        globalActive={globalId === curId}
        viewSel={viewSel}
        onSelectView={selectViewSel}
        onOpenShadcn={() => { onShowShadcn?.() }}
        toneOf={(id) => {
          const it = allItems.find(i => i.id === id)
          return it ? effectiveToneOf(it, toneOverrides) : 'light'
        }}
        onMarkTone={markTone}
        onToggleToneMark={toggleToneMark}
        groups={favGroups}
        onAddGroup={addGroup}
        onRenameGroup={renameGroup}
        onRemoveGroup={removeGroup}
        onAssignGroup={assignGroup}
        onUnassignGroup={unassignGroup}
        actionsSlot={actionsSlot}
      />
    </div>
  )
}
