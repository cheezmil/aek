/**
 * Zero-dependency i18n for the AEK console.
 *
 * Two flat dictionaries (zh-CN / en-US), a React context and a host-persisted
 * preference (C11: the locale itself is stored under `<AEK_HOME>/preferences/`,
 * never in localStorage). Deliberately no i18n library: the frontend stack
 * gate (FF round) allows React + Vite + TS + Tailwind v4 + shadcn/ui.
 *
 * @module @cheezmil/aek-web/src/i18n
 */
import { createContext, useContext, useEffect } from 'react'
import type { ReactNode } from 'react'
import { oneOf, PREF_KEYS, usePref } from './preferences.tsx'
import { publishHostLocale } from './locale-bridge.ts'

/** Supported display languages. */
export const LOCALES = ['zh-CN', 'en-US'] as const

/** One supported display language. */
export type Locale = typeof LOCALES[number]

/** Simplified Chinese copy. Also the fallback for missing keys. */
const ZH: Record<string, string | undefined> = {
  'nav.searchAria': '搜索侧边栏板块',
  'nav.noMatch': '没有匹配的板块',
  'nav.clear': '清除搜索',
  'nav.labelsToggle': '隐藏 / 显示文字',
  'nav.railExpand': '展开二级侧栏',
  'nav.railCollapse': '收起二级侧栏',
  'nav.pluginSearch': '搜索子板块…',
  'brand.expand': '点击展开菜单栏',
  'brand.collapse': '点击收起菜单栏',
  'brand.pinOpen': '点击固定展开菜单栏',
  'titlebar.minimize': '最小化',
  'titlebar.maximize': '最大化',
  'titlebar.restore': '还原',
  'titlebar.close': '关闭',
  'footer.language': '点击切换显示语言',
  'footer.github': '点击打开 GitHub 仓库',
  'footer.theme.toDark': '点击切换到深色',
  'footer.theme.toAuto': '点击切换到跟随系统',
  'footer.theme.toLight': '点击切换到浅色',
  'panel.runtime': '插件与程序管理',
  'panel.runtimeSection': '运行实例',
  'panel.pluginsSection': '插件与程序',
  // BQ11 round (2026-11-24): 'panel.infoSection' was deleted with the 系统信息
  // section of the composed runtime page — it is now a dead key.
  'runtimes.hint.posix': '运行时按 0、1、2 编号：runtime0 = 宿主共享运行时（本 webui 所在进程）；其余为独立容器（一个容器进程可驻多个插件）。宿主内存为进程实测值（RSS / 堆）；容器内插件读数为所在容器的整进程实测值；宿主内插件与宿主共用同一个进程（单一 V8 堆），Node.js 没有模块级内存账本，测不出每个宿主内插件各占多少——我们不编造数字，所以宿主内插件的读数是宿主进程的实测值；想看某个插件的精确占用，把它移到专属运行时（独立容器 = 它整进程的实测值）。RSS（Resident Set Size，常驻集大小）= 进程当前实际驻留的物理内存页，不含交换区。',
  'runtimes.hint.win32': '运行时按 0、1、2 编号：runtime0 = 宿主共享运行时（本控制台所在进程）；其余为独立容器（一个容器进程可驻多个插件）。宿主内存为进程实测值（工作集 / 堆）；容器内插件读数为所在容器的整进程实测值；宿主内插件与宿主共用同一个进程（单一 V8 堆），Node.js 没有模块级内存账本，测不出每个宿主内插件各占多少——我们不编造数字，所以宿主内插件的读数是宿主进程的实测值；想看某个插件的精确占用，把它移到专属运行时（独立容器 = 它整进程的实测值）。工作集（Working Set）= 进程当前驻留的物理内存页总量，不含页面文件。',
  'runtimes.state.running': '运行中',
  'runtimes.state.stopped': '已停止',
  'runtimes.memTerm.posix': 'RSS',
  'runtimes.memTerm.win32': '工作集',
  'runtimes.memHeap': '堆',
  'runtimes.memOccupied': '占用的运行内存',
  'runtimes.add': '新增运行时',
  'runtimes.addNamePlaceholder': '运行时名称（留空 = 自动编号 runtime{n}）',
  'runtimes.remove': '删除',
  'runtimes.removeConfirmInline': '删除后，其内的插件将回到宿主共享运行时（runtime0）。确认删除？',
  'runtimes.confirmOk': '确认',
  'runtimes.confirmCancel': '取消',
  'runtimes.rename': '重命名',
  'runtimes.empty': '暂无独立容器——在下方输入名称（留空 = 自动编号）新建一个',
  // BQ11 round (2026-11-24): the 插件 bucket is the OFFICIAL set; a new
  // 社区插件 bucket holds third-party coraek plugins (packages/aek/
  // community-coraek-plugins, currently empty); 给其他软件的插件 → 给其他
  // 软件的入口 (aek-icon-manager was wrongly filed here, it is a coraek
  // plugin, not an entry point for other software).
  'plugins.bucket.plugins': '官方插件',
  'plugins.bucket.public': '公开库',
  'plugins.bucket.base': '宿主身份',
  'plugins.bucket.extensions': '给其他软件的入口',
  'plugins.bucket.community': '社区插件',
  // 2026-12-04 (m06123 三分): the A2 (个人独享的插件，不对外公开) audience class.
  'plugins.bucket.exclusive': '独享插件',
  // BQ11 round: how the RUNNING host itself was installed (auto-detected on
  // the host, shown as a chip on every roster row).
  'plugins.origin.dev': '本地 dev',
  'plugins.origin.built': '本地 build',
  'plugins.origin.global': 'pnpm 全局',
  'plugins.origin.dev.tip': '运行自主 git 工作树（work 树，next 槽开发中）',
  'plugins.origin.built.tip': '运行自钉发版 tag 的 release 树（本地构建，current 槽收口）',
  'plugins.origin.global.tip': '通过 pnpm 全局安装（无仓库 checkout）',
  'plugins.runtime.lineHost': '宿主共享（runtime0）· 读数为宿主进程实测值',
  'plugins.runtime.lineIsolated': '独立容器 · runtime{n}',
  'plugins.runtime.picker': '选择运行时',
  'plugins.runtime.pickerSearch': '搜索运行时',
  'plugins.runtime.pickerBusy': '移动中…',
  'plugins.runtime.memSharedHost': '宿主共享',
  'plugins.runtime.memSharedContainer': '共享容器',
  'plugins.runtime.memOwnContainer': '独立容器',
  'plugins.runtime.memHostTip': '本插件与其他 {n} 个宿主内插件共用宿主同一个 Node 进程（单一 V8 堆）。Node.js 没有模块级内存账本，无法精确测出每个宿主内插件各占多少——我们绝不编造数字，所以该读数是宿主进程的实测值（全体宿主内插件共用）。想看这个插件自己的精确占用：点「选择运行时」→「新建专属运行时」，它有了独立容器进程后，读数就是该容器进程的实测值。',
  'plugins.runtime.memContainerTip': '本容器由 {n} 个插件共用：{names}。读数为容器整进程的实测值，不按插件拆分；想看单个插件的精确占用，把它移到专属运行时。',
  'plugins.runtime.carveOut': '新建专属运行时（自动编号）',
  'plugins.runtime.moved': '已将 {name} 移入 {runtime}',
  'plugins.ops.title': '操作进度',
  'plugins.ops.state.running': '进行中',
  'plugins.ops.state.done': '已完成',
  'plugins.ops.state.failed': '失败',
  'plugins.ops.pendingHostRestart': '等待后端重启后生效',
  'plugins.ops.restartNow': '立即重启后端',
  'plugins.ops.restarted': '已请求重启后端（{title} 将在重启后完成）',
  'plugins.ops.remove': '剔除',
  'plugins.ops.clearAll': '清空',
  'panel.settings': '基础设置',
  // V6.7: icon-set sub-routes (rail rows). The manifest-supplied `meta.name`
  // is rendered in the page header; these keys only label the rail row itself.
  // R2 round: the settings page of the three remaining webui plugins
  // (the rail's contract: every webui plugin owns 首页 + 设置页 — BQ11
  // round: coraek plugins only, a `noHome` family such as the icon
  // manager (a plain CLI package) skips the synthetic 首页 row).
  /* m03804: the 本地技能中心 + 备份 flat rail rows were deleted; the local
     skill library now renders on the Skill Manager family home face. */
  'panel.promptsSettings': 'Prompt 设置',
  // BO round (m07690 item 7): the style gallery family.
  'panel.art': '风格画廊',
  'panel.artSettings': '风格画廊设置',
  // BP round ⑪: the four new stage tabs (overlays / feedback / navigation /
  // layout) + their self-drawn panel copy (P16: theme tokens drive re-skin).
  // BO round ⑫: the three new stage tabs — data-viz (charts), form
  // composition (forms), and data-table patterns (tables). All widgets are
  // self-drawn with plain theme tokens (P16) so the skin table drives them.
  // BO round ⑪: the favorites-group CRUD surface (groups are add / rename /
  // delete / read; items are assignable to, and removable from, any group).
  'panel.about': '关于',
  // BQ13 round (2026-11-24): the 社区插件管理 page and its 3 keys were
  // deleted with it — the community BUCKET (plugins.bucket.community, kept)
  // now renders inside the 插件与程序 roster instead.
  // BQ11 round (2026-11-24): the About page carries ONLY the GitHub link and
  // this thank-you line (the version row and everything before it is gone).
  'panel.about.thanks': '感谢使用',

  'common.loading': '读取中…',
  'common.enabled': '已启用',
  'common.disabled': '已停用',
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
  'settings.hover': '指针移动到侧边栏自动展开',
  'settings.hoverHint': '勾选后，侧边栏处于收起状态时，把指针移到上面会临时展开；移出后恢复。',
  'settings.logoToggle': '点击 logo 展开或收起左侧侧栏',
  'settings.logoToggleHint': '勾选后，点击侧边栏顶部的 logo 会立即展开或收起侧栏；取消勾选后 logo 不再响应点击。默认开启。',
  'setup.subtitle': '检查、安装运行 AEK 所需的组件',
  'setup.section.runtime': '运行环境',
  'setup.section.components': 'AEK 组件（必装自动安装，可选项勾选后安装）',
  'setup.section.base': '基础环境与必装组件（自动安装）',
  'setup.autoInstalling': '正在自动安装基础环境与必装组件…',
  'setup.baseReady': '基础环境与必装组件已就绪',
  'setup.nodeMissing': '未检测到 Node.js。请先安装 Node.js 20+（https://nodejs.org），然后重新打开 AEK。',
  'setup.copyLog': '复制日志',
  'setup.agentHelp': '安装出错？复制上面的日志，并把下面这份 AEK 系统 skill 的绝对路径给你的 Agent——自检、安装、排障步骤都写在 skill 里。',
  'setup.continue': '进入 webui',
  'setup.allReady': '基础环境与必装组件已就绪，进入 webui 后可继续管理可选组件。',
  'setup.noShell': '此页只在 AEK 桌面壳中可用；请在系统里打开 AEK.app。',
  'setup.required': '必装',
  'setup.requiredNote': '必装：AEK 系统依赖 aekpm / aeksm 维持运行，不可关闭',
  'setup.skillPathLabel': 'AEK 系统 skill（自检 / 安装 / 排障）',
  'setup.listToggle': '展开 / 收起组件列表',
  'about.shellInstall.node': 'Node.js（必需）',
  'about.shellInstall.pkgMgr': '包管理器 pnpm（必需）',
  'about.shellInstall.cli': 'AEK 宿主 aek',
  'about.shellInstall.prompt': '提示词管理 aekpm',
  'about.shellInstall.websearch': 'Web 搜索 aekws',
  'about.shellInstall.skill': '技能管理 aeksm',
  'about.shellInstall.missing': '未检测到',
  'about.shellInstall.selectAll': '全选',
  'about.shellInstall.installSelected': '安装所选',
  'about.shellInstall.pending': '正在安装…',
  'about.shellInstall.done': '安装完成（{tool}）',
  'about.shellInstall.failed': '安装失败（{tool}），输出见下',
  'about.shellInstall.backendUp': 'AEK 后端在运行',
  'about.shellInstall.backendDown': 'AEK 后端未响应',
  'setup.listSummary': '共 {total} 个组件，{n} 个未安装',
  'setup.listAllInstalled': '全部 {total} 个组件已安装',
  'about.class.a1': 'A1',
  'about.class.a2': 'A2',
  'about.class.a1.tip': 'A1 = 可公开发布：将来发布到互联网给全球使用',
  'about.class.a2.tip': 'A2 = 个人独享的插件，不对外公开：排除出所有发布路径',
  // 2026-12-04 (m06123): only an Electron-only plugin (aek.hosts electron:true
  // webui:false) shows a host mark; webui / dual-host plugins show none.
  'about.hosts.electronOnly': 'Electron',
  'about.hosts.electronOnly.tip': '只能在 Electron 中使用',
  'about.loading': '正在读取插件清单…',
  'about.error': '清单读取失败：{message}',
  'runtime.current': '当前实例',
  'runtime.aek': 'AEK',
  'runtime.next': 'AEK Next',
  'runtime.running': '运行中',
  'runtime.stopped': '未运行',
  'runtime.web': '后端服务',
  'runtime.shell': '桌面窗口',
  'runtime.kind.dev': '开发版',
  'runtime.kind.prod': '打包版',
  'runtime.error': '操作失败：{message}',
  /* BG round: the skill-manager panel (shenysun dashboard re-architecture). */
  /* BH round: the five views (xingkongliang IA re-voiced for aeksm). */



  'panel.prompts': 'Prompt Manager',
  // 2026-12-04 (m06123 三分): the 官方 / 社区 / 独享 split replaces the flat
  // 插件 drawer label; 其他 (host programs) is unchanged.
  'nav.group.official': '官方插件',
  'nav.group.community': '社区插件',
  'nav.group.other': '其他',
  'nav.group.favorites': '收藏项',
  'nav.group.exclusive': '独享插件',
  'nav.favorite': '收藏此条目',
  'nav.unfavorite': '取消收藏',
  'nav.refresh': '刷新该页面',
  /*
   * 铁律 (2026-12-09 m05137): a family group's HOME entry is ALWAYS labelled
   * exactly 「首页」(2 chars) — never the family's own name, so an entry never
   * repeats its group's label. Likewise a family's SETTINGS entry is ALWAYS
   * 「设置」(2 chars). Enforced by the `navLabels` build gate (scripts/aek/
   * verify-build-rules.mjs) + apps/aek-web/src/nav-labels.spec.ts.
   */
  'nav.home': '首页',
  'nav.settings': '设置',
  'nav.resizeHint': '拖动调整侧栏宽度，双击恢复默认',
  'nav.dragHint': '按住拖动可调整组内顺序（自动保存）',
  'nav.expand': '展开分组',
  'nav.collapse': '收起分组',
  'common.copy': '复制',
  'common.noMatch': '没有匹配的内容',
  'runtime.endpoint.web': 'webui',
  'runtime.endpoint.cdp': 'desktop cdp url',
  'runtime.endpoint.openHint': '点击在系统默认浏览器中打开',
  'runtime.restartAll': '重启全部',
  'runtime.restartAllSlot': '重启 {name} 的全部组件',
  'runtime.inFlight.requested': '已请求',
  'runtime.inFlight.applied': '宿主已应用',
  'runtime.inFlight.live': '等待状态翻转',
  'runtime.default': '默认：仅 AEK',
  'runtime.hint': 'AEK系统原生内置隔离实例，当AI想开发AEK从内到外的任何东西时，如果聪明的话它自己会启动一个AEK Next实例从而维持原来的AEK实例运行，当开发结束后会自动仅剩下一个AEK实例，如果你的AI不知道这么做，可复制这个skill的绝对路径给AI',
  'runtime.skillPath': 'Skill 路径',
  'runtime.copyPath': '复制 Skill 绝对路径',
  'runtime.copyUrl': '复制 URL',
  'runtime.cdp.portLabel': '桌面 CDP 端口',
  'runtime.cdp.desc': '自定义桌面壳的 CDP 端口（调试 / 自动化用）。保存后重启桌面窗口生效；留空或填默认值 = 恢复槽表默认。',
  'runtime.cdp.apply': '应用',
  'runtime.cdp.reset': '恢复默认',
  'runtime.cdp.defaultNote': '默认 {port}',
  'runtime.startAll': '全部启动',
  'runtime.stopAll': '全部停止',
  'runtime.startAllSlot': '启动 {name} 的全部组件',
  'runtime.stopAllSlot': '停止 {name} 的全部组件',
  'runtime.aiRelease.title': '允许 AI 自动将 AEK Next 开发完毕的代码合并到 AEK 并运行起来（这会中断现有的稳定运行的实例）',
  'runtime.aiRelease.desc': '开启后，AI 完成开发即可直接执行发布并把新构建跑起来，无需每次询问你；关闭时 AI 每次合并/运行前都会先在对话里征求你的同意。开关保存在 <AEK_HOME>/ai-release.json5，脚本与 AI 直接读它。',
  'runtime.aiRelease.off': '已关闭',
  'runtime.autoCloseNext.title': '开发完毕后，自动关闭 AI 打开的 AEK Next 实例',
  'runtime.autoCloseNext.desc': '开启后（默认），AI 每轮开发验收完、本轮不发版时，会自动关闭它自己打开的 AEK Next 后端与开发版壳，不留下残留实例；关闭后这些实例会保留给你手动处理。生产安装的 AEK Next 不受影响。',
  'runtime.autoCloseNext.off': '已关闭',
  'runtime.buildFlags.title': '构建产物附带 source map（方便 build 后调试）',
  'runtime.buildFlags.desc': '正向：dist 附带 .map，DevTools 的堆栈与源码面板可直接映射回 TS 源，build 后定位问题更方便。负向：dist 体积与构建时间增大（.map 与 JS 同量级）',
  'runtime.buildFlags.effective': '下次构建 / 发布时生效（保存在 <AEK_HOME>/build-flags.json5，构建脚本自动读取）。',
  'runtime.devAutoReload.title': 'dev-web 构建完成后，自动重载开发版壳窗口',
  'runtime.devAutoReload.desc': '开启后（默认），dev-web 每次 build 完成，正在运行的开发版壳会自动 reload 拾取新 bundle，无需手动刷新；关闭后 build 完成壳保持原样，需手动 reload。开关与 build 标记保存在 <AEK_HOME>，dev-web 与壳直接读它们。',
  'runtime.devAutoReload.off': '已关闭',
  'runtime.nextOnlyHint': '此为 AEK Next（开发版）专属设置，本控制台（current）无法设置——请在 AEK Next 控制台设置。',
  'runtime.currentOnlyHint': '此为 AEK current 专属设置，本控制台（Next 槽）无法设置——请在 AEK current 控制台设置。',
  'runtime.half.start': '启动{label}',
  'runtime.half.stop': '结束{label}',
  'runtime.half.restart': '重启{label}',
  'settings.panelSearch': '搜索设置项…',
  'settings.dirty.title': '已改动的设置',
  'settings.dirty.empty': '暂无改动',
  'settings.dirty.undo': '撤销',
  'settings.dirty.saveOne': '保存此项',
  'settings.dirty.saveAll': '保存全部设置',
  'settings.dirty.dot': '有未保存的改动',
  'settings.dirty.locate': '定位到该项',
  // R2 round: the honest empty state of a plugin settings page whose schema
  // declares no user-adjustable fields yet (the page EXISTS — the rail
  // contract — but has no rows to tune).
  'settings.pluginSettingsEmpty': '该插件暂无用户可调整的设置项——主要操作面是它的 CLI；设置项会在后续版本加入。',
  // R2 round: the Skill Manager settings page — its one Config field.
  'settings.skills.distribution': '分发',
  'settings.skillsDistributeModeHint': '作用于 Skill Manager 页面的分发操作（安装 / 启用 / 恢复技能到各 Agent）：优先符号链接时，不可符号链接的场景（跨磁盘、平台受限）自动改为复制。',
  'settings.skillsDistributeMode.auto': '优先符号链接（自动识别复制）',
  'settings.skillsDistributeMode.symlink': '仅符号链接',
  'settings.skillsDistributeMode.copy': '仅复制',
  /* Q round: 恢复默认 = 先备份、再恢复、可撤销。 */
  'settings.restoreDefaults': '恢复默认设置',
  'settings.restoreDefaultsHint': '点击会先把当前设置备份到本机，再写回所有默认值；之后可以用「撤销」一键恢复备份。',
  'settings.backupDone': '已备份当前设置，默认值已写入。',
  'settings.undoRestore': '撤销（恢复备份）',
  'settings.restored': '设置已从备份恢复。',
  'settings.noBackup': '没有可用的设置备份，无法撤销。',
  'settings.backupFailed': '备份当前设置失败，已停止，不会覆盖默认值。',
  'settings.restoreFailed': '恢复备份失败。',
  'settings.group.defaults': '默认值',
  'settings.sidebarFontSize': '字体大小',
  'settings.sidebarFontSizeHint': '影响侧栏所有文字',
  'settings.sidebarWidth': '侧栏宽度',
  'settings.sidebarWidthHint': '展开状态下的宽度',
  'settings.sidebarPadX': '左右边距',
  'settings.sidebarPadY': '上下边距',
  'settings.sidebarGap': '选项间距',
  'settings.sidebarIconGap': '图标与文字间距',
  'settings.sidebarRadius': '圆角',
  'settings.sidebarLetterSpacing': '字间距（可为负）',
  'settings.logoVisible': '显示 Logo',
  'settings.logoVisibleHint': '关掉后只显示 Logo 右侧文字',
  'settings.logoVariant': 'Logo 形状',
  'settings.logoVariant.mark': '橙片',
  'settings.logoVariant.round': '圆形',
  'settings.logoVariant.square': '圆角方形',
  'settings.logoVariant.text': '纯文字',
  'settings.brandText': 'Logo 右侧文字',
  'settings.brandTextHint': '留空则只显示 Logo',
  'settings.drawerExpanded': '默认展开分组抽屉',
  'settings.drawerExpandedHint': '关掉后分组默认收起，可手动展开',
  /* Y round: 侧栏悬浮操作框（刷新/置顶/隐藏文字）的渐隐渐显开关。 */
  'settings.navActionsFade': '侧栏悬浮操作框渐隐渐显',
  'settings.navActionsFadeHint': '悬停侧栏行时，浮动在行上的操作框（刷新 / 置顶 / 隐藏文字）淡入淡出；关掉后改为立即显示 / 隐藏。',
  'settings.confirmPluginDisable': '停用插件前先确认',
  'settings.confirmPluginDisableHint': '开启时，拨动开关只展开一条确认，再点「停用」才真正停用；关闭后拨动即生效',
  'settings.autoSave': '自动保存所有设置',
  'settings.autoSaveHint': '开启：任何改动立即写入本机（相当于每次都自动点「保存全部」）；关闭：改动先暂存，点右上角改动数弹出的框里的「保存全部」（或单项保存）才真正生效；切页不丢暂存，重启会丢',
  'settings.dirtyOutsideClose': '点击外部区域关闭改动列表',
  'settings.dirtyOutsideCloseHint': '开启：点悬浮框以外的区域（或按 Esc）会收起「已改动的设置」框；关闭（默认）：只有再点一次右上角徽标才收起',
  'settings.access.item': '访问设置',
  'access.stagedHint': '访问设置有未保存的改动：点右上角徽标，在列表里保存或撤销',
  'settings.group.test': '测试',
  'settings.group.testHint': '本组选项只用于测试设置系统本身（暂存 / 改动数 / 保存 / 撤销），不产生任何实际功能',
  'settings.testOption': '测试选项',
  'settings.testOptionHint': '随便填什么都行，只用来测试设置系统，不影响 app 任何行为',
  /* Q round: 路径显示风格。默认简写：macOS/Linux 显示 ~/…，Windows 显示 %USERPROFILE%\…（反斜杠）；
     复制按钮永远复制完整绝对路径，显示风格只是渲染。 */
  'settings.pathStyle': '路径显示方式',
  'settings.pathStyleHint': '简写把 home 前缀显示为 ~/（macOS / Linux）或 %USERPROFILE%\\（Windows，反斜杠）；完整路径则显示原始绝对路径。复制永远复制完整路径。',
  'settings.pathStyle.abbreviated': '简写（~/ 或 %USERPROFILE%\\）',
  'settings.pathStyle.full': '完整绝对路径',
  'plugins.cap.backend': '后端进程',
  'plugins.cap.cli': 'CLI',
  'plugins.cap.mcp': 'MCP',
  'plugins.action.restart': '重启',
  'plugins.switch.on': '已启用，点击停用',
  'plugins.switch.off': '已停用，点击启用',
  'plugins.switch.locked.root': 'aek-home 是 webui 本体，停用后整个界面都会消失，因此不可停用',
  'plugins.confirm.text': '停用 {name}？停用后它提供的接口会立刻不可用，重新启用即可恢复。',
  'plugins.confirm.ok': '停用',
  'plugins.confirm.cancel': '取消',
  'plugins.search': '搜索插件…',
  'managers.empty': '没有匹配的命令',
  'managers.quick': '常用只读动作（一点即运行）',
  'managers.allCommands': '全部命令',
  'managers.searchCommands': '搜索命令…',
  'managers.args': '命令与参数（空格分隔，可编辑）',
  'managers.run': '运行',
  'managers.running': '运行中…',
  'managers.confirm': '我确认这条命令会改动本地数据',
  'managers.confirmNeeded': '这条命令会改动本地数据，请先勾选确认再运行。',
  'managers.hint': '只读命令直接运行；写命令需要勾选确认。命令由服务端白名单执行，不经过 shell。',
  'managers.output': '输出',
  'managers.noOutput': '还没有输出，点一个命令试试。',
  'managers.exit': '退出码',
  'managers.duration': '耗时',
  'managers.clear': '清空',
  'managers.copy': '复制输出',
  'managers.write': '写操作',
  'managers.readonly': '只读',
  'permissions.platform': '当前系统',
  'permissions.note.other': '当前系统不需要 macOS TCC 辅助功能授权。',
  'permissions.note.mac': '当前系统为 macOS，需要 TCC 辅助功能授权：请在「系统设置 → 隐私与安全性 → 辅助功能」中勾选 AEK.app 与 AEK Next.app（bundle id 可从下方列表复制核对），否则快捷键 / devtools 等系统级操作不生效。',
  'permissions.open': '打开辅助功能设置',
  'permissions.opened': '已打开系统设置，请在列表中勾选',
  'settings.group.permissions': '权限',
  'settings.group.access': '访问设置',
  'settings.group.sidebarFirst': '一级侧栏（主导航）',
  'settings.group.sidebarFirstHint': '最左侧的竖向列表：列出所有页面，点行即切页；按住任意行拖动可调整顺序（松手后落盘，刷新仍保持）；行尾的图钉可把行固定到「已固定」组。点左上角 logo 可收起/展开整栏，悬停可预览展开。字号、宽度、间距、圆角、logo 与品牌文字都在这里调。',
  'settings.group.navigation': '导航',
  'settings.group.general': '通用',
  'settings.group.hotkeys': '快捷键',
  'settings.group.hotkeysHint': '在这里统一调节 AEK 的快捷键：点输入框后直接按下组合键即可（Esc 取消，× 清除）；未设置 = 不启用。macOS 用 ⌘/⌥，其它系统等价于 Ctrl/Alt。',
  'settings.hotkey.empty': '未设置',
  'settings.hotkey.recording': '按下组合键…',
  'settings.hotkey.recordingHint': 'Esc 取消',
  'settings.hotkey.needModifier': '需含至少一个修饰键（⌘ / Ctrl、⌥ / Alt）',
  'settings.hotkey.invalidKey': '这个按键不能当快捷键',
  'settings.hotkey.clear': '清除',
  'settings.group.motion': '动态效果',
  'settings.group.motionHint': '为了跨平台开发，AEK 前端的动态效果会无视系统自带的（比如 macOS 的“减少动态效果”）设置；「关闭所有动态效果」是 AEK 自己的全局开关。细项的动画时长（悬浮框渐隐/延迟、换肤过渡）也统一在这一栏调节。',
  'settings.disableMotion': '关闭所有动态效果',
  'settings.disableMotionHint': '开启后整个控制台的所有过渡与动画（侧栏收纳、面板入场、骨架屏闪烁、悬停渐隐等）全部变为瞬时；默认关闭。',
  'settings.skinAnim': '切换样式过渡',
  'settings.skinAnimHint': '开启后在风格画廊切换 UI 样式时整窗做过渡动画（时长在「动态效果」栏调节）；关闭则立即切换（默认关闭——过渡动画有卡顿感，默认关闭更流畅）。',
  'settings.animHoverFade': '悬浮框渐隐渐显时长',
  'settings.animHoverFadeHint': '侧栏/插件板块行悬停时浮出的操作小卡（刷新/图钉/隐藏文字等）淡入淡出的时长；0 = 无渐隐渐显（瞬时显隐）。',
  'settings.animHoverGrace': '悬浮框延迟隐藏',
  'settings.animHoverGraceHint': '指针离开操作小卡后，等待多久才开始隐藏；等待期内把指针滑回小卡则取消隐藏。0 = 指针一离开立即隐藏。注意：指针移到「别的选项」上时，当前小卡始终立即消失（无动画、无延迟）。',
  'settings.skinAnimMs': '换肤过渡时长',
  'settings.skinAnimMsHint': '「切换样式过渡」开启时，风格画廊切换 UI 样式整窗滑动的毫秒数；0 = 即使开关也即时换肤。',
  'settings.sidebarHScroll': '侧栏横向滚动条',
  'settings.sidebarHScrollHint': '勾选后侧栏内容超宽时底部显示横向滚动条；默认不勾选——滚动条隐藏，内容仍可横向滚动。',
  'nav.pluginRoutes': '插件内板块',


  'settings.contentPad': '内容区留白',
  // BQ round (m10857 item 5): base light/dark appearance, default light.
  'settings.baseTheme': '基础外观',
  'settings.baseThemeHint': '基础样式随系统深浅色调整，默认浅色；深色模式重绘中性色板。',
  'settings.baseTheme.light': '浅色',
  'settings.baseTheme.dark': '深色',
  'settings.baseTheme.auto': '跟随系统',
  // BQ32-4: global shortcut that toggles the AEK main window show/hide (shell).
  'settings.shellHotkey': 'AEK 主窗口显示/隐藏的快捷键',
  'settings.shellHotkeyHint': '点输入框后直接按下组合键（Esc 取消，× 清除），全局按下即切换 AEK 主窗口显示/隐藏；未设置 = 不启用。被系统或其它应用占用时注册会失败（开发日志有提示）。',
  'settings.sidebarToggleHotkey': '左侧边栏 显示/隐藏 快捷键',
  'settings.sidebarToggleHotkeyHint': '点输入框后直接按下组合键（Esc 取消，× 清除）；默认 macOS 为 ⌘+⌥+S，其它系统为 Ctrl+Alt+S；未设置 = 不启用。按下即把整个左侧边栏直接隐藏或恢复显示——是彻底隐藏，不是点 logo 图标的折叠收纳。',
  'settings.contentPadHint': '内容区与侧栏之间的左右 / 上下留白（0–64 像素）；数值越小贴边越紧。小屏下的固定留白不受此项影响。',
  'access.defaultHint': '默认只允许本机与局域网（RFC1918 A/B/C 类）访问，不对外网开放。',
  'access.allowlist': '自定义允许访问的域名 / IP / CIDR',
  'access.allowlistHint': '每行一条；支持 example.com、192.168.1.0/24、10.0.0.5 这样的写法。',
  'access.allowlistPlaceholder': 'example.com\n192.168.1.0/24',
  'access.publicMode': '允许公网所有人访问',
  'access.publicModeHint': '开启后必须设置用户名和密码，否则任何人都能打开 webui。',
  'access.username': '用户名',
  'access.password': '密码',
  'access.passwordKeep': '留空表示不修改现有密码',
  'access.needCredentials': '开启公网访问前请先填写用户名和密码。',
  'about.entries': '入口',
  'about.entry.tag': '入口',
  'about.entry.mem.shell': 'electron-runtime0 实测 · {mb} MB',
  'about.entry.mem.shellNote': '壳主进程 + 子进程物理足迹合计（Activity Monitor 口径）',
  'about.entry.mem.shellStopped': '壳未运行 · 无读数',
  'about.entry.mem.unavailable': '本平台读不到壳内存',
  'about.entry.mem.inHost': '宿主共享（runtime0）',
  'about.entry.mem.inHostNote': '宿主进程提供 serving/API · JS 渲染于壳',
  'about.entry.mem.transient': '临时进程 · 无常驻内存读数',
  'about.entry.memCheck.label': '内存检测间隔（秒）',
  'about.entry.memCheck.checkNow': '立即检测',
  'about.entry.memCheck.save': '保存',
  'about.entry.memCheck.saveFailed': '保存失败：宿主未响应，请重试',
  'about.entry.memCheck.hint': '到点自动重测（宿主非阻塞）；点按钮立即测',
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
  /* Y round: 后台刷新「失败」的诚实提示（区别于「进行中」）。 */
  /* Y round: 失败原因 token → 人类可读文案。 */
  /* Q round: 排名只用裸编号（1、2、3），不做醒目徽章。 */
}

/** English copy. */
const EN: Record<string, string> = {
  'nav.searchAria': 'Search sidebar sections',
  'nav.noMatch': 'No matching sections',
  'nav.clear': 'Clear search',
  'nav.labelsToggle': 'Hide / show labels',
  'nav.railExpand': 'Expand the sub-rail',
  'nav.railCollapse': 'Collapse the sub-rail',
  'nav.pluginSearch': 'Search sub-sections…',
  'brand.expand': 'Click to expand the sidebar',
  'brand.collapse': 'Click to collapse the sidebar',
  'brand.pinOpen': 'Click to keep the sidebar open',
  'titlebar.minimize': 'Minimize',
  'titlebar.maximize': 'Maximize',
  'titlebar.restore': 'Restore',
  'titlebar.close': 'Close',
  'footer.language': 'Click to switch the display language',
  'footer.github': 'Click to open the GitHub repository',
  'footer.theme.toDark': 'Click to switch to dark',
  'footer.theme.toAuto': 'Click to follow the system theme',
  'footer.theme.toLight': 'Click to switch to light',
  'panel.runtime': 'Plugins & Programs',
  'panel.runtimeSection': 'Runtime instances',
  'panel.pluginsSection': 'Plugins & programs',
  // BQ11 round (2026-11-24): 'panel.infoSection' deleted with the 系统信息
  // section (dead key).
  'runtimes.hint.posix': 'Runtimes are numbered 0, 1, 2…: runtime0 = the shared host runtime (this webui\'s own process); the rest are isolated containers (ONE container process may hold several plugins). Host memory is a live process reading (RSS / heap); a container plugin\'s reading is that container\'s whole-process measured value; in-host plugins share the host\'s single process (one V8 heap) — Node.js has no per-module memory ledger, so no in-host per-plugin reading can be measured, and we never invent one: the reading shown for an in-host plugin is the host process\'s measured value; to see one plugin\'s exact usage, move it to a dedicated runtime (its own container = its whole-process measured value). RSS (Resident Set Size) = the physical pages the process currently occupies, not including swap.',
  'runtimes.hint.win32': 'Runtimes are numbered 0, 1, 2…: runtime0 = the shared host runtime (this console\'s own process); the rest are isolated containers (ONE container process may hold several plugins). Host memory is a live process reading (working set / heap); a container plugin\'s reading is that container\'s whole-process measured value; in-host plugins share the host\'s single process (one V8 heap) — Node.js has no per-module memory ledger, so no in-host per-plugin reading can be measured, and we never invent one: the reading shown for an in-host plugin is the host process\'s measured value; to see one plugin\'s exact usage, move it to a dedicated runtime (its own container = its whole-process measured value). Working Set = the physical pages the process is currently resident in, not including the page file.',
  'runtimes.state.running': 'Running',
  'runtimes.state.stopped': 'Stopped',
  'runtimes.memTerm.posix': 'RSS',
  'runtimes.memTerm.win32': 'Working set',
  'runtimes.memHeap': 'Heap',
  'runtimes.memOccupied': 'occupied runtime memory',
  'runtimes.add': 'Add runtime',
  'runtimes.addNamePlaceholder': 'Runtime name (blank = auto-number runtime{n})',
  'runtimes.remove': 'Remove',
  'runtimes.removeConfirmInline': 'Removing it sends its plugins back to the shared host (runtime0). Remove anyway?',
  'runtimes.confirmOk': 'Remove',
  'runtimes.confirmCancel': 'Cancel',
  'runtimes.rename': 'Rename',
  'runtimes.empty': 'No isolated containers yet — type a name below (blank = the auto number) to create one',
  'plugins.bucket.plugins': 'Official plugins',
  'plugins.bucket.public': 'Public libraries',
  'plugins.bucket.base': 'Host identity',
  'plugins.bucket.extensions': 'Entries for other apps',
  'plugins.bucket.community': 'Community plugins',
  // 2026-12-04 (m06123 三分): the A2 (exclusive, not published) audience class.
  'plugins.bucket.exclusive': 'Exclusive plugins',
  'plugins.origin.dev': 'local dev',
  'plugins.origin.built': 'local build',
  'plugins.origin.global': 'pnpm global',
  'plugins.origin.dev.tip': 'Running from the main git worktree (the work tree, next slot)',
  'plugins.origin.built.tip': 'Running from the tag-pinned release tree (a local build, current slot)',
  'plugins.origin.global.tip': 'Installed via pnpm global (no repository checkout)',
  'plugins.runtime.lineHost': 'shared host (runtime0) · reading is the host process measured value',
  'plugins.runtime.lineIsolated': 'isolated container · runtime{n}',
  'plugins.runtime.picker': 'Pick a runtime',
  'plugins.runtime.pickerSearch': 'Search runtimes',
  'plugins.runtime.pickerBusy': 'Moving…',
  'plugins.runtime.memSharedHost': 'host shared',
  'plugins.runtime.memSharedContainer': 'shared container',
  'plugins.runtime.memOwnContainer': 'dedicated container',
  'plugins.runtime.memHostTip': 'This plugin shares the host\'s single Node process (one V8 heap) with {n} other in-host plugins. Node.js has no per-module memory ledger, so no in-host per-plugin reading can be measured — and we never invent one: this reading is the host process\'s measured value (shared by all in-host plugins). To see this plugin\'s exact usage: "Pick a runtime" → "New dedicated runtime"; once it has its own container process, the reading is that container\'s measured value.',
  'plugins.runtime.memContainerTip': 'This container hosts {n} plugins ({names}); the reading is the whole container process\'s measured value, not split per plugin. To see one plugin\'s exact usage, move it to a dedicated runtime.',
  'plugins.runtime.carveOut': 'New dedicated runtime (auto-numbered)',
  'plugins.runtime.moved': 'Moved {name} into {runtime}',
  'plugins.ops.title': 'Operations',
  'plugins.ops.state.running': 'In progress',
  'plugins.ops.state.done': 'Done',
  'plugins.ops.state.failed': 'Failed',
  'plugins.ops.pendingHostRestart': 'takes effect when the backend restarts',
  'plugins.ops.restartNow': 'Restart backend now',
  'plugins.ops.restarted': 'Backend restart requested ({title} completes after it)',
  'plugins.ops.remove': 'Dismiss',
  'plugins.ops.clearAll': 'Clear all',
  'panel.settings': 'Basic Settings',
  // V6.7: icon-set sub-routes (rail rows). The manifest-supplied `meta.name`
  // is rendered in the page header; these keys only label the rail row itself.
  // R2 round: the settings page of the three remaining webui plugins
  // (the rail's contract: every webui plugin owns 首页 + 设置页 — BQ11
  // round: coraek plugins only, a `noHome` family such as the icon
  // manager (a plain CLI package) skips the synthetic 首页 row).
  /* m03804: the 本地技能中心 + 备份 flat rail rows were deleted; the local
     skill library now renders on the family home face. */
  'panel.promptsSettings': 'Prompt Settings',
  // BO round (m07690 item 7): the style gallery family.
  'panel.art': 'Style Gallery',
  'panel.artSettings': 'Style Gallery Settings',
  // BP round ⑪: mirror of the zh block above — the four new stage tabs and
  // their self-drawn panel copy (P16: theme tokens drive re-skin).
  // BO round ⑫: mirror of the zh block above — the three new stage tabs
  // (charts / forms / tables), self-drawn on plain theme tokens (P16).
  // BO round ⑪: the favorites-group CRUD surface (mirrors the zh block).
  'panel.about': 'About',
  // BQ13 round (2026-11-24): the 3 社区插件管理 keys were deleted with the
  // page (the community bucket renders inside the 插件与程序 roster now).
  // BQ11 round (2026-11-24): the About page carries ONLY the GitHub link and
  // this thank-you line.
  'panel.about.thanks': 'Thank you for using AEK',

  'common.loading': 'Loading…',
  'common.enabled': 'Enabled',
  'common.disabled': 'Disabled',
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
  'settings.hover': 'Auto-expand sidebar on pointer hover',
  'settings.hoverHint': 'When the sidebar is collapsed, moving the pointer over it expands it temporarily and moving away collapses it again.',
  'settings.logoToggle': 'Click the logo to expand or collapse the sidebar',
  'settings.logoToggleHint': 'When on, clicking the top logo expands or collapses the sidebar; when off the logo is inert. On by default.',
  'setup.subtitle': 'Check and install the components AEK needs to run',
  'setup.section.runtime': 'Runtime',
  'setup.section.components': 'AEK components (required install automatically; pick the optional ones)',
  'setup.section.base': 'Base + required components (installed automatically)',
  'setup.autoInstalling': 'Installing the base environment and required components…',
  'setup.baseReady': 'Base environment and required components ready',
  'setup.nodeMissing': 'Node.js was not found. Install Node.js 20+ first (https://nodejs.org), then reopen AEK.',
  'setup.copyLog': 'Copy log',
  'setup.agentHelp': 'Installation failed? Copy the log above and hand your agent the absolute path of the AEK system skill below — the self-check, install and repair steps all live in the skill.',
  'setup.continue': 'Continue to webui',
  'setup.allReady': 'Base environment and required components ready — optional components can be managed in the webui.',
  'setup.noShell': 'This page only works inside the AEK desktop shell; open AEK.app on your system.',
  'setup.required': 'Required',
  'setup.requiredNote': 'Required: the AEK system depends on aekpm / aeksm to keep running and cannot be disabled',
  'setup.skillPathLabel': 'AEK system skill (self-check / install / repair)',
  'setup.listToggle': 'Expand / collapse the component list',
  'about.shellInstall.node': 'Node.js (required)',
  'about.shellInstall.pkgMgr': 'Package manager pnpm (required)',
  'about.shellInstall.cli': 'AEK host aek',
  'about.shellInstall.prompt': 'Prompt manager aekpm',
  'about.shellInstall.websearch': 'Web search aekws',
  'about.shellInstall.skill': 'Skill manager aeksm',
  'about.shellInstall.missing': 'not found',
  'about.shellInstall.selectAll': 'Select all',
  'about.shellInstall.installSelected': 'Install selected',
  'about.shellInstall.pending': 'Installing…',
  'about.shellInstall.done': 'Installed via {tool}',
  'about.shellInstall.failed': 'Install failed ({tool}); output below',
  'about.shellInstall.backendUp': 'AEK backend is running',
  'about.shellInstall.backendDown': 'AEK backend not responding',
  'setup.listSummary': '{total} components, {n} not installed',
  'setup.listAllInstalled': 'All {total} components installed',
  'about.class.a1': 'A1',
  'about.class.a2': 'A2',
  'about.class.a1.tip': 'A1 = public: publishable to the internet for global use',
  'about.class.a2.tip': 'A2 = exclusive: a personal plugin, never published',
  // 2026-12-04 (m06123): only an Electron-only plugin shows a host mark.
  'about.hosts.electronOnly': 'Electron',
  'about.hosts.electronOnly.tip': 'Can only be used in Electron',
  'about.loading': 'Reading plugin inventory…',
  'about.error': 'Inventory failed: {message}',
  'runtime.current': 'Current instance',
  'runtime.aek': 'AEK',
  'runtime.next': 'AEK Next',
  'runtime.running': 'Running',
  'runtime.stopped': 'Stopped',
  'runtime.web': 'Backend',
  'runtime.shell': 'Window',
  'runtime.kind.dev': 'dev build',
  'runtime.kind.prod': 'packaged',
  'runtime.error': 'Operation failed: {message}',
  /* BG round: the skill-manager panel (shenysun dashboard re-architecture). */
  /* BH round: the five views (xingkongliang IA re-voiced for aeksm). */





  'panel.prompts': 'Prompt Manager',
  // 2026-12-04 (m06123 三分): the official / community / exclusive split.
  'nav.group.official': 'Official plugins',
  'nav.group.community': 'Community plugins',
  'nav.group.other': 'Other',
  'nav.group.favorites': 'Favorites',
  'nav.group.exclusive': 'Exclusive',
  'nav.favorite': 'Favorite this entry',
  'nav.unfavorite': 'Remove favorite',
  'nav.refresh': 'Refresh this page',
  /*
   * IRON RULE (2026-12-09 m05137): a family group's HOME entry is ALWAYS
   * labelled exactly "Home" (never the family's own name, so an entry never
   * repeats its group's label); a family's SETTINGS entry is ALWAYS "Settings".
   * Enforced by the `navLabels` build gate + nav-labels.spec.ts.
   */
  'nav.home': 'Home',
  'nav.settings': 'Settings',
  'nav.resizeHint': 'Drag to resize the sidebar; double-click to reset',
  'nav.dragHint': 'drag to reorder inside the group (saved automatically)',
  'nav.expand': 'Expand group',
  'nav.collapse': 'Collapse group',
  'common.copy': 'Copy',
  'common.noMatch': 'No matching content',
  'runtime.endpoint.web': 'webui',
  'runtime.endpoint.cdp': 'desktop cdp url',
  'runtime.endpoint.openHint': 'Click to open in the system browser',
  'runtime.restartAll': 'Restart all',
  'runtime.restartAllSlot': 'Restart every part of {name}',
  'runtime.inFlight.requested': 'Requested',
  'runtime.inFlight.applied': 'Applied by host',
  'runtime.inFlight.live': 'Awaiting liveness',
  'runtime.default': 'Default: only AEK',
  'runtime.hint': 'AEK ships with a built-in isolated instance. A smart AI that wants to develop anything inside AEK will start an AEK Next instance so the original AEK keeps running, and when development ends only one AEK instance remains. If your AI does not know this, copy this skill\'s absolute path to it.',
  'runtime.skillPath': 'Skill path',
  'runtime.copyPath': 'Copy skill absolute path',
  'runtime.copyUrl': 'Copy URL',
  'runtime.cdp.portLabel': 'Desktop CDP port',
  'runtime.cdp.desc': 'Custom CDP port for the desktop shell (debugging / automation). Takes effect after the shell restarts; leave empty or the default to restore the slot-table default.',
  'runtime.cdp.apply': 'Apply',
  'runtime.cdp.reset': 'Reset',
  'runtime.cdp.defaultNote': 'default {port}',
  'runtime.startAll': 'Start all',
  'runtime.stopAll': 'Stop all',
  'runtime.startAllSlot': 'Start every part of {name}',
  'runtime.stopAllSlot': 'Stop every part of {name}',
  'runtime.aiRelease.title': 'Allow the AI to automatically merge finished AEK Next code into AEK and run it (this interrupts the currently running stable instance)',
  'runtime.aiRelease.desc': 'When on, the AI can ship a finished dev build and run it without asking you each time; when off, the AI asks in the conversation before every merge / run. The switch is stored in <AEK_HOME>/ai-release.json5, which scripts and the AI read directly.',
  'runtime.aiRelease.off': 'Off',
  'runtime.autoCloseNext.title': 'After development, automatically close the AEK Next instances the AI opened',
  'runtime.autoCloseNext.desc': 'When on (the default), after each dev round — when the AI does not ship a release that round — it closes the AEK Next backend and dev shell IT opened, leaving no residual instances; when off, those instances stay up for you to handle. The production AEK Next install is never touched.',
  'runtime.autoCloseNext.off': 'Off',
  'runtime.buildFlags.title': 'Build with source maps (easier post-build debugging)',
  'runtime.buildFlags.desc': 'Positive: the dist ships with .map files, so DevTools stack traces and the source panel map straight back to the original TS. Negative: a larger dist (the maps ≈ the JS size) and a slightly slower build.',
  'runtime.buildFlags.effective': 'Takes effect on the NEXT build / release (stored in <AEK_HOME>/build-flags.json5, read automatically by the build scripts).',
  'runtime.devAutoReload.title': 'Reload the dev shell automatically when a dev-web build finishes',
  'runtime.devAutoReload.desc': 'When on (the default), the running dev shell reloads itself to pick up the new bundle as soon as a dev-web build lands — no manual refresh. When off, a finished build leaves the shell untouched until you reload by hand. The switch and the build marker live under <AEK_HOME>, read directly by the dev loop and the shell.',
  'runtime.devAutoReload.off': 'Off',
  'runtime.nextOnlyHint': 'This is an AEK Next (dev) setting and cannot be set in this console (current) — set it in the AEK Next console.',
  'runtime.currentOnlyHint': 'This is an AEK current-only setting and cannot be set in this console (the Next slot) — set it in the AEK current console.',
  'runtime.half.start': 'Start {label}',
  'runtime.half.stop': 'Stop {label}',
  'runtime.half.restart': 'Restart {label}',
  'settings.panelSearch': 'Search settings…',
  'settings.dirty.title': 'Changed settings',
  'settings.dirty.empty': 'Nothing changed yet',
  'settings.dirty.undo': 'Undo',
  'settings.dirty.saveOne': 'Save this one',
  'settings.dirty.saveAll': 'Save all settings',
  'settings.dirty.dot': 'Unsaved changes',
  'settings.dirty.locate': 'Jump to this setting',
  // R2 round: the honest empty state of a plugin settings page whose schema
  // declares no user-adjustable fields yet (the page EXISTS — the rail
  // contract — but has no rows to tune).
  'settings.pluginSettingsEmpty': 'This plugin has no user-adjustable settings yet — its primary surface is the CLI; setting rows will be added in a later version.',
  // R2 round: the Skill Manager settings page — its one Config field.
  'settings.skills.distribution': 'Distribution',
  'settings.skillsDistributeModeHint': 'Applies to Skill Manager distribution actions (install / enable / restore skills onto agents): the symlink-preferred mode automatically falls back to a copy where a symlink is impossible (cross-device, platform restriction).',
  'settings.skillsDistributeMode.auto': 'Prefer symlink (auto-detect copy)',
  'settings.skillsDistributeMode.symlink': 'Symlink only',
  'settings.skillsDistributeMode.copy': 'Copy only',
  /* Q round: restore defaults = back up first, then reset, undoable. */
  'settings.restoreDefaults': 'Restore default settings',
  'settings.restoreDefaultsHint': 'Backs up your current settings first, then writes back every default. You can undo with the "Undo" button.',
  'settings.backupDone': 'Your settings were backed up and the defaults were applied.',
  'settings.undoRestore': 'Undo (restore backup)',
  'settings.restored': 'Settings restored from backup.',
  'settings.noBackup': 'There is no settings backup to undo to.',
  'settings.backupFailed': 'Backing up your settings failed; nothing was reset.',
  'settings.restoreFailed': 'Restoring the backup failed.',
  'settings.group.defaults': 'Defaults',
  'settings.sidebarFontSize': 'Font size',
  'settings.sidebarFontSizeHint': 'Applies to every label in the rail',
  'settings.sidebarWidth': 'Sidebar width',
  'settings.sidebarWidthHint': 'Width while expanded',
  'settings.sidebarPadX': 'Horizontal padding',
  'settings.sidebarPadY': 'Vertical padding',
  'settings.sidebarGap': 'Item spacing',
  'settings.sidebarIconGap': 'Icon / label spacing',
  'settings.sidebarRadius': 'Corner radius',
  'settings.sidebarLetterSpacing': 'Letter spacing (may be negative)',
  'settings.logoVisible': 'Show logo',
  'settings.logoVisibleHint': 'When off, only the label next to it remains',
  'settings.logoVariant': 'Logo shape',
  'settings.logoVariant.mark': 'Orange slice',
  'settings.logoVariant.round': 'Circle',
  'settings.logoVariant.square': 'Rounded square',
  'settings.logoVariant.text': 'Text only',
  'settings.brandText': 'Label beside logo',
  'settings.brandTextHint': 'Leave empty to show the logo alone',
  'settings.drawerExpanded': 'Expand drawer groups by default',
  'settings.drawerExpandedHint': 'When off, groups start collapsed but stay openable',
  /* Y round: fade in/out of the sidebar's floating refresh/pin action box. */
  'settings.navActionsFade': 'Fade the sidebar hover action box',
  'settings.navActionsFadeHint': 'The floating action box (refresh / pin) on a hovered sidebar row fades in and out; turn off to show / hide it instantly.',
  'settings.confirmPluginDisable': 'Ask before disabling a plugin',
  'settings.confirmPluginDisableHint': 'On: the switch only reveals a confirmation and nothing is disabled until you click Disable. Off: the switch acts immediately',
  'settings.autoSave': 'Auto-save all settings',
  'settings.autoSaveHint': 'On: every edit is written to this machine at once (as if "save all" were always clicked). Off: edits stage first and only land when you click "save all" (or the per-item save) in the changed-items box. Staged edits survive page switches, but an app restart drops them',
  'settings.dirtyOutsideClose': 'Close the changed-items box on outside click',
  'settings.dirtyOutsideCloseHint': 'On: clicking outside the box (or pressing Esc) collapses the changed-items box. Off (default): only clicking the badge in the toolbar toggles it',
  'settings.access.item': 'Access settings',
  'access.stagedHint': 'The access settings have unsaved changes: open the badge in the toolbar to save or undo them',
  'settings.group.test': 'Test',
  'settings.group.testHint': 'This group exists to exercise the settings system itself (staging / dirty count / save / undo) — it has no real function',
  'settings.testOption': 'Test option',
  'settings.testOptionHint': 'Type anything; it only tests the settings system and changes no app behaviour',
  /* Q round: path display style. Default "abbreviated" shows ~/… (posix) or
     %USERPROFILE%\… (Windows, backslashes). Copy buttons ALWAYS copy the
     raw absolute path — the style is display-only. */
  'settings.pathStyle': 'Path display style',
  'settings.pathStyleHint': 'Abbreviated shows the home prefix as ~/ (macOS / Linux) or %USERPROFILE%\\ (Windows, backslashes). Full shows the raw absolute path. Copying always copies the full path.',
  'settings.pathStyle.abbreviated': 'Abbreviated (~/ or %USERPROFILE%\\)',
  'settings.pathStyle.full': 'Full absolute path',
  'plugins.cap.backend': 'Backend',
  'plugins.cap.cli': 'CLI',
  'plugins.cap.mcp': 'MCP',
  'plugins.action.restart': 'Restart',
  'plugins.switch.on': 'Enabled — click to disable',
  'plugins.switch.off': 'Disabled — click to enable',
  'plugins.switch.locked.root': 'aek-home IS the webui: disabling it would remove the whole UI, so it stays on',
  'plugins.confirm.text': 'Disable {name}? The routes it provides stop working right away; enabling it again restores them.',
  'plugins.confirm.ok': 'Disable',
  'plugins.confirm.cancel': 'Cancel',
  'plugins.search': 'Search plugins…',
  'managers.empty': 'No matching commands',
  'managers.quick': 'Quick read-only actions (one click)',
  'managers.allCommands': 'All commands',
  'managers.searchCommands': 'Search commands…',
  'managers.args': 'Command and arguments (space separated, editable)',
  'managers.run': 'Run',
  'managers.running': 'Running…',
  'managers.confirm': 'I confirm this command changes local data',
  'managers.confirmNeeded': 'This command changes local data — tick the confirmation first.',
  'managers.hint': 'Read-only commands run immediately; write commands need confirmation. Commands are whitelisted on the host and never go through a shell.',
  'managers.output': 'Output',
  'managers.noOutput': 'No output yet — click a command to try.',
  'managers.exit': 'Exit',
  'managers.duration': 'Duration',
  'managers.clear': 'Clear',
  'managers.copy': 'Copy output',
  'managers.write': 'Write',
  'managers.readonly': 'Read-only',
  'permissions.platform': 'Current system',
  'permissions.note.other': 'This system does not need macOS TCC Accessibility authorization.',
  'permissions.note.mac': 'On macOS, TCC Accessibility authorization is required: tick AEK.app and AEK Next.app under System Settings → Privacy & Security → Accessibility (the bundle ids below can be copied for verification). Without it, system-level actions such as shortcuts and devtools will not work.',
  'permissions.open': 'Open Accessibility settings',
  'permissions.opened': 'System Settings opened — enable both apps in the list',
  'settings.group.permissions': 'Permissions',
  'settings.group.access': 'Access',
  'settings.group.sidebarFirst': 'First-level rail (main navigation)',
  'settings.group.sidebarFirstHint': 'The vertical list on the far left: it lists every page — clicking a row switches to it; hold and drag any row to reorder it (the new order is saved and survives a reload); the pin icon at a row\'s end moves it into the "Pinned" group. Click the top-left logo to collapse / expand the whole rail; hovering previews the expansion. Font size, width, spacing, corner radius, logo and brand text are all adjusted here.',
  'settings.group.navigation': 'Navigation',
  'settings.group.general': 'General',
  'settings.group.hotkeys': 'Shortcuts',
  'settings.group.hotkeysHint': 'Rebind the AEK hotkeys here: click a box and press the combination on your keyboard (Esc cancels, × clears); empty = disabled. macOS uses ⌘/⌥; on other platforms that is Ctrl/Alt.',
  'settings.hotkey.empty': 'Not set',
  'settings.hotkey.recording': 'Press a combination…',
  'settings.hotkey.recordingHint': 'Esc to cancel',
  'settings.hotkey.needModifier': 'Needs at least one modifier (⌘ / Ctrl, ⌥ / Alt)',
  'settings.hotkey.invalidKey': 'This key cannot be a hotkey',
  'settings.hotkey.clear': 'Clear',
  'settings.group.motion': 'Motion',
  'settings.group.motionHint': 'For cross-platform consistency, AEK\'s front-end motion ignores the OS-level setting (e.g. macOS "Reduce Motion"); the switch below is AEK\'s own app-wide control. The fine-grained animation durations (hover-card fade / delay, skin-switch glide) are tuned here as well.',
  'settings.disableMotion': 'Turn off all front-end motion',
  'settings.disableMotionHint': 'When on, every transition and animation in the console (rail fold, panel entrance, skeleton shimmer, hover fades, …) becomes instant; off by default.',
  'settings.skinAnim': 'Skin-switch transition',
  'settings.skinAnimHint': 'When on, switching UI styles in the style gallery glides the whole window (duration set in the Motion section). Off by default — the transition can feel janky; off = instant swap.',
  'settings.animHoverFade': 'Hover-card fade duration',
  'settings.animHoverFadeHint': 'How long the row hover action card (refresh / pin / hide-labels, …) fades in and out; 0 = no fade (instant).',
  'settings.animHoverGrace': 'Hover-card hide delay',
  'settings.animHoverGraceHint': 'After the pointer leaves the action card, wait this long before hiding it; moving the pointer back inside the window cancels the hide. 0 = hide the instant the pointer leaves. Note: when the pointer lands on ANOTHER option, the current card always vanishes instantly (no animation, no delay).',
  'settings.skinAnimMs': 'Skin-switch glide duration',
  'settings.skinAnimMsHint': 'While "Skin-switch transition" is on, the whole-window glide in milliseconds when switching UI styles in the gallery; 0 = instant even with the switch on.',
  'settings.sidebarHScroll': 'Sidebar horizontal scrollbar',
  'settings.sidebarHScrollHint': 'When on, a horizontal scrollbar appears at the bottom of the rail when the content overflows; when off (default) the bar is hidden but the content still scrolls horizontally.',
  'nav.pluginRoutes': 'Plugin sections',

  'settings.contentPad': 'Content padding',
  // BQ round (m10857 item 5): base light/dark appearance, default light.
  'settings.baseTheme': 'Base appearance',
  'settings.baseThemeHint': 'Adapt the base palette to the system color scheme (defaults to light; dark mode repaints the neutral palette).',
  'settings.baseTheme.light': 'Light',
  'settings.baseTheme.dark': 'Dark',
  'settings.baseTheme.auto': 'Follow system',
  // BQ32-4: global shortcut that toggles the AEK main window show/hide (shell).
  'settings.shellHotkey': 'AEK main window show/hide hotkey',
  'settings.shellHotkeyHint': 'Electron accelerator grammar (e.g. Command+Shift+E on macOS, Ctrl+Alt+K on Windows/Linux). Pressing it anywhere toggles the AEK main window show/hide; empty = disabled. If the combination is taken by the OS or another app, registration fails (see the dev log).',
  'settings.sidebarToggleHotkey': 'Toggle sidebar (hide / show) hotkey',
  'settings.sidebarToggleHotkeyHint': 'Click the box and press a combination (Esc cancels, × clears). Default is ⌘+⌥+S on macOS, Ctrl+Alt+S elsewhere; empty = disabled. Pressing it hides or restores the WHOLE left rail — a full hide, not the logo-click collapsed stow.',
  'settings.contentPadHint': 'Left / right and top / bottom padding between the content area and the rails (0–64 px); smaller values hug the edges. Small-screen padding is fixed and unaffected.',
  'access.defaultHint': 'Only this machine and the local network (RFC1918 A/B/C) may connect; the webui is not exposed to the internet.',
  'access.allowlist': 'Extra allowed domains / IPs / CIDRs',
  'access.allowlistHint': 'One per line; accepts example.com, 192.168.1.0/24 or 10.0.0.5.',
  'access.allowlistPlaceholder': 'example.com\n192.168.1.0/24',
  'access.publicMode': 'Allow anyone on the public internet',
  'access.publicModeHint': 'Requires a username and password, otherwise anyone could open the webui.',
  'access.username': 'Username',
  'access.password': 'Password',
  'access.passwordKeep': 'Leave blank to keep the current password',
  'access.needCredentials': 'Set a username and password before enabling public access.',
  'about.entries': 'Entry points',
  'about.entry.tag': 'Entry',
  'about.entry.mem.shell': 'electron-runtime0 measured · {mb} MB',
  'about.entry.mem.shellNote': 'Shell main + helper, physical footprint sum (Activity Monitor basis)',
  'about.entry.mem.shellStopped': 'Shell not running · no reading',
  'about.entry.mem.unavailable': 'Shell memory not readable on this platform',
  'about.entry.mem.inHost': 'Host-shared (runtime0)',
  'about.entry.mem.inHostNote': 'Served by the host process · JS renders inside the shell',
  'about.entry.mem.transient': 'Transient · no resident memory reading',
  'about.entry.memCheck.label': 'Memory check interval (seconds)',
  'about.entry.memCheck.checkNow': 'Check now',
  'about.entry.memCheck.save': 'Save',
  'about.entry.memCheck.saveFailed': 'Save failed: host not answering, retry',
  'about.entry.memCheck.hint': 'Re-measures automatically after each interval (host, non-blocking); the button measures immediately',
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
  /* Y round: honest "the refresh FAILED" notice (distinct from in-progress). */
  /* Y round: failure-reason tokens → human-readable text. */
  /* Q round: ranks show as plain numbers, no badge / "rank #". */
}

/** Dictionaries keyed by locale. */
const DICTS: Record<Locale, Record<string, string | undefined>> = { 'zh-CN': ZH, 'en-US': EN }

/**
 * A round: CJK ↔ Latin auto-spacing. Chinese and Latin scripts sit flush
 * together after interpolation ("Web Search首页"), which the user finds
 * unreadable; this inserts ONE space at each CJK↔(letter/digit) boundary, in
 * both directions. Existing spaces are never doubled, and CJK PUNCTUATION
 * (，。、！？…) is intentionally NOT in the class — "设置，Web" needs no space
 * after the comma. Pure-EN and pure-CJK strings pass through unchanged.
 * @param text - translated text.
 * @returns the text with CJK↔Latin boundaries spaced.
 */
export function spaceMixed(text: string): string {
  const CJK = '\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff'
  return text
    .replace(new RegExp(`([${CJK}])([A-Za-z0-9])`, 'g'), '$1 $2')
    .replace(new RegExp(`([A-Za-z0-9])([${CJK}])`, 'g'), '$1 $2')
}

/**
 * Pure resolver for one i18n key at a given locale — the same lookup `t` uses
 * inside the provider, exposed WITHOUT booting a React provider so tests and
 * the `navLabels` build gate can assert the iron-rule nav labels. Falls back
 * ZH, then the key itself, then spaces CJK↔Latin boundaries.
 * @param key - the i18n key.
 * @param locale - target locale.
 * @returns the resolved text.
 */
export function i18nText(key: string, locale: Locale): string {
  return spaceMixed(DICTS[locale][key] ?? ZH[key] ?? key)
}

/** Values available through {@link useI18n}. */
export interface I18nValue {
  /** Active locale. */
  locale: Locale
  /** Switch the display language. */
  setLocale: (locale: Locale) => void
  /** Translate one key. */
  t: (key: string) => string
  /** Translate one key, interpolating `{name}` placeholders. Omit values to leave placeholders verbatim. */
  tf: (key: string, values?: Readonly<Record<string, string | number>>) => string
}

const I18nContext = createContext<I18nValue | undefined>(undefined)

/**
 * Provide the active locale and translators to the whole console.
 * @param props - child tree.
 * @returns the provider.
 */
export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setStored] = usePref<Locale>(PREF_KEYS.locale, 'zh-CN', oneOf(LOCALES))
  // Host → SPA locale broadcast (locale-bridge.ts): a language switch
  // persists the pref and re-renders the sidebar, but the already-mounted
  // plugin SPAs seeded their own locale copy once at mount and would keep
  // speaking the stale language. Publish on every locale change (the
  // first run seeds iframes registered after the host booted).
  useEffect(() => { publishHostLocale(locale) }, [locale])
  // A round: every visible string leaves through these two funnels with
  // CJK↔Latin boundaries spaced (spaceMixed). `tf` re-runs it AFTER
  // interpolation — the spacing can only be known once the `{name}` value is
  // in ("Web Search" + "首页" → "Web Search 首页").
  const t = (key: string): string => spaceMixed(DICTS[locale][key] ?? ZH[key] ?? key)
  const tf = (key: string, values?: Readonly<Record<string, string | number>>): string => spaceMixed(t(key)
    .replace(/\{(\w+)\}/gu, (match, name: string) => values !== undefined && name in values ? String(values[name]) : match))
  return (
    <I18nContext.Provider value={{ locale, setLocale: setStored, t, tf }}>
      {children}
    </I18nContext.Provider>
  )
}

/**
 * Read the active locale and translators.
 * @returns the i18n value.
 * @throws when used outside {@link I18nProvider}.
 */
export function useI18n(): I18nValue {
  const value = useContext(I18nContext)
  if (value === undefined) throw new Error('useI18n must be used inside I18nProvider')
  return value
}
