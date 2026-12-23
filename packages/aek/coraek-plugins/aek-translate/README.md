# aek-translate

`@cheezmil/aek-translate` — **A1** 插件（可发布类，将来发布到互联网给全球使用）。把 aekqp（cheezmil-toolbox）的
LLM 翻译页面搬到 AEK。核心设计：**OpenAI 兼容的翻译请求在 host 侧执行**
（Node 原生 `fetch`），用户的 **API key 永远不会进入浏览器 / webui**。

> 与姊妹包 [`aek-quick-prompt`](../aek-quick-prompt/) 共享同一数据根
> `<slotHome>/quick-prompt/`（经 `@cheezmil/coraek/home` 的
> `aekHomePath('quick-prompt')` 解析，**不含任何硬编码路径**）。

## 三个面（dual + CLI）

| 面 | 说明 |
| --- | --- |
| 进程内 Cordis service | `apply()` 注册 `ctx.translate`（`LlmTranslateService`），随 fiber 自动销毁 |
| REST 路由 | 前缀 `/api/aek/translate`，挂在 `ctx.webServer` 缝上（headless 时 no-op） |
| CLI `aekt` | `bin/aekt.js`，直接 import 构建后的 `lib/`（A1 可发布包，无全局安装引导） |

### REST 路由（`src/routes.ts`）

```
GET  /api/aek/translate/meta          # 协议 + dataRoot + hosts 标记 + defaultModelId
                                       # + models[]（key-free 视图：只暴露 hasApiKey 布尔，绝不暴露 apiKey 值）
GET  /api/aek/translate/llm-config    # 读 config-llm.json5
PUT  /api/aek/translate/llm-config    # 写回（非对象 → 400）
POST /api/aek/translate/translate     # { sourceText, from?, to?, modelId, requestOptions?, localInputLimit? }
                                       # → 200 { translation, phonetic, raw, model, attempts }
                                       #   | 400 bad-request | 404 model-not-found | 422 llm-error/llm-timeout/no-api-key
```

未知子路径 → `404 unknown-route`；方法不符 → `405`（带 `Allow` 头）。

### CLI `aekt`

```bash
aekt models                          # 列出可解析后端（key 仅显示 已设置/缺失，不打印值）
aekt translate "hello" --model m1 --from auto --to English \
     --max-tokens 512 --temperature 0.3 --limit 6000 [--json]
echo "hello" | aekt translate --model m1    # 无位置参数时从 stdin 读
aekt config                            # 打印数据根 + config-llm.json5 路径（不打印 key）
```

### 引擎（`src/engine.ts`，runtime 无关，无 cordis 依赖）

1:1 移植 aekqp 页面的翻译管线（可单测）：

- `resolveModelList` — 展平 `config-llm.json5` 的 `models[]`（root 回退 + 过滤 `baseUrl && model`）
- `splitTextByLimit` — 按 `maxLocalInputTokens` 切块
- `buildSystemPrompt` — normal / literal 两档严格「翻译引擎」提示词（sentinel 标记）
- `stripLlmNoise` / `parseMarkedSections` / `extractFirstJsonObject` / `parseTranslateResult`
  — 去噪 + 解析（sentinel 三段 → JSON 对象 → 清洗后原文，优先级与页面一致）
- `looksLikeExpansionInsteadOfTranslation` — 判定「展开而非翻译」，触发 literal 重试
- `translateText` — 分块 → normal 尝试 → 疑似展开则 literal 重试 → 合并；
  host 侧 `fetch`（Node ≥18），provider 5xx → `LlmTranslateError('llm-error')`，
  超时 / 外部 abort → `'llm-timeout'`，缺 key → `'no-api-key'`

## 数据与安全

- LLM 后端配置：`<slotHome>/quick-prompt/config-llm.json5`（aekqp 原文件位置）。
- `ensureSeeded()` 只补缺失的 `config-llm.json5`（空模板：`defaultModelId: ''` + `models: []`，
  **零用户数据、零 key**），**永不覆盖**已有文件。
- 敏感数据（API key、模型后端）**只存在于用户机器的数据根**，仓库里只发空模板。
- 翻译在 host 侧执行，webui / SPA **拿不到 apiKey**；`/meta` 只给 key-free 视图。
- A1（可发布类）；不再享有 A2 的「永不发布」排除，将来进入 npm / release 发布清单。

## 分类规则（A1）

- `aek.distribution` = **A1**：可发布类，将来发布到互联网给全球使用。
- 校验：`node scripts/aek/verify-build-rules.mjs`；
  `node scripts/aek/plugin-class.mjs publish-list` 会列出它。
- **改成 A2 必须先得到用户允许**：
  `node scripts/aek/plugin-class.mjs set aek-translate A2 --reason "..." --confirm`。

## hosts 标记（webui / electron）

`aek.hosts = { webui: true, electron: true }`：

- **webui**：REST 由 host web server 托管；`/ui/quick-prompt` SPA 的翻译面板调用
  `POST /api/aek/translate/translate`（key 不出 host）。
- **electron**：aek-desktop aux-window 承载（BQ19-6）。

## 构建 / 验证

```bash
cd aek-repo-root              # 仓库根（pnpm-workspace.yaml 所在目录）
pnpm install
pnpm --filter @cheezmil/aek-translate build      # tsc → lib/
pnpm --filter @cheezmil/aek-translate typecheck
npx vitest run packages/aek/coraek-plugins/aek-translate/tests/
```

## 现状

- 引擎 / store / service / routes / CLI / 27 项单测全部完成并绿
  （`tests/translate.spec.ts` 27/27）。
- 尚未挂进 `coraek-profile/cordis.patch.yml`（BQ19-7 统一接线）。
