# aek-quick-prompt

`@cheezmil/aek-quick-prompt` — **A2 本地专用** 插件。把 aekqp（cheezmil-toolbox）的
quick-prompt 页面搬到 AEK：config / 提示词文件 / LLM 后端配置全部走 **host 侧 REST**，
窗口化工作流（全局快捷键 `Shift+Alt+D` 弹出新窗口 + 触发点击粘贴引擎）由
**aek-desktop aux-window** 承载。

> 本包与姊妹包 [`aek-translate`](../aek-translate/) 共享同一数据根
> `<slotHome>/quick-prompt/`（aekqp 原本的 `~/.aek/current/quick-prompt/`，
> 经 `@cheezmil/coraek/home` 的 `aekHomePath('quick-prompt')` 解析，**不含任何硬编码路径**）。

## 三个面（dual + web-ui）

| 面 | 说明 |
| --- | --- |
| 进程内 Cordis service | `apply()` 注册 `ctx.quickPrompt`（`QuickPromptService`），随 fiber 自动销毁 |
| REST 路由 | 前缀 `/api/aek/quick-prompt`，挂在 `ctx.webServer` 缝上（headless 时 no-op） |
| Web-UI SPA | 前缀 `/ui/quick-prompt`（`src/web-ui.ts`）托管 `vite build` 产物 `dist/`（MIME 表、越界 403、SPA 回退、非 GET/HEAD 405、裸前缀 302；dist 未构建时 404 `spa-not-built`） |

### REST 路由（`src/routes.ts`）

```
GET  /api/aek/quick-prompt/meta                 # 协议 + dataRoot + hosts 标记
GET  /api/aek/quick-prompt/config               # 读 config.yaml（与默认值合并）
PUT  /api/aek/quick-prompt/config               # 合并补丁写回
GET  /api/aek/quick-prompt/llm-config           # 读 config-llm.yml（key-free 视图在 /translate/meta）
PUT  /api/aek/quick-prompt/llm-config           # 写回
GET|PUT|DELETE /api/aek/quick-prompt/file?path= # 提示词文件读写删（相对路径必须留在数据根内，
                                                # 越界 → 403 path-escape，与 aekqp 的“拒绝越界路径”一致）
GET  /api/aek/quick-prompt/directory?path=      # 列目录
GET  /api/aek/quick-prompt/next-filename?path=[&ts=1]
GET  /api/aek/quick-prompt/latest-filename?path=
```

未知子路径 → `404 unknown-route`；方法不符 → `405`（带 `Allow` 头）。

### Web 面（BQ19-4，完成）

`web/`（React19 + monaco，1:1 移植 aekqp 页面；已剔除全部 Vue/Pinia/element-plus 依赖）由 vite 构建到 `dist/`
（asset base `/ui/quick-prompt/`），`src/web-ui.ts` 的 `registerQuickPromptWebUi` 以
PREFIX 路由 `/ui/quick-prompt` 托管（`aek-ui-gallery` 的 serveGallery 模式：
MIME 表、越界 403、SPA 回退、非 GET/HEAD 405、裸前缀 302 → `/`；`dist/` 缺席时
返回 404 `{code:'spa-not-built'}` 而不是崩溃）。
SPA 内所有 `electronAPI` 调用都映射到上面的 REST（`web/src/api/host-api.ts`），
窗口 / 剪贴板 / 触发点击操作走 `window.aekAux` 桥（electron 侧，BQ19-6），
webui 下优雅降级（navigator.clipboard / no-op）。LLM 翻译走
`POST /api/aek/translate/translate`（宿主侧执行，**不跨包 import**，provider 密钥
永不进浏览器）。

## 数据与安全

- 数据根：`<slotHome>/quick-prompt/`（aek slot = `~/.aek/current/quick-prompt/`，
  next slot 在 next 数据根下）。首次 `ensureSeeded()` 只补缺失的
  `config.yaml` / `config-llm.yml` / `pages/quick-prompt-in-any-program/md/` /
  `prompts/`，**永不覆盖**已有用户数据。
- 敏感数据（提示词历史、LLM API key、`fixedPromptDirPath` 等）**只存在于用户机器上的
  数据根**，仓库里只发空默认值（clean defaults），`.gitignore` 排除数据根。
  本包 A2 + `private: true` 双保险，永不进入 npm / release 发布清单。

## 分类规则（A2）

- `aek.distribution` = **A2**：完全本地使用，自动发布到 npm / release 时**必须完全排除**。
- `private: true` 是第二道独立保险。
- 校验：`node scripts/aek/verify-build-rules.mjs`；`node scripts/aek/plugin-class.mjs publish-list` 不列出它。
- **改成 A1 必须先得到用户允许**：
  `node scripts/aek/plugin-class.mjs set aek-quick-prompt A1 --reason "..." --confirm`。

## hosts 标记（webui / electron）

`aek.hosts = { webui: true, electron: true }`：

- **webui**：REST + `/ui/quick-prompt` SPA 由 host web server 托管，可在 aek-web 控制台内使用。
- **electron**：aek-desktop 的 aux-window 以新窗口承载（原快捷键 `Shift+Alt+D` 弹出，
  触发点击自动粘贴引擎 BQ19-6），窗口按钮经 `window.aekAux` 桥接。

## 构建 / 验证

```bash
cd aek-repo-root              # 仓库根（pnpm-workspace.yaml 所在目录）
pnpm install                          # 链接 workspace 依赖
pnpm --filter @cheezmil/aek-quick-prompt build      # tsc → lib/ + vite build → dist/
pnpm --filter @cheezmil/aek-quick-prompt typecheck  # tsc --noEmit
npx vitest run packages/aek/coraek-plugins/aek-quick-prompt/tests/
```

## 现状

- host 面已完成并验证（`tests/quick-prompt-service.spec.ts` 14/14 绿）。
- Web 面已完成并验证：`web/` SPA + `src/web-ui.ts` `/ui/quick-prompt` 路由 +
  vite 构建（`dist/` asset base 正确）+ `tests/web-ui.spec.ts` 9/9 绿；
  llm 页已切到宿主 REST `host.translate(...)`（无 axios，密钥不进浏览器）。
- `bin/` aekqg CLI 暂未实现（A2 本地包，CLI 面按需补）。
- 尚未挂进 `coraek-profile/cordis.patch.yml`（BQ19-7 统一接线）；desktop
  aux-window + 触发点击引擎属 BQ19-6。
