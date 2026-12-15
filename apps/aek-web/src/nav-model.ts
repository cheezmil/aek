/**
 * The shared navigation model of the AEK console.
 *
 * Z round: the model used to live inside `Sidebar.tsx`. It moved out so the
 * main rail AND the per-plugin mini side-nav (the plugin-owned route rail,
 * see `PluginSubNav.tsx`) derive their rows from ONE place — a panel's
 * "family" (itself + its `subOf` children) and the per-plugin last-sub
 * memory.
 *
 * Every surface the console can show is one `PanelId`; sub-entries (plugin
 * internal routes, e.g. the Web Search settings page) hang off their family
 * via `subOf` and are NOT top-level rail rows (Z round user ruling: the main
 * nav never shows third-level boards; plugins manage their own routes with a
 * side rail of their own).
 *
 * R2 round (2026-11-18): the second-level rail becomes a hard contract —
 * every AEK plugin that owns a webui face AND the three built-in pages
 * (插件与程序管理 / 基础设置 / 关于) get their own route rail. The rail
 * gained a third row KIND besides "synthetic home" and "different page":
 * an ANCHOR tab (`NavEntry.anchor`) that stays on the family's page and
 * positions it to one of the page's own sections (`data-nav-anchor`).
 * Plugin developers freely choose: tabs may jump pages OR position the
 * page (the user's freedom, 2026-11-18 ruling). `scripts/aek/
 * verify-plugin-rails.mjs` machine-enforces the contract (dev-cycle
 * verify `plugin-rails` rule).
 *
 * @module @cheezmil/aek-home/src/client/nav-model
 */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { PREF_KEYS, useSettings } from './preferences.tsx'
import type { IconName } from './Icons.tsx'
import { NAV_ICONS } from './icon-registry.ts'

/** Every surface the console can show. */
export type PanelId = 'runtime' | 'plugins' | 'prompts'
  | 'promptsSettings'
  // BO round (m07690 item 7): the style gallery — one screen comparing
  // every frontend skill's visual style + live re-skin of the console's
  // own components.
  | 'art' | 'artSettings'
  // m04192③: the Skill Manager + Icon Manager rows are manifest-declared
  // (their `aek.panels` blocks, host-aggregated) — the family + home +
  // settings rows now come from the plugin packages, never from this
  // static model.
  // m03804: the 本地技能中心 + 备份 flat rail rows were deleted; the local
  // skill library now renders on the family home face, only the 全局工作区
  // rail extras stay panel-side.
  // BQ13 round (2026-11-24): the 插件与程序管理 family's second-level rows
  // are now one page each (the former composed page was split) — '运行实例'
  // and '插件与程序' are DIFFERENT-PAGE routes (no in-page position).
  | 'runtimeRuntimes' | 'runtimePlugins'
  // BQ14-3: the second-level rail of the 基础设置 family — one DIFFERENT
  // PAGE per settings section (no anchor; each row renders its own
  // SettingsShell group, the R2 anchor mechanism stays for skills).
  | 'settingsSidebarFirst' | 'settingsNavigation'
  | 'settingsGeneral' | 'settingsAccess' | 'settingsPermissions' | 'settingsDefaults' | 'settingsMotion'
  | 'settingsHotkeys'
  | 'settings' | 'about'

/** The two drawer groups the user asked for (plus the pinned bucket). */
export type NavGroup = 'plugins' | 'other'

/** One menu row of the MAIN rail (top-level only — sub entries are family routes). */
export interface NavEntry {
  /** Panel to activate. */
  id: PanelId
  /** i18n key of the visible label. */
  labelKey: string
  /** Icon drawn before the label. */
  icon: IconName
  /** Which drawer holds it. */
  group: NavGroup
  /**
   * W round: nest under another row instead of being a top-level entry of
   * its drawer (the Web Search settings row lives under Web Search). Since
   * the Z round it is NOT rendered in the main rail at all — it is a route
   * of the owning plugin, shown in the plugin's own side rail.
   */
  subOf?: string
  /**
   * BQ11 round: the R2 rail contract (every webui plugin owns a 首页 row)
   * applies to CORAEK plugins only. A family whose owning plugin is not a
   * coraek dsh-plugin (today: the icon manager, a plain CLI package) skips
   * the synthetic "{name}首页" row — its first sub-route IS its home.
   * BQ13 round: also used by the built-in 插件与程序管理 family, whose
   * second-level rows are the pages themselves — the root has no page to
   * point the home row at.
   */
  noHome?: boolean
  /**
   * R2 round: the two row kinds of a second-level rail. Without `anchor`
   * the row is a DIFFERENT PAGE (its own panel id, its own content tree).
   * WITH `anchor` the row stays on the `subOf` page and only positions it:
   * clicking it activates this row's panel id (selection / last-sub
   * memory / URL all key off it) while the CONTENT that renders is the
   * family's, scrolled to the element carrying
   * `data-nav-anchor="<anchor>"`. Plugin authors pick per tab — the same
   * rail may mix both kinds.
   */
  anchor?: string
  /**
   * BQ13 round: the content page a family ROOT renders instead of itself —
   * the root owns no page of its own (its second-level rows are the pages).
   * Landing on the root (a deep link, a stale pref, the first visit) shows
   * the named page instead, so the keep-alive set never mounts a second,
   * twin tree of it.
   */
  rendersAs?: string
  /** Extra aliases for the search box. */
  keywords: readonly string[]
}

/** Navigation model. Adding a panel = one row; the drawer picks it up. */
export const NAV: readonly NavEntry[] = [
  // M round: 运行实例管理 was renamed 插件与程序管理 and now also hosts the
  // former 插件管理 page content plus the former 关于 content (Home composes
  // the three sections into one page). The 'plugins' entry is GONE from the
  // nav — its old stored-order id is filtered out by the Sidebar's
  // orderIds memo (stored ids not in NAV simply don't render).
  // BQ13 round (2026-11-24): the family root owns no page of its own — the
  // second-level rows ARE the pages (BQ13-3 用户裁定「二级侧边栏每个项对应
  // 一个页面即可」), so the synthetic "{name}首页" row is dropped
  // (`noHome`) and landing on the root shows the 插件与程序 page instead
  // (`rendersAs`, the main roster + the community bucket live there).
  { id: 'runtime', labelKey: 'panel.runtime', icon: NAV_ICONS.runtime, group: 'other', noHome: true, rendersAs: 'runtimePlugins', keywords: ['plugin', 'program', 'runtime', 'instance', 'slot', 'port', '运行实例', '实例', '插件与程序', '程序', '社区', '社区插件', '第三方'] },
  // Web Search is a manifest-declared plugin panel (m04192: its web face
  // moved out of aek-web into the aek-websearch package SPA, served at
  // /ui/websearch) — the 首页 + 设置 rows now come from the plugin's
  // `aek.panels` declaration (host-aggregated, data-driven), never from this
  // static model.
  // m04192③: the Skill Manager followed the same path — its family root
  // (the local skill library home face), its `skillsSettings` row and the
  // rail extras (the 各个 agent group) are all manifest-declared now; the
  // extras publish over the extras-bridge postMessage channel
  // (./extras-bridge.ts) from inside the SPA.
  // Icon semantics live in `icon-registry.ts` (BB round): prompts → the
  // plain text block.
  { id: 'prompts', labelKey: 'panel.prompts', icon: NAV_ICONS.prompts, group: 'plugins', keywords: ['prompt', 'manager', '提示词'] },
  // Q round: every plugin with user-facing settings gets its own settings
  // page instead of one giant Settings page. The base "Settings" page was
  // renamed 基础设置. (Web Search's settings row is manifest-declared, see
  // above — it no longer lives in this static model.)
  // m04192③: the icon manager followed the same path — its family root
  // (the full compendium), the five icon-set sub-routes and its
  // `iconsSettings` row are manifest-declared in aek-icon-manager.
  // R2 round: the webui plugin rail contract — EVERY AEK plugin that has a
  // webui face owns a settings page on its family rail (the rail's synthetic
  // "{name}首页" row is the home page; this row is the settings page).
  { id: 'promptsSettings', labelKey: 'panel.promptsSettings', icon: NAV_ICONS.promptsSettings, group: 'plugins', subOf: 'prompts', keywords: ['prompt', 'settings', '设置'] },
  // BQ5 round: the style gallery now SHOWS the full shadcn/ui component set
  // served by the @cheezmil/aek-ui-gallery coraek plugin (the shadcn tab), so
  // the user ruled it belongs in the 插件 drawer, not 其他. It owns an
  // artSettings rail route, satisfying the plugins-group rail contract.
  { id: 'art', labelKey: 'panel.art', icon: NAV_ICONS.art, group: 'plugins', keywords: ['style', 'theme', 'skin', 'gallery', 'art', 'shadcn', 'shadcn/ui', '质感', '皮肤', '主题'] },
  { id: 'artSettings', labelKey: 'panel.artSettings', icon: NAV_ICONS.artSettings, group: 'plugins', subOf: 'art', keywords: ['style', 'settings', '设置'] },
  // BQ13 round (2026-11-24): 插件与程序管理 — one DIFFERENT-PAGE row per
  // second-level item (用户裁定「每个项对应一个页面即可」): 运行实例 and
  // 插件与程序 are each their own page (the former composed page + ANCHOR
  // tabs were split; the R2 anchor mechanism stays for 基础设置 / skills).
  // (The 关于 page owns no tabs: BQ11 round reduced it to the GitHub link +
  // a thank-you line, and deleted the 系统信息 section along with its
  // 'runtimeInfo' tab.)
  // Order: the family root lands on `runtimePlugins` (`rendersAs`), so that
  // row leads the rail; 运行实例 follows.
  { id: 'runtimePlugins', labelKey: 'panel.pluginsSection', icon: NAV_ICONS.plugins, group: 'other', subOf: 'runtime', keywords: ['plugin', 'program', '插件与程序', '社区', '社区插件'] },
  { id: 'runtimeRuntimes', labelKey: 'panel.runtimeSection', icon: NAV_ICONS.runtime, group: 'other', subOf: 'runtime', keywords: ['runtime', 'instance', '运行实例'] },
  // BQ33-FIX: the 基础设置 二级侧边栏 is a 定位式 (positioning) mode — every
  // sub-route carries an R2 `anchor` + `subOf: 'settings'`, so panelRenderIdOf
  // dedupes all of them into ONE live 'settings' tree (the full 9-group page).
  // Clicking a row stays on that single tree and only repositions it to its
  // section (Home's anchor scroll effect filters hidden keep-alive trees via
  // `offsetParent` and scrolls `instant` — the reliable path). The BQ14-3
  // "one different page per row" split is gone; the shared draft/toolbar/
  // restore engine still lives in the shell, never copied.
  { id: 'settingsSidebarFirst', labelKey: 'settings.group.sidebarFirst', icon: NAV_ICONS.settings, group: 'other', subOf: 'settings', anchor: 'sidebarFirst', keywords: ['sidebar', '侧栏'] },
  { id: 'settingsNavigation', labelKey: 'settings.group.navigation', icon: NAV_ICONS.settings, group: 'other', subOf: 'settings', anchor: 'navigation', keywords: ['navigation', '导航'] },
  { id: 'settingsGeneral', labelKey: 'settings.group.general', icon: NAV_ICONS.settings, group: 'other', subOf: 'settings', anchor: 'general', keywords: ['general', '通用'] },
  // 2026-12-15: the dedicated 快捷键 section of 基础设置 — every rebindable
  // hotkey (the main-window pop-up + the left-rail show/hide) lives under it.
  { id: 'settingsHotkeys', labelKey: 'settings.group.hotkeys', icon: NAV_ICONS.settings, group: 'other', subOf: 'settings', anchor: 'hotkeys', keywords: ['hotkey', 'shortcut', '快捷键', '快捷键设置'] },
  // 2026-11-19: the MOTION section of 基础设置 (the app-wide front-end
  // motion kill switch, `aek-home.disableMotion`).
  // BN round (m06297 ②): the former settingsAnimation panel is gone — its
  // animation-duration fields now live under this motion section, so its
  // keywords are folded in here (searching fade/transition/动画 still lands).
  { id: 'settingsMotion', labelKey: 'settings.group.motion', icon: NAV_ICONS.settings, group: 'other', subOf: 'settings', anchor: 'motion', keywords: ['motion', 'animation', 'fade', 'transition', '动态效果', '动画'] },
  { id: 'settingsAccess', labelKey: 'settings.group.access', icon: NAV_ICONS.settings, group: 'other', subOf: 'settings', anchor: 'access', keywords: ['access', 'lan', '访问设置'] },
  { id: 'settingsPermissions', labelKey: 'settings.group.permissions', icon: NAV_ICONS.settings, group: 'other', subOf: 'settings', anchor: 'permissions', keywords: ['permissions', '权限'] },
  { id: 'settingsDefaults', labelKey: 'settings.group.defaults', icon: NAV_ICONS.settings, group: 'other', subOf: 'settings', anchor: 'defaults', keywords: ['defaults', '默认值'] },
  // 2026-11-18 user ruling: the 关于 page carries ONLY the desktop version
  // number (no sections, no rosters) — with no sections to position, the
  // about family owns no anchor tabs and renders no rail.
  // BQ32-3: 基础设置（settings）不再 rendersAs:'settingsSidebarFirst'——旧写法把整页渲染
  // 收窄成「一级侧栏」单组，丢了 navigation/general/motion/test/access/permissions/
  // defaults 等大部分设置（用户报「基础设置几乎丢掉了大部分设置」）。去掉 rendersAs 后
  // panelRenderIdOf('settings') 回落 'settings' → Home 渲染全组（SETTINGS_PAGE_GROUPS
  // ['settings']）。BQ33-FIX: the 二级侧边栏 sub-routes are now R2 anchors (above)
  // deduped into this SAME 'settings' tree — clicking a row repositions the one
  // full page instead of switching to a separate page.
  { id: 'settings', labelKey: 'panel.settings', icon: NAV_ICONS.settings, group: 'other', noHome: true, anchor: 'top', keywords: ['preferences', 'options', 'sidebar', '基础设置', '设置'] },
  { id: 'about', labelKey: 'panel.about', icon: NAV_ICONS.about, group: 'other', keywords: ['version', 'info', 'entry', '关于'] },
]

/** Top-level rail rows only: `subOf` entries are family routes, never rail rows. */
export const NAV_TOP: readonly NavEntry[] = NAV.filter(entry => entry.subOf === undefined)

/** Every panel id, used to validate the stored last-sub pairs. */
export const NAV_IDS: readonly string[] = NAV.map(entry => entry.id)

/** @param id - a panel. @returns the top-level entries of its family (its routes). */
export function subEntriesOf(id: string): NavEntry[] {
  return NAV.filter(entry => entry.subOf === id)
}

/**
 * @param id - a panel id. @returns the family (plugin) that owns the panel:
 * the panel itself when it is a family root with routes, else the `subOf`
 * parent when the panel is a family route; undefined for plain panels.
 */
export function panelFamilyOf(id: PanelId): string | undefined {
  if (subEntriesOf(id).length > 0) return id
  // The panel itself is a family ROUTE: find the entry that carries its id
  // and answer with its parent. (Not `entry.subOf === id` — that would mean
  // "entries nested UNDER this panel", a direction that exists for no panel
  // today and hides the route's own family.)
  return NAV.find(entry => entry.id === id)?.subOf
}

/**
 * R2 round: which CONTENT TREE a panel id renders. An ANCHOR route
 * (`NavEntry.anchor`) does not own a page of its own — it renders the
 * family's page (the `subOf` root) positioned to its own section, so the
 * keep-alive mount set must merge it into the family. Every other id
 * answers itself.
 * @param id - a panel id.
 * @returns the panel id whose content tree is rendered for `id`.
 */
export function panelRenderIdOf(id: string): string {
  const entry = NAV.find(item => item.id === id)
  if (entry !== undefined && entry.anchor !== undefined && entry.subOf !== undefined) return entry.subOf
  // BQ13 round: a root that owns no page of its own (`rendersAs`) renders
  // the named page instead (one content tree, not a twin of it).
  if (entry !== undefined && entry.rendersAs !== undefined) return entry.rendersAs
  return id
}

/**
 * R2 round: the in-page position an ANCHOR route carries.
 * @param id - a panel id.
 * @returns the `data-nav-anchor` value to scroll to, or undefined for plain panels.
 */
export function panelAnchorOf(id: string): string | undefined {
  return NAV.find(item => item.id === id)?.anchor
}

/** The host preference holding the per-plugin third-level (now: route) memory. */
const LAST_SUB_KEY = PREF_KEYS.lastSub

/**
 * The five level-0 root-group keys (the 五恒显 root groups, in display
 * order — the same literal union as `NavTree.tsx`'s `NavGroup['key']`).
 * m11717: a root group carries its OWN last-visited entry memory —
 * re-expanding a collapsed root group jumps to the user's last entry
 * inside it, not the group home; only a never-opened group lands on
 * the home entry.
 */
export const ROOT_GROUP_KEYS = ['favorites', 'official', 'community', 'exclusive', 'other'] as const
export type RootGroupKey = (typeof ROOT_GROUP_KEYS)[number]

/** @param key - a candidate root-group key. @returns true when `key` names one of the five root groups. */
export function isRootGroupKey(key: string): key is RootGroupKey {
  return (ROOT_GROUP_KEYS as readonly string[]).includes(key)
}

/**
 * Z round: the per-plugin memory of the last visited route, stored as
 * `parent:child,parent:child` panel ids (`child === parent` means the
 * default "{name}首页" board). Shared by the main rail (a family row click
 * re-opens the remembered route) and the plugin's own side rail (visiting a
 * route records it). m11717: the PARENT may also be a root-group key (the
 * five 根组) — a root group remembers its last visited entry independently
 * of the family-level memory. `knownIds` (optional) is the caller's LIVE set
 * of every panel id (static ∪ manifest-declared); when passed, stored pairs
 * are validated against it instead of the static NAV_IDS, so declared
 * families (skills / websearch / icons / …) keep their memory too.
 */
/**
 * m11717 fix (whitelist drift): the pure read-side filter for stored lastSub
 * pairs. `knownIds` — when provided — is the caller's LIVE panel-id set (static
 * NAV ∪ manifest-declared panels); without it the static NAV_IDS stand in.
 * The static-only filter had silently dropped manifest-declared pairs (e.g.
 * `skills:skillsSettings`), so a collapsed group re-opened to its home
 * instead of the remembered entry. A pair survives when its parent is a known
 * panel or a root-group key, and its child is a known panel.
 */
export function isUsableLastSubPair(
  parent: PanelId | RootGroupKey,
  child: PanelId,
  knownIds?: readonly string[],
): boolean {
  const isKnownPanel = (id: string) => (knownIds !== undefined ? knownIds.includes(id) : NAV_IDS.includes(id))
  return (isKnownPanel(parent) || isRootGroupKey(parent)) && isKnownPanel(child)
}

export function useLastSubMemory(knownIds?: readonly string[]): {
  /** @returns the last visited route per family and per root group. */
  lastSub: ReadonlyMap<PanelId | RootGroupKey, PanelId>
  /** @param parent - the family or root group. @param child - the route just visited. */
  record: (parent: PanelId | RootGroupKey, child: PanelId) => void
} {
  const { prefs, set } = useSettings()
  const lastSub = useMemo(() => {
    const map = new Map<PanelId | RootGroupKey, PanelId>()
    if (typeof prefs[LAST_SUB_KEY] === 'string') {
      /**
       * m11717 fix (whitelist drift): validate the stored pairs against the
       * caller's LIVE panel-id set (static NAV ∪ manifest-declared panels) when
       * `knownIds` is provided, else the static NAV_IDS. The static-only filter
       * silently dropped manifest-declared pairs (e.g. `skills:skillsSettings`,
       * `official:skillsSettings`), so a collapsed group re-opened to its home
       * instead of the remembered entry — the memory that record() had written
       * was unreadable on the way back.
       */
      const known = knownIds ? new Set<string>(knownIds) : null
      const isKnownPanel = (id: string) => (known !== null ? known.has(id) : NAV_IDS.includes(id))
      for (const part of prefs[LAST_SUB_KEY].split(',')) {
        const at = part.lastIndexOf(':')
        if (at <= 0) continue
        const parent = part.slice(0, at) as PanelId | RootGroupKey
        const child = part.slice(at + 1) as PanelId
        if ((isKnownPanel(parent) || isRootGroupKey(parent)) && isKnownPanel(child)) map.set(parent, child)
      }
    }
    return map
  }, [prefs, knownIds])
  /**
   * m11717 fix (the lost-pair race): one entry click records TWICE back to
   * back (its family, then its root group — two `record` calls in the same
   * tick, before React re-renders). Each call used to serialize from the
   * memoized `lastSub` of the CURRENT render, so the second POST's value —
   * built from the same stale map — lacked the first pair, and the host's
   * single-key last-wins merge kept only the root-group pair: the
   * family-level memory was silently clobbered (repro: click 设置 under
   * Skill Manager → the pref file got `official:skillsSettings` but lost
   * `skills:skillsSettings`). A ref every record() updates keeps each POST
   * a strict superset of the previous one; the effect re-syncs the ref
   * whenever the host-answered map changes (optimistic merges included).
   */
  const mapRef = useRef(lastSub)
  useEffect(() => {
    mapRef.current = lastSub
  }, [lastSub])
  const record = useCallback((parent: PanelId | RootGroupKey, child: PanelId): void => {
    const next = new Map(mapRef.current)
    next.set(parent, child)
    mapRef.current = next
    set(LAST_SUB_KEY, [...next.entries()].map(([parentId, childId]) => `${parentId}:${childId}`).join(','))
  }, [set])
  return { lastSub, record }
}

/**
 * A round: host preferences of the per-plugin route rail interactions. The
 * list-valued keys hold comma-separated FAMILY ids (the row owning plugin
 * routes — the static families: `skills` / `prompts` / `icons`; the
 * manifest-declared plugin families (websearch, quick-prompt, …) carry
 * their routes in their own SPA).
 */

/** @param raw - the raw pref value. @returns the stored comma list ("" when unset). */
export function parseCommaList(raw: unknown): string {
  return typeof raw === 'string' ? raw : ''
}

/**
 * Toggle one family id inside a comma-separated list (pure — spec-able).
 * @param list - the stored comma list, "" allowed.
 * @param id - the family to add or remove.
 * @returns the next list.
 */
export function toggleInCommaList(list: string, id: string): string {
  const items = list.length === 0 ? [] : list.split(',').filter(Boolean)
  const next = items.includes(id) ? items.filter(item => item !== id) : [...items, id]
  return next.join(',')
}
