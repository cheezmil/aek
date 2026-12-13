/**
 * Bilingual copy for the web-search SPA.
 *
 * The dictionaries are a VERBATIM fragment of the host console dictionary
 * (apps/aek-web/src/i18n.tsx, ZH :22-685 / EN :686-1338): every key the
 * panel + settings page + shared widgets resolve lives here, and the
 * CJK/Latin spacing rule (`spaceMixed`) mirrors the host's single source —
 * keep both in lockstep when a key changes on either side.
 *
 * The locale itself is NEVER stored in localStorage (C11): it is read from
 * the host preferences store (`aek-home.locale`) through PrefProvider, so
 * the panel always speaks the console's language.
 *
 * @module @cheezmil/aek-websearch/web/src/i18n
 */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { usePref, oneOf } from './preferences.tsx'

/** The two locales the console supports. */
export type Locale = 'zh-CN' | 'en-US'

/** Every locale, for the settings control. */
const LOCALES = ['zh-CN', 'en-US'] as const

/** Simplified Chinese copy. Also the fallback for missing keys. */
const ZH: Record<string, string | undefined> = {
  'nav.clear': '清除搜索',
  'common.loading': '读取中…',
  'common.enabled': '已启用',
  'common.disabled': '已停用',
  'common.hours': '小时',
  'common.days': '天',
  'websearch.loading': '正在读取宿主配置…',
  'websearch.empty': '宿主没有报告任何提供商',
  'websearch.error': '操作失败：{message}',
  'websearch.disabled': '这一页由 aek-websearch 插件提供，插件已在「插件管理」里停用。重新打开插件即可继续管理提供商与密钥',
  'websearch.col.enabled': '启用',
  'websearch.pool': '已配置密钥池',
  'websearch.noPool': '无密钥池文件',
  'websearch.config': '配置文件',
  'websearch.manageKeys': '管理密钥',
  'keys.title': '密钥管理',
  'keys.subtitle': '批量导入、显示 / 复制、停用原因、回收站；列表默认打码，明文只在用户主动点击时取回。',
  'keys.add': '添加',
  'keys.edit': '修改',
  'keys.save': '保存',
  'keys.cancel': '取消',
  'keys.delete': '删除',
  'keys.enable': '启用',
  'keys.disable': '停用',
  'keys.editPlaceholder': '输入替换后的 API key',
  'keys.empty': '该提供商还没有密钥',
  'keys.failures': '{n} 次失败',
  'keys.loading': '正在读取密钥池…',
  'keys.show': '显示明文',
  'keys.hide': '隐藏明文',
  'keys.note': '密钥保存在宿主的加密池中（SQLCipher）。列表只返回掩码标签与行 id；「显示全部」「显示」「复制」都走独立的 reveal 通道，只有用户主动点击才取回明文，任何列表接口都不会回传明文。删除是软删除，密钥移进同库的回收站，超过保留天数才永久删除。',
  'keys.error': '密钥操作失败：{message}',
  'common.copy': '复制',
  'settings.group.websearch': 'Web Search',
  'settings.keyRetentionDays': '密钥回收站保留天数',
  'settings.keyRetentionDaysHint': '超过天数后自动永久删除',
  'settings.websearchNoRanking': '不进行任何排行分类',
  'settings.websearchNoRankingHint': '开启后 Web Search 页只显示扁平的提供商列表：不拉取、不显示、也不后台更新榜单（没有档位分组、没有名次编号、没有「后台更新中」提示）。随时可以关掉恢复。',
  'settings.websearchRankingTtl': '排行榜刷新间隔',
  'settings.websearchRankingTtlHint': '距上次成功拉取超过该间隔才会重新请求榜单；点侧边栏的刷新图标可立即强制刷新。',
  'websearch.search': '搜索提供商与密钥…',
  'keys.batchPlaceholder': '每行一个 API key，粘贴多行即可批量导入',
  'keys.showAll': '显示全部密钥',
  'keys.hideAll': '隐藏全部密钥',
  'keys.copy': '复制密钥',
  'keys.deleteConfirmTitle': '确认删除密钥',
  'keys.deleteConfirmText': '删除后密钥会进入回收站，{days} 天后自动永久删除。',
  'keys.recycle': '密钥回收站',
  'keys.restore': '恢复',
  'keys.purge': '永久删除',
  'keys.purgeAt': '将于 {date} 自动永久删除',
  'keys.reason.manual': '用户手动停用',
  'keys.reason.balance': 'Key 余额不足（402/432 自动停用）',
  'keys.reason.invalid': 'Key 无效或权限不足（401/403 自动停用）',
  'keys.reason.auto': '宿主自动停用（旧记录未记原因）',
  'keys.addMany': '批量添加',
  'keys.batchCount': '识别到 {n} 个密钥',
  'keys.deleteConfirmOk': '确认删除',
  'keys.deleteConfirmCancel': '取消',
  'keys.deleteTarget': '将被删除：{masked}',
  'keys.deleteManyTitle': '确认批量删除密钥',
  'keys.deleteManyText': '将在数据库中比对以下密钥，匹配到的会移入回收站，{days} 天后自动永久删除；不存在的将被忽略。',
  'keys.deleteManyMore': '等 {n} 个',
  'keys.recycleEmpty': '回收站是空的',
  'keys.recycleHint': '软删除的密钥在保留期内可恢复，超期由宿主自动永久删除。',
  'keys.deletedAt': '删除于 {date}',
  'keys.purgeConfirm': '确认永久删除这条密钥？此操作不可恢复。',
  'keys.noMatch': '没有匹配的密钥',
  'websearch.noMatch': '没有匹配的提供商',
  'websearch.filter.title': '显示分类',
  'websearch.filter.show': '显示筛选',
  'websearch.filter.hide': '隐藏筛选',
  'websearch.filter.primary': '一级（必选，互斥）',
  'websearch.filter.secondary': '二级（可多选）',
  'websearch.filter.freeYes': '有免费额度',
  'websearch.filter.freeNo': '无免费额度',
  'websearch.filter.phone': '绑手机号',
  'websearch.filter.card': '绑信用卡',
  'websearch.filter.reset': '清除二级',
  'websearch.filter.requiresHint': '二级可多选，符合任一条件即显示；注册要求未核实的提供商不会命中二级筛选。',
  'websearch.filter.freeNoHint': '「无免费额度」也包含尚未核实免费额度的提供商。',
  'websearch.filter.unknown': '未标注',
  'websearch.filter.unknownNote': '注册要求未核实',
  'websearch.ranking.failed': '排名数据拉取失败，暂不显示榜单：{reason}',
  'websearch.ranking.stale': '排名数据暂不可用（{reason}），显示的是缓存榜单（更新于 {date}）；网络恢复后点侧边栏刷新。',
  'websearch.ranking.updating': '后台更新中，当前显示缓存榜单（更新于 {date}）',
  'websearch.ranking.refreshFailed': '后台更新失败（{reason}），当前显示缓存榜单（更新于 {date}）；稍后自动重试，点侧边栏刷新图标可立即强制刷新。',
  'websearch.ranking.reason.timeout': '请求超时',
  'websearch.ranking.reason.http-error': '服务端返回错误',
  'websearch.ranking.reason.invalid-json': '响应不是合法 JSON',
  'websearch.ranking.reason.invalid-schema': '数据格式不符',
  'websearch.ranking.reason.network-error': '网络不可达',
  'websearch.ranking.rank': '{n}',
  'websearch.ranking.groupCount': '{n} 家',
  'websearch.ranking.tierEmpty': '暂无提供商',
  'websearch.ranking.empty': '没有符合筛选条件的提供商','websearch.back': '返回',
  'websearch.title': 'Web Search',
  'websearch.subtitle': '提供商与密钥池管理',
  'websearch.refresh': '刷新',
  'websearch.stat.providers': '提供商',
  'websearch.stat.keys': '密钥',
  'websearch.stat.enabled': '已启用',
  'websearch.stat.status': '状态',
  'websearch.status.healthy': '正常',
  'websearch.status.stale': '缓存中',
  'websearch.status.refreshFailed': '更新失败',
  'websearch.status.failed': '拉取失败',
  'websearch.status.flat': '扁平列表',
  'websearch.status.disabled': '已停用',
  'websearch.status.loading': '读取中',
  'websearch.pool.parked': '停用 {n}',
  'websearch.pool.parkedTip': '{n} 个密钥被上游自动停用（不可用）',
  'websearch.pool.attention': '有密钥已不可用',
  'websearch.pool.attentionDesc': '共 {n} 个密钥被上游自动停用：余额不足 {balance} 个，无效或权限不足 {invalid} 个。它们当前无法用于搜索，确认额度恢复或更换密钥后再重新启用。',

}

/** English (US) copy. */
const EN: Record<string, string | undefined> = {
  'nav.clear': 'Clear search',
  'common.loading': 'Loading…',
  'common.enabled': 'Enabled',
  'common.disabled': 'Disabled',
  'common.hours': 'hours',
  'common.days': 'days',
  'websearch.loading': 'Reading host configuration…',
  'websearch.empty': 'The host reported no providers',
  'websearch.error': 'Operation failed: {message}',
  'websearch.disabled': 'This page is served by the aek-websearch plugin, which is switched off in Plugin manager. Turn the plugin back on to manage providers and keys',
  'websearch.col.enabled': 'On',
  'websearch.pool': 'Key pool configured',
  'websearch.noPool': 'No key pool file',
  'websearch.config': 'Config file',
  'websearch.manageKeys': 'Manage keys',
  'keys.title': 'API keys',
  'keys.subtitle': 'Bulk import, reveal / copy, disable reasons and the recycle bin. Rows stay masked; literals are fetched only on an explicit click.',
  'keys.add': 'Add',
  'keys.edit': 'Edit',
  'keys.save': 'Save',
  'keys.cancel': 'Cancel',
  'keys.delete': 'Delete',
  'keys.enable': 'Enable',
  'keys.disable': 'Disable',
  'keys.editPlaceholder': 'Replacement API key',
  'keys.empty': 'No keys for this provider yet',
  'keys.failures': '{n} failures',
  'keys.loading': 'Reading key pool…',
  'keys.show': 'Show key',
  'keys.hide': 'Hide key',
  'keys.note': 'Keys live in the host SQLCipher-encrypted pool. Listing returns masked tags and row ids only; "reveal all", "show" and "copy" all use the separate reveal channel, triggered only by your click. Deletion is a soft delete into the same database; rows are permanently removed after the retention window.',
  'keys.error': 'Key operation failed: {message}',
  'common.copy': 'Copy',
  'settings.group.websearch': 'Web Search',
  'settings.keyRetentionDays': 'Key recycle bin retention (days)',
  'settings.keyRetentionDaysHint': 'Keys are permanently deleted after this many days',
  'settings.websearchNoRanking': 'Disable all ranking classification',
  'settings.websearchNoRankingHint': 'When on, the Web Search page shows a flat provider list: the ranking is never fetched, displayed, or updated in the background (no tier groups, no rank numbers, no "updating in the background" notice). Turn it off any time to restore the board.',
  'settings.websearchRankingTtl': 'Ranking refresh interval',
  'settings.websearchRankingTtlHint': 'The board is only re-fetched once this many hours have passed since the last successful fetch. The sidebar refresh button forces one immediately.',
  'websearch.search': 'Search providers and keys…',
  'keys.batchPlaceholder': 'One API key per line — paste several lines to import in bulk',
  'keys.showAll': 'Reveal all keys',
  'keys.hideAll': 'Hide all keys',
  'keys.copy': 'Copy key',
  'keys.deleteConfirmTitle': 'Confirm key deletion',
  'keys.deleteConfirmText': 'The key moves to the recycle bin and is permanently deleted after {days} days.',
  'keys.recycle': 'Key recycle bin',
  'keys.restore': 'Restore',
  'keys.purge': 'Delete permanently',
  'keys.purgeAt': 'Automatically purged on {date}',
  'keys.reason.manual': 'Disabled manually',
  'keys.reason.balance': 'Insufficient balance (402/432 auto-disable)',
  'keys.reason.invalid': 'Invalid key or permission (401/403 auto-disable)',
  'keys.reason.auto': 'Auto-disabled by the host (older record, cause unknown)',
  'keys.addMany': 'Add in bulk',
  'keys.batchCount': '{n} keys detected',
  'keys.deleteConfirmOk': 'Delete',
  'keys.deleteConfirmCancel': 'Cancel',
  'keys.deleteTarget': 'To delete: {masked}',
  'keys.deleteManyTitle': 'Confirm bulk key deletion',
  'keys.deleteManyText': 'The keys below are compared against the pool; matches move to the recycle bin and are permanently deleted after {days} days. Keys that are not in the pool are ignored.',
  'keys.deleteManyMore': 'and {n} more',
  'keys.recycleEmpty': 'Recycle bin is empty',
  'keys.recycleHint': 'Soft-deleted keys can be restored within the retention window; the host purges them afterwards.',
  'keys.deletedAt': 'Deleted {date}',
  'keys.purgeConfirm': 'Permanently delete this key? This cannot be undone.',
  'keys.noMatch': 'No matching keys',
  'websearch.noMatch': 'No matching providers',
  'websearch.filter.title': 'Display filters',
  'websearch.filter.show': 'Show filters',
  'websearch.filter.hide': 'Hide filters',
  'websearch.filter.primary': 'Level 1 (required, exclusive)',
  'websearch.filter.secondary': 'Level 2 (multi-select)',
  'websearch.filter.freeYes': 'Has free tier',
  'websearch.filter.freeNo': 'No free tier',
  'websearch.filter.phone': 'Phone required',
  'websearch.filter.card': 'Card required',
  'websearch.filter.reset': 'Clear level 2',
  'websearch.filter.requiresHint': 'Level 2 is a multi-select: any matched requirement is enough. Providers with unverified signup requirements never match a level-2 filter.',
  'websearch.filter.freeNoHint': '"No free tier" also includes providers whose free tier has not been verified.',
  'websearch.filter.unknown': 'Unverified',
  'websearch.filter.unknownNote': 'Signup requirements not verified',
  'websearch.ranking.failed': 'Ranking data unavailable — the grouped board is not shown: {reason}',
  'websearch.ranking.stale': 'Ranking data is currently unavailable ({reason}); showing the cached board (updated {date}). Refresh from the sidebar once the network recovers.',
  'websearch.ranking.updating': 'Updating in the background — showing the cached board (updated {date})',
  'websearch.ranking.refreshFailed': 'Background refresh failed ({reason}); showing the cached board (updated {date}). It retries automatically later, or force it from the sidebar refresh icon.',
  'websearch.ranking.reason.timeout': 'the request timed out',
  'websearch.ranking.reason.http-error': 'the server returned an error',
  'websearch.ranking.reason.invalid-json': 'the response is not valid JSON',
  'websearch.ranking.reason.invalid-schema': 'the data schema is invalid',
  'websearch.ranking.reason.network-error': 'the network was unreachable',
  'websearch.ranking.rank': '{n}',
  'websearch.ranking.groupCount': '{n} providers',
  'websearch.ranking.tierEmpty': 'No providers',
  'websearch.ranking.empty': 'No providers match these filters','websearch.back': 'Back',
  'websearch.title': 'Web Search',
  'websearch.subtitle': 'Providers & key pools',
  'websearch.refresh': 'Refresh',
  'websearch.stat.providers': 'Providers',
  'websearch.stat.keys': 'Keys',
  'websearch.stat.enabled': 'Enabled',
  'websearch.stat.status': 'Status',
  'websearch.status.healthy': 'Healthy',
  'websearch.status.stale': 'Cached',
  'websearch.status.refreshFailed': 'Refresh failed',
  'websearch.status.failed': 'Fetch failed',
  'websearch.status.flat': 'Flat list',
  'websearch.status.disabled': 'Disabled',
  'websearch.status.loading': 'Loading',
  'websearch.pool.parked': '{n} parked',
  'websearch.pool.parkedTip': '{n} key(s) auto-disabled by the upstream (unusable)',
  'websearch.pool.attention': 'Some keys are unusable',
  'websearch.pool.attentionDesc': '{n} key(s) auto-disabled by the upstream: {balance} with insufficient balance, {invalid} invalid or lacking permission. They cannot be used for search right now; re-enable them only after the quota is restored or the keys are replaced.',

}

/** The full dictionary per locale. */
const DICTS: Record<Locale, Record<string, string | undefined>> = {
  'zh-CN': ZH,
  'en-US': EN,
}

/**
 * Add a thin space between CJK and Latin runs at word boundaries, matching
 * the host console (apps/aek-web/src/i18n.tsx `spaceMixed`).
 */
export function spaceMixed(text: string): string {
  const CJK = '\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff'
  return text
    .replace(new RegExp('([' + CJK + '])([A-Za-z0-9])', 'g'), '$1 $2')
    .replace(new RegExp('([A-Za-z0-9])([' + CJK + '])', 'g'), '$1 $2')
}

/** The locale key in the host preferences store. */
const LOCALE_KEY = 'aek-home.locale'

/** Values available through {@link useI18n}. */
export interface I18nValue {
  /** The active locale. */
  readonly locale: Locale
  /** Resolve one key (spaceMixed applied). */
  t: (key: string) => string
  /** Resolve one key, substituting `{name}` placeholders. */
  tf: (key: string, values?: Readonly<Record<string, string | number>>) => string
}

const I18nContext = createContext<I18nValue | undefined>(undefined)

/**
 * Provide bilingual copy. The locale lives in the host preferences store
 * (shared with the console; the SPA never keeps its own copy).
 * @param props.children - the SPA tree.
 */
export function I18nProvider({ children }: { children: ReactNode }): ReactNode {
  // The mount-time snapshot of the host pref — the SPA's locale source of
  // record until the host pushes a live switch (below).
  const [prefLocale] = usePref<Locale>(LOCALE_KEY, 'zh-CN', oneOf(LOCALES))
  // Host → SPA locale broadcast (apps/aek-web/src/locale-bridge.ts): a
  // mid-session host language switch posts `aek-host-locale` into every
  // registered console iframe; the pushed value overrides the mount
  // snapshot so the panel follows the console language live.
  const [hostLocale, setHostLocale] = useState<Locale | null>(null)
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const data = event.data as { type?: unknown; locale?: unknown } | null
      if (data === null || typeof data !== 'object') return
      if (data.type !== 'aek-host-locale') return
      if (data.locale === 'zh-CN' || data.locale === 'en-US') setHostLocale(data.locale)
    }
    window.addEventListener('message', onMessage)
    return () => { window.removeEventListener('message', onMessage) }
  }, [])
  const locale = hostLocale ?? prefLocale
  const value = useMemo<I18nValue>(() => {
    const t = (key: string): string => spaceMixed(DICTS[locale][key] ?? ZH[key] ?? key)
    const tf = (key: string, values?: Readonly<Record<string, string | number>>): string =>
      t(key).replace(/{([a-zA-Z0-9_]+)}/g, (m, name) =>
        values !== undefined && values[name] !== undefined ? String(values[name]) : m,
      )
    return { locale, t, tf }
  }, [locale])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

/**
 * Read the current i18n values.
 * @throws when used outside {@link I18nProvider}.
 */
export function useI18n(): I18nValue {
  const value = useContext(I18nContext)
  if (value === undefined) throw new Error('useI18n must be used inside I18nProvider')
  return value
}
