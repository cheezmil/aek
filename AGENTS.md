# AGENTS.md — Agent Enhance Kit (AEK)

> 本仓库的最高优先级协作约定。任何 AI agent 动手前先读。
>
> **事实冲突时的优先级：源码现状 > 本文件 > `scripts/aek/upstream/scope.mjs` > 用户本地自定义的项目笔记。**
>
> 笔记是历史记录、会过时；发现不一致一律以源码为准，并顺手把过时笔记标注或清掉，不要照着旧笔记继续干。

---

## 1. 这个项目是什么（先搞清楚目的）

AEK 致敬 `deepseek-harness`（简称 dsh）：主要采用了 dsh 优秀的 cordis 运行时架构 ，是一次性分叉，不是 dsh 的长期下游 ：

- 保留 dsh 的 **cordis 运行时架构**（coraek 建立在它之上，这部分一个都不能少）
- 几乎完全重构过 **web** 和 **desktop**，更节省运行内存，让webui和desktop能同时运行。
- 加了 **aek 插件体系** 和 **coraek 架构**，相较于ztools这类插件工具，最大的区别就是能够极大程度地节约运行时内存，能够在浏览器中运行以便给服务器使用，避免成千上万个插件都多一份nodejs运行时让内存爆炸。

不需要「追平上游」，不需要把 dsh 的全套 CI / 文档站 / 双语规范 / 发版史搬回来。**目标是让 aek 自己写的代码能跑、能测、能发版。**

## 2. 上游边界（判断「这个东西要不要」的第一依据）

- **不持续同步 dsh 上游**，不做长期同步机制（用户 2026-11-05 定调）。
- **cordis 运行时架构必须完整保留**：`vendor/**`、`packages/typert/**`、4 个 `cordis-*` 扩展、`packages/aek/base/coraek/**`、cordis 契约脚本与测试。
- **唯一真源**：`scripts/aek/upstream/scope.mjs`（`KEEP` / `DROP` / `DOC_GATES` 三张表）。改边界先改它，再跑 `node scripts/aek/upstream/scope.mjs --check`。
- 已裁决：`.github/` **不恢复**（aek 没有 GitHub Actions）；`docs/` 治理层已删 251 文件 / 4.7MB，只剩 2 个文件。
  （**X5 轮 2026-11-16 用户裁定修订**：允许**新增且仅新增** electron 云构建 workflow（`.github/workflows/electron*.yml`，多平台矩阵产物进 GitHub release、手动触发）；dsh 治理层 CI 仍然绝不搬回。）
- **禁止为了让保留下来的 dsh 门禁变绿，而搬回 dsh 的文档 / CI / 测试夹具。** 这是本项目反复踩过的坑。
- `docs/cordis-api/inherited.md` 不是文档站页面，是 typert 测试逐字节比对的 **cordis 契约快照**，必须保留。

### 2.5 命令面（硬规则，2026-11-12 用户立规——写给读仓的每一个 AI）

本仓的命令命名空间是**机械强制**的（`scripts/aek/verify-command-namespace.mjs` + `dev-cycle verify` 内嵌），读仓先记住四条口径：

1. **本仓唯一的操作员命令是 `aek`**（`@cheezmil/coraek` 的 bin：`aek web` / `aek runtime` / `aek external` …）。能力 CLI 均为 `aek*` 前缀：`aekws`（web 搜索）、`aekpm` / `aek-prompt-manager`（提示词管理）、`aeksm`（skill 管理）。
2. **本仓永不发、不链、不调用任何 `dsh` 前缀命令**。`dsh` 是**真 DeepSeek Harness 软件**的命令（用户机器上与本仓共存，是另一个产品）；仓里出现 `dsh web` 之类 shell 命令一律视为**上游分叉时代的过时措辞**，实际动作面 = `aek` 命令族或 `node scripts/aek/launch.mjs`。
3. `@deepseek-ai/dsh-*`（含 `apps/cli` = `@deepseek-ai/dsh`）只是**分叉壳的内部包名**（历史 fork 产物），不构成命令面；壳包已摘掉全局 bin（不再向 PATH 发任何命令）。
4. `python/`、`snapshots/` 等**上游资产**文档里的 `dsh` 命令措辞 = 真 DSH 软件的合法上游描述，**不**强改；但 aek 活面（本文件、根 README、`scripts/aek/**`、`packages/aek/**` 的 README/AGENTS）**禁止**出现 shell 命令形态的 `dsh` 前缀。发现即改，并跑 `node scripts/aek/verify-command-namespace.mjs`（只读）确认。
5. **命名边界 + `aeknext` 运行器（双树 CLI 隔离）**：`aek*` 前缀只是 AEK **自家**能力 CLI 的命名惯例（`aek{能力名}`）；**第三方 / 个人插件自由命名**（只占不冲突的命名空间即可），**机械上唯一被禁的是 `dsh` 前缀**（`verify-command-namespace` 维持只禁 `dsh`，**不**反向强制 `aek` 前缀——隔离机制必须名字无关）。
   - **`aeknext` 是「work 树 / next 槽运行器」**：一个**开发期专用工具**（`scripts/aek/aeknext.mjs`），**不是**随发能力 CLI、**不是**「并存命令」，也不进发布 / 安装清单。它是**唯一**进入 work 树 CLI 的入口：`aeknext <cmd> [args…]` 运行 work 树的 `<cmd>` bin，并注入 `AEK_HOME`=next 数据根（命令集从 `packages/aek/` 各包 `bin` 字段自动发现，名字无关）。
   - **bare 名（`aeksm` / `aekws` / …）永远钉在 current 槽**（release 树软链或全局 packed 安装，落 `~/.aek/current` 数据根）；`aeknext <cmd>` 则跑**work 树**的同名命令、落 next 数据根。二者在 PATH 上**不并存**（bare 名一个名字只有一个目标），`aeknext` 提供的是「显式够到 work 树」，不是「两个 aeksm 并排」。装机：`node scripts/aek/aeknext.mjs link --yes`；只读查命令集：`aeknext registry`。

> 命名面漂移检测 = 该脚本的 `command-surface` 面（断言本注释节存在 + 扫 aek 活面的 `dsh <命令>` 形态），已内嵌 `dev-cycle verify`。

## 3. 测试与门禁：哪些要管、哪些不用管（AI 自行判定，别把技术取舍抛给用户）

**实测现状**：全仓 1670 个 `*.spec.ts`（`packages/` 1503、`scripts/` 145、`apps/` 22），**全部是随 dsh 分叉保留下来的**（dsh 治理层、非关键面）；aek 自有代码 `packages/aek/` + `apps/aek-desktop/` 共 304 个源文件，**0 个自有 spec**。所以「全绿」不是本项目的目标，也不要拿 dsh 的失败数当项目健康度。

**判定口径：这个测试/门禁验证的是不是「AEK 自己写的代码」或「cordis 运行时契约」？**

| 类别 | 要不要管 | 例子 |
|---|---|---|
| aek 自有代码的行为测试 | **要管**（且目前缺失，值得补） | `packages/aek/**`、`apps/aek-desktop/**` |
| cordis 运行时契约 | **要管** | `scripts/cordis-*`、`packages/typert/**`、`verify-cordis-config`、`verify-cordis-inspect-catalog`、`gen-cordis-inspect-catalog` |
| 代码质量门 | **要管** | `pnpm run lint`（当前 0 错 0 警告）、`pnpm run typecheck` |
| dsh 治理层 spec | **不用管** | CI workflow（`.github/`）、文档站/双语翻译、session 持久化变更史与发版记录、子系统页面、dsh 文档写作规范 |
| 需要网络 / 外部快照的 dsh 用例 | **不用管**（除非 aek 自己依赖它） | 上游 API 快照、snapshot 比对 |

这些「不用管」的用例在 aek 里**没有对应产物**，红了属于「上游门禁不适用」，**不是 bug**。处理规则：

- 优先在 `vitest.config.ts` 的 `aekExcludedDshDocSpecs` 里**登记排除**，**不删 spec 文件**（`run-gates.ts` 的门和 lint baseline 仍引用它们）。
- `run-gates.ts` 的 `docSyncLeafGates()` 里约 17 个 dsh 文档门只在 dsh 的 `doc-sync` / `ci-static` 聚合里跑，**aek 不跑这些 mode**。若将来要跑 `check:all`，逐条摘，且**别连 `cordis-inspect-catalog` / `tool-catalog` / `config-catalog` / `tsconfig-paths` 这些代码契约门一起删**，并同步改 `run-gates.spec.ts` 里硬编码的 gate id 期望。
- 已排除：`scripts/doc-standard.spec.ts`、`scripts/persistence-developer.spec.ts`、`scripts/translation-prompt.spec.ts`。

**常用验证**：`pnpm run lint`、`pnpm test`（= build:native-system + vitest run）、`pnpm run typecheck`、`node scripts/aek/upstream/scope.mjs --check`。`pnpm run check:all` 会跑 dsh 聚合门禁，结果里的 dsh 文档门红按上表忽略。

> **不要让用户裁决技术细节。** 测试取舍、门禁增删、夹具是否恢复，一律按本文件自行判断并执行，在结果里写清依据即可。只有**不可逆或涉及外部系统**的动作才需要确认：`npm publish` / 发布、删除用户文件、推远端生产、系统级配置改动。

## 4. 代码与架构

- **数据目录的位置由清单决定，不由代码推导**：`<容器>/aek.json5`（默认 `~/.aek/aek.json5`，清单 v1）记录每个槽的数据根、`backups/` 以及槽内各目录（`dirs`）。要搬家——插一层父文件夹、换外置盘、给某个目录改名——**只改这个文件**。代码里只允许通过 `@cheezmil/coraek/home`（`resolveAekHome` / `aekHomePath` / `aekBackupsPath`）与 `@cheezmil/coraek/slots`（`slotHome`）取路径；`join(..., 'current')` 这类推导一律禁止，`scripts/aek/verify-aek-home.mjs` 会拦。查看/校验/生成清单：`node scripts/aek/paths.mjs [show|check|init]`（默认只读）。
- **双槽之间互传什么是封闭白名单，由代码定死，不是用户声明**：`promote.mjs` 的 `CATALOG`（skills/registry/prompts/mcp/preferences/plugins/permissions/websearch）= 开发流 next→current 的**全部**互传内容。槽数据根里的**其他目录是外来数据**（例如用户在 `<槽>/aekcdp/` 放自家工具的数据）：不晋升、不迁移、不校验、不搬动，AEK 对它们是惰性的。要给 AEK 新增一个「要随双槽走」的目录 = 改 `promote.mjs` 的 `CATALOG`（+ 必要时清单 `dirs:` 表），**没有用户侧的开放声明口**（不要加 `promote:` 自定义节之类的机制）。
- **禁止硬编码任何绝对路径**——项目面向全球用户。源码与配置里的路径一律相对仓库根、由运行时解析；本文件同样不写开发者本机的绝对路径（笔记目录、临时目录、clone 目标等一律由使用者当轮提供，不预设）。**同样禁止出现任何真实用户名**：`/Users/<人名>`、`/home/<人名>`、`C:\Users\<人名>` 在代码、注释、文档、测试夹具、生成模板里都不允许——注释会进 fork 和截图，夹具会把作者身份固化进仓库，模板会把作者家目录复制进每个用户的数据目录。占位写 `<user>` / `~` / `$HOME` / `%USERPROFILE%`，测试用 `tester` / `fixture`。`node scripts/aek/verify-user-paths.mjs`（`pnpm verify:user-paths`）会扫 AEK 自有目录，`--all` 可扫全仓做人工复核，`--artifacts`（`pnpm verify:user-paths:artifacts`）再扫一遍构建产物。
- **模块 id 是会被原样发布的字符串**：bundler 把样式表的**绝对路径**当虚拟模块 id 时，Rolldown 会把 id 写进产物的 `//#region` 注释，等于把打包者本机的家目录发给每个用户。进入模块 id 的路径一律相对化（客户端 CSS 相对仓库根、DevTools CSS 相对前端根），并在 `load()` 里还原成绝对路径；按 id 做后处理匹配的地方（如图片内联）必须复用同一套 id 生成函数。
- **改 dsh 原来源码，优先 `@cheezmil/coraek`）**；cordis 插件能做到的都在插件层做，实在解决不了才直接改源码。注意：cordis 插件是**运行时**扩展点，管不到 vitest spec 和 `run-gates` 这类构建期门禁，别硬套。
- 插件接口分层：**CLI 必须**（`aek{能力名}`，入口 `bin/*.mjs`）、**MCP 只有 `aek-mcp-gateway` 需要**、**REST 可选**。
- **插件受众分类（A1 / A2，硬规则）**：每个 `packages/aek/**` 的包都必须在 `package.json` 声明 `aek.distribution` —— `A1` = 将来发布到互联网给全球使用；`A2` = 个人独享的插件，不对外公开（exclusive）。**只有这两类，没有第三类、没有默认值、没有兜底**：未声明或非法值直接**编译不通过**（`verify-build-rules.mjs`），`launch.mjs` 在启动期也拒绝加载并给出提醒。
- **A2 绝不发布**：`scripts/release/families.ts`、`scripts/release/verify.ts`、`scripts/aek/cicd.mjs` 与 `plugin-class.mjs publish-list` 都会把 A2 完全排除出 npm / release；`private: true` 是第二道独立保险。A1 ↔ A2 的变更**必须先询问用户、未经允许不得更改**；唯一写入口是 `node scripts/aek/plugin-class.mjs set <pkg> <A1|A2> --reason "..." --confirm`，每次变更写入槽内审计日志。
- **i18n 硬规则（2026-12-09 用户立规）**：aek 本体、官方插件、社区插件**必须支持 i18n，至少要有简体中文（`zh-CN`）和英文（`en-US`）——缺任一门直接 CI 不通过；独享（A2）插件不做要求**。机器强制面：每个公开（A1）插件包在 `package.json` 声明 `aek.i18n.locales`（两个都必须有，没有默认值）并**为每个声明的 locale 配一个非空 `i18n/<locale>.{json|yaml|yml|ts|tsx|js|mjs}` 资源文件**（「声明 → 发货」，JSON 资源必须解析为非空对象）；本体（aek core）的 i18n 面 = 控制台双语文案 `apps/aek-web/src/i18n.tsx`，须通过 `scripts/aek/verify-i18n.mjs`（zh-CN + en-US 全键对齐）。三道门禁：`node scripts/aek/verify-build-rules.mjs`（`i18n` gate，编译期拦下）、`scripts/aek/cicd.mjs`（`i18n` stage，发布链 CI）、`scripts/aek/rules-selftest.mjs`（证明门禁真的会红）。判定读自 `@cheezmil/coraek` 的 `checkPluginI18n`（唯一真源，规则不复制）。
- **能力与宿主的运行时关系分三类，不能一句「独立进程 + 通法」盖住**（2026-11-12 用户订正，别再写错）：
  1. **我们自己的 TS/JS AEK 开源插件**（`aek-websearch` / `aek-prompt-manager` 等，带 `main` / `exports["."]` 进程内入口、`aek.cordis: true`）→ **共享 coraek 宿主 Node 运行时（进程内）**。这是默认且最省内存的形态；用户可**选择性**共用运行时进一步降低常驻内存，不必每个插件单开一份 Node 进程。**这类不走 `external-supervisor`，也不是「外部能力」**。
  2. **强 copyleft 外部 provider**（AGPL / GPL，如将来的 Fury）→ **必须独立进程 + 通法**，理由是**许可隔离**：宿主不写任何具体上游、不搬对方代码、不分发对方二进制进宿主进程。
  3. **原生语言能力**（Go / Rust 等）→ 自身运行时**架构上无法共享 JS 运行时**，故**各需一份独立进程实例**，同样走通法协议，但理由是**运行时不兼容**（不是许可）。

  通法 = `aek-capability/1` 描述符 + `@cheezmil/coraek` 的 `external-supervisor`（单例采纳、SIGTERM 不升级、attach 实例只报不杀），**只服务于上表第 2、3 类（即所有「独立进程」形态）**。独立进程接入包在 `package.json` 声明 `aek.external` 块（`spdx` 自报许可 + `attach` 进程边界），**禁止带 `main` / `exports["."]` 的进程内运行时入口**（允许 `bin`）——这道门禁专门防「独立进程类偷跑进宿主进程」；`verify-build-rules.mjs` 的第四道门禁 `external` 会拦下违规。宿主渲染合规文案用「固定模板 + provider 自描述数据」，不把上游事实硬编码进前端。任何新增 AGPL 项目先做本通法、后加数据。
  第 1 类的运行时拓扑是**用户可显式选择**的（2026-11-12 选择性共用运行时轮）：TS/JS 能力包在 `package.json` 声明 `aek.runtime` 块（`share` 缺省为开 = 进程内共享宿主 Node 运行时、最省内存；`isolate.bin` 声明可被 spawn 的独立进程入口）。操作者可用 `aek runtime` CLI（`list` / `status <id>` / `set <id> share|isolate --confirm`）把单能力切到 isolate，选择持久化在 `<AEK_HOME>/runtime-modes.json5`；判定优先级 **license-forced > runtime-forced > user-select > default-share**（②③ 恒 isolate 不可选；① 类即使已被 boot 注册进 provider registry 也保持 user-select，share/isolate 可往返）。`external` 门禁的 runtime 面校验 `aek.runtime` 合法性（isolate 必给 bin；share 保留进程内入口；不得与 `aek.external` 并存）。isolate 形态复用通法 + external-supervisor spawn，**零新协议**（唯一扩展：`attach.cwd` 可选字段——包内相对 bin 由 cwd 定位，`command` 保持相对 shell-free；boot 期宿主经 `capability-api` 接线自动 register/spawn store 里 isolate 的 ① 类能力，特性调用桥 pending）。
  **v2 多租户容器模型（X2 轮 2026-11-15）**：`runtime-modes.json5` 升版到 **v3**（`{version:3, modes, assignments:{capability:runtimeId}, labels:{runtimeId:string}, containers:{runtimeId:true}}`）——独立运行时不再是「一能力一进程」，而是**多租户容器**：一个容器（`runtime{n}` 自动编号，0 号 = 宿主）可承载多个 capability；声明 `aek.runtime.isolate.bin` 的能力**独占**其容器（排他性在 `moveCapability` / `resolveRuntimeGroupAttach` 双向强制），未声明自定义 bin 的容器用通用 runner（`node <genericIsolateBin()>`，cwd = 首个成员的包目录）。旧 v1 行（capability-keyed）在 boot 与 schema step `runtimes-v2`（`SCHEMA_VERSION=4`，幂等）中迁移 / 剪除；supervisor provider key 从 cap-key 换到 runtime-key。宿主操作（重启后端等）经**操作账本** `<AEK_HOME>/plugin-ops.json5`（`coraek/ops`：`appendOp` / `updateOp` / `listOps`，最多 100 条）+ `GET /api/aek/ops` + 宿主 boot 钩子 `markHostRestartOps` 闭环：宿主内插件的重启 = 排队 op（`pendingHostRestart`），独立容器插件的重启 = LIVE 容器重启，前端轮询账本渲染步骤管道 + 百分比（webui 内悬浮组件，见 §5 原生对话框禁令）。
- 插件从 `@cheezmil/coraek` 的类型入口导入 `Context` / `Volatile` / `ClientContext`，**不直接 import cordis**。
- `aek-for-dsh` 是 `cordis.patch.yml` **bundle**（一次注册所有 aek 插件），不是插件，不承担 `apply(ctx)`。
- 不凭空造 `aek-core` 之类中间包；`aek-base`/coraek 只做身份层与类型 re-export，不放业务逻辑。
- `vendor/*/src/` 不要随手改；确需改要按 `vendor/README.md` 的流程记录。

## 5. Electron / 桌面

- 成品必须在 **Spotlight 和 Finder 里显示为 `AEK.app`**，不能是默认的「Electron」。
- 本地 macOS 开发只准用 **自签名开发证书 / 自定义开发签名身份（self-signed development identity）**——在钥匙串里自己创建，可用 `AEK_SIGN_IDENTITY` 指定名字或 SHA-1；未指定时从 `security find-identity -v -p codesigning` 自动发现自定义身份（Apple 签发的 `Apple Development` / `Developer ID` 会被跳过）。**禁止 adhoc「临时匿名」签名**：`node scripts/aek/verify-build-rules.mjs` 在编译期（tsc / electron-builder / host 启动）就拦下，并返回友好提示引导开发者在本地创建自签名开发证书（`node scripts/aek/signing-identity.mjs guide`）。**证书名与指纹绝不写进源码**——每个开发者一张，项目面向全球用户。打开时不能出现「无法打开，你应该将它移到废纸篓」。
- **只能有一个 AEK.app 实例**
- **壳实例检查 = `node scripts/aek/shell-instances.mjs`（W 轮 2026-11-15，机器强制面）**：起任何壳之前先跑 `--check`（同一槽的 production 安装与 dev-variant 包算同一槽，>1 个壳主进程即违规）。**禁止 `open -a AEK`**——本机注册了多个 `AEK.app` bundle（`~/Applications/AEK.app` + `~/.aek/<槽>/dev/AEK.app`），LaunchServices 可能解析到 dev-variant，拉起重复实例；一律用**显式 bundle 路径**启动。已内嵌 `dev-cycle verify`（`shell-single-instance` 面，只读，违规不自动杀）。
- **webui 调试面 = Electron 壳，禁止系统浏览器（2026-11-15 用户立规）**：调试 / 验收 AEK 的 web UI 一律走槽自己的壳（`next` 槽 = next 壳，CDP 端口可用，`capture-ui.mjs` 截图就驱动它；`current` 槽 = 成品壳）。Windows / macOS 视为必有桌面，直接起壳；Linux 自动检测桌面环境（`DISPLAY` / `WAYLAND_DISPLAY` / `XDG_SESSION_TYPE`，任一非空 = 有桌面），有桌面起壳、纯命令行跳过（只打印 URL）。`dev-web` 已内建：`next` 槽宿主强制 `--no-open` + 复用运行中的 next 壳 / 自动起壳（`--no-shell` 逃生门）；服务器场景（裸 `aek web` 部署）保留上游开浏览器行为，不属于「调试」。
- **调试时禁止触发系统默认浏览器打开 AEK 网页（2026-11-15 用户立规）**：AI / 操作员手动起宿主后端一律 `node scripts/aek/launch.mjs --slot <槽> web --no-open`（`launch.mjs` 会转发额外参数；漏 `--no-open` 宿主就 `open` 系统浏览器，反复弹窗）。`dev-web` / `dev-shell` 流已内建强制，此规则针对**手动散跑**的 `launch.mjs web` / `aek web` 形态。
- **禁止任何 Electron 原生对话框（2026-11-15 用户立规，X2 轮）**：不允许用 Electron 调出任何系统原生 `dialog`（confirm / messageBox / 提示 / 询问）——我们是以 webui 为主的桌面壳，不是所有用户都有桌面环境；确认、提示、进度一律走**控制台内的悬浮组件**（行内确认条、notice 行、操作进度管道 `useOps` / `OpsPipeline` / in-flight 管道）。Electron main 进程 `import` 面禁止引入 `electron` 的 `dialog` 模块（`registerApplicationMenu` 等其余 menu API 不受限）；`window.confirm` / `alert` 在 web 代码里同样禁用。
- 启动、重启、验证优先写 **`.mjs` 脚本**，不要每次手敲长命令。

### 一级侧边栏条目标签铁律（2026-12-09 m05137 用户立规）

- **组与条目是两层不同概念**：L0 叫**根组**（收藏项 / 官方插件 / 社区插件 / 独享插件 / 其他，五恒显，空组也保留）；L1 = 族文件夹（纯折叠收纳）；条目挂在 L1 下。**任何组 / 条目的显示名不得与其所属组同名**（如「Web Search」组下不再出现第二个「Web Search」条目）。
- **条目标签只写两个字的固定词**：每个家族的 **home 条目**只显示「首页」（zh）/ "Home"（en），**设置条目**（任意 `*Settings` 面板）只显示「设置」/ "Settings"——绝不用家族名。由纯模块 `apps/aek-web/src/nav-labels.ts`（`NAV_HOME` / `NAV_SETTINGS` / `isSettingsEntry` / `entryLabelKey`）单一真源。
- **双强制（违规即 CI test 失败 + 编译不通过）**：
  - 预编译文本门 `node scripts/aek/verify-build-rules.mjs --only navLabels`（`navLabels` face：断言 i18n.tsx 里 `nav.home` / `nav.settings` 固定字面量 + nav-labels.ts 契约 + Sidebar 接入 + NavTree 无级别差异字号）；
  - 行为 spec `apps/aek-web/tests/nav-labels.spec.ts`（无家族名与固定词碰撞、每个 plugins 家族必有 `*Settings` 路由、home/settings 标签解析契约）。
- **树各级图标 / 文字统一大小**（13px icon + `text-2xs` 标签），不准一大一小。

## 6. 工程流程

- 所有命令**先 cd 到仓库根**再执行。
- **git 提交/推送（工具分层）**：`cqg` 是**作者本机的个人工具**（多平台 token 注入 + exclude 校验），**不是仓库依赖、不随仓分发**。全球开发者 clone 后没有 cqg：**直接用裸 `git`，不要安装、不要寻找 cqg**，「禁止裸 git」的限制只适用于装了 cqg 的作者本机。本机有 cqg 时优先走它：非交互提交 `cqg acp --all -m "..."`；只推不提交 `cqg push-only`；其它 git 操作 `cqg git <args> --platform <name>`。仓内脚本（`scripts/aek/git-runner.mjs`）同一分层：检测到 cqg 优先、缺 cqg 自动回落裸 git——**所有脚本必须在全球 clone（无 cqg）上可跑**。
- 脚本 **不带参数默认必须是安全的只读 / dry-run，零副作用**；`--prune` / `--copy` 之类改变状态的操作必须显式 `--yes` 才生效。dry-run 要逐行确认没有漏网的真实执行点。
- 改动用户级 / 系统级配置文件（shell 启动文件、工具配置目录、系统配置等）前**先留 `<原文件名>.bak.<时间戳>-pre-edit` 备份**；同类提权操作合并成一次授权，需要 sudo 就直接 sudo。

### 双槽开发循环（硬规则，2026-11-11 确立）

- **开发 / 验收一律先在 `next` 槽做**（`node scripts/aek/launch.mjs --slot next dev-web`），不要直接在 `current` 上试改动。
- **开发 / 验收 CLI（能力包）用 `aeknext` 运行器**（`aeknext <cmd> [args…]`）：它把 work 树的同名命令跑在 next 数据根，**绝不碰 current 槽**；bare 名永远钉在 current 槽（release 树软链，口径见 §2.5 第 5 条）。装机一次 `node scripts/aek/aeknext.mjs link --yes`，只读查命令集 `aeknext registry`。
- 验收通过后执行收尾：`node scripts/aek/dev-cycle.mjs`（默认只读出计划）→ 确认后 `node scripts/aek/dev-cycle.mjs run --yes`。
- 收尾的四步顺序**不可换**：先备份并卸载两槽 LaunchAgent（`KeepAlive=true` 会把刚停掉的后端拉回来）→ `slots.mjs --stop-all --yes` 让端口空闲 → `promote.mjs --yes` 把 next 的新配置同步进 current → `slots.mjs --only aek --yes` 只起 current，再把 current 的 LaunchAgent 装回自启动。
- **最终状态只允许一个实例：`current`**。禁止长期双实例；开发期临时双开用 `slots.mjs --both --yes`，收尾时必须恢复。
- `node scripts/aek/dev-cycle.mjs verify` 是只读门禁：检查双实例、next 自启动残留、current 是否在跑，以及全部编译期规则；开发期用 `verify --dev` 豁免双开。
- 文字规则写在 AGENTS.md，**机器可执行的那一半在 `scripts/aek/verify-build-rules.mjs`**：`build.mjs`、`packageApp()`、`launch.mjs` 都会调用它；文档改了而脚本没改，等于规则没立。
- 需要提权的注册类操作（如 launchd bootstrap）在沙箱内会失败，需在沙箱外执行并自检。
- **已知上游缺陷（2026-12-30 已随剔除轮移除）**：`packages/experimental/ptc-runtime-python` 的 CPython worker 在 macOS 上会因宿主被硬杀变成孤儿并吃满一核（dsh 上游 Discussion #6661，2026-09 起 open 未修）。主防线曾是 `py/bootstrap.py` 的 `_start_orphan_watchdog()`（父 pid 变化即退出）。**该包在 2026-12-30 最小控制台剔除轮（71 包机械闭包）中整体删除**——最小控制台不注册任何 ptc 能力，孤儿风险随运行时一起消失；`scripts/aek/process-guard.mjs --selftest` 已加「包缺失即跳过」守卫，`--check`/`--kill` 的进程巡检不受影响。若将来重新引入 Python 能力运行时，看门狗必须随包恢复。
- 长时间 / 全量测试收尾执行 `node scripts/aek/process-guard.mjs --check` 做只读巡检；发现残留用 `--kill --yes`（SIGTERM 优雅退出，不自动升级 SIGKILL）。改动 Python 引导逻辑后必须跑 `--selftest`（含对照组）确认看门狗仍有效。
- **「以后手动检查」不算解决方案**。反复出现 ≥2 次的环境问题，必须有自动生效的机制（子进程自检、入口隔离等），手动巡检只能当辅助；还要先上网查上游 issue 与开源方案，别只从本机现象推原因。
- **壳重打包 = 仅 electron 层变更才做（X5 轮 2026-11-16 用户裁定）**：壳 asar 只含 electron main/preload（`lib/**` + package.json，≈13.7MB），**不含 webui**——壳窗口 `loadURL(1685)`，UI 由 1685 从 release 树 HTTP 服务。webui / 宿主代码改动（绝大多数轮）**零 electron 打包 / 签名 / 壳重拉**：release 换血 1685 → 在跑的壳自动重载出新 UI（W 轮 reconnect watcher）。仅当 electron 层（`apps/aek-desktop/v0/{src,lib,electron-builder.config.mjs,package.json}` + electron 版本）变更才跑 `desktop.mjs install` 重打包；`isBuildFresh` 指纹含**编译输入**（`src/` + builder 配置 + 应用 manifest + entitlements，**不含派生产物 `lib/`**——CI 云编译同样从 src 自行 tsc，本地重编译 lib 的 mtime 抖动不该让 dist 显得过期；X5 轮 2026-11-16 订正），「fresh 即跳打包」是正确行为，**不要加 install-marker 之类的强制重打包机制**（曾误加，commit `309f5c4c` 已 revert）。壳重打包不是 release 必做步。
- 跑重 CPU 的自检 / 验证脚本时**不要和带短超时的测试并行**（dsh 上游存在 5s 超时用例，CPU 被抢会假红）。串行跑；出现超时先单独复跑该用例，再判断是不是回归。

### AI 自动发布开关（硬规则，2026-11-15 S7 用户立规；2026-11-18 S9 扩双开关）

- 开关事实 = **容器清单** `<AEK_ROOT>/aek.json5`（默认 `~/.aek/aek.json5`）的 `aiRelease` 节 `{ "allowed": boolean, "autoCloseNext": boolean }`——开关是**全局操作员事实**，不是 per-slot 事实（2026-12-29 用户裁定：双槽各一份 `ai-release.json5` 是错误的双重真源，已迁进全局清单）。**按 key 独立缺省**：缺失 / 损坏时 `allowed` = `false`（安全默认关），`autoCloseNext` = `true`（默认开，用户 2026-11-18 裁定）；合法清单缺某 key 只对该 key 落默认，禁止一刀切。旧的 per-slot `<槽>/ai-release.json5` 由 `@cheezmil/coraek/ai-release` 在**首次读/写时一次性迁入清单**（aek 槽值优先）并 unlink 两个旧文件。控制台「运行实例」节的两行开关写它（宿主路由 `GET/POST /api/aek/ai-release`，POST 沿用 428 confirm 规则，支持只改单个开关的部分 patch）；**AI 与发布脚本只读这个清单节判定，不依赖任何宿主在跑**（零依赖读写见 `@cheezmil/coraek/ai-release`）。
- **`allowed` 开 → AI 可自动执行发布链（`release.mjs --yes` + 运行/换槽），不再逐次询问用户**；**开关关或缺失 → AI 每次发布 / 合并进 release 树前必须在对话中征求用户同意**（这正是用户 2026-11-15 要求：别老问，让开关替用户做决定）。
- **`autoCloseNext`（S9）开 → 开发验收完而本轮不发版时，AI 自动关闭它自己打开的 AEK Next 实例（next 槽后端 1687 + next 壳 1688）：跑 `node scripts/aek/close-next.mjs --yes`（内部再读一次开关做门控）**。完整收尾（`release.mjs` / `dev-cycle.mjs run`）尾部的 `slots.mjs --stop-all` 已覆盖 next 实例，close-next 的增量价值在「仅 next 槽未 release」路径；无论哪条路径都**绝不碰生产安装** `~/Applications/AEK Next.app`。
- 该开关是**协作事实**，不是发布管道的一部分：`release.mjs` 本身不读它、不因它自动执行——执行与否由 AI / 操作员决定，脚本保持「显式 `--yes` 才动」的既有纪律；`close-next.mjs` 例外：它的「动」由 `--yes` 显式触发，但**是否允许动手由 `autoCloseNext` 开关门控**（关则拒绝并报告）。
- 措辞去术语化（2026-11-15 S8；2026-12-06 m01224；2026-12-07 m00489 用户裁定修订）：**用户可见文案禁用 git worktree 术语**（「主 worktree / linked worktree」之类），统一说「work 树 / release 树」（m00489 定死，覆盖 m01224「next 树 / current 树」与 S8 旧「开发树 / 稳定树」）；机器层树名（layout 键、env 变量、标识符）随同 work/release，槽名 aek/next 不变；源码注释面向开发者可保留准确 git 术语。

## 7. 笔记与 Todo

- 笔记目录由使用者在会话中给出，属于本机资料、**不在本仓库内**；本文件不预设它的位置，找不到就先问，别猜。
  - 目录内的固定结构：当前待办 `todos/aek-todos.md`；**已完成的 todo 移到 `todos/archive/`**；架构决策/参考放 `references/`；完成记录放 `archive/`。
  - **todo 与 archive 只放在上述子目录里**，不要散落到笔记目录本身、它的上层目录或项目根。
- 用户需求随时会变：**过时或不正确的 todo 及时清理**，不要留着误导下一轮；详情写归档、live 只留指针。
- **易变状态（挂起 / 暂缓 / 停做 / 待建 backlog）一律记在笔记目录 `todos/aek-todos.md`（本仓外），不写进本文件**；本文件只承载稳定规则，某模块当前挂不挂起、做没做，查 todo，不在此逐条标注。
- 用户没明确要求时**不新建 skill**；要写就写在使用者指定的目录下，结构遵循使用者提供的 skill 结构范例（`SKILL.md` + `assets/` + `references/` + `scripts/`），文件夹名**不带 `skill` / `notes` 等冗余词**；主题相近先问用户是否合并成一个。

## 8. 调研与工具

- **上网搜索只用 aek websearch skill**（`aekws`），且要**多次搜索交叉确认**；**禁止 `| head` 截断结果**；未经用户允许不用其它工具联网搜索。可配合 `gh` CLI。
- **遇到不会的先上网搜**，棘手问题主动找解决办法，开源项目致敬（参考其方案），**不要全部自己写**。
- 找 GitHub 仓库就 clone 下来看（必须 `--filter=blob:none`）；clone 到哪个目录由使用者当轮指定（不同操作系统位置不同，不预设）；有 release 就用 release，不要擅自编译；总结时写清编程语言、技术栈、star 数。
- 下载二进制优先 `aria2`，GitHub 资源用 `gh` CLI；装软件默认 Homebrew（mac），Scoop（win）
- 推荐跨平台开源工具时，按**网友评价推荐度 → 热度**综合排序，写明编程语言与真实依据（star / 仓库路径 / 日期），**不要凭印象编造**；默认偏好弱copyleft + 开源 + 原生实现
- 断言版本 / 兼容性等事实前**先检索核实**，拿不准就写「待核实」，禁止凭记忆下结论。

## 其他注意事项
- 必须尽可能地使用json5配置文件