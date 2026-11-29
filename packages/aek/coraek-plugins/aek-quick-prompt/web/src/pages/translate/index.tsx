// Translate page (React port of llm-translate/index.vue, 1213 lines).
// 翻译页（llm-translate/index.vue 的 React 移植版）
//
// 纯文本辅助函数（splitToWords/upperFirst/stripLlmNoise/sentinel/JSON 解析）与
// Vue 版逐字节一致；LLM 调用走宿主 REST（密钥永不出宿主）；UI 状态走外部 store。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import host, { TranslateHttpError, type LlmConfigDoc } from '@/api/host-api'
import { app, useAppStore, type LlmTranslateHistoryItem } from '@/store'
import './translate.css'

interface LlmConfig {
  id: string
  name: string
  baseUrl?: string
  apiKey?: string
  model: string
  vendor?: string
  disableThinking?: boolean
  maxLocalInputTokens?: number
  maxOutputTokens?: number
  temperature?: number
}

// The think-tag regexes contain literal  /  sequences that get mangled by the tool
// transport, so build them from char codes — the same technique aek-translate/engine.ts
// uses. / think 标签正则里的  /  序列会被工具传输损坏，故用字符码构造（同 engine.ts）。
const LT = String.fromCharCode(60)
const GT = String.fromCharCode(62)
const THINK_BLOCK_RE = new RegExp(LT + 'think[\\s\\S]*?' + LT + '\\/' + 'think' + GT, 'gi')
const THINK_TAG_RE = new RegExp(LT + '\\/' + '?think' + GT, 'gi')

// ---- pure text helpers (byte-identical to the Vue version) ----
const splitToWords = (input: string): string[] => {
  const trimmed = (input ?? '').trim()
  if (!trimmed) return []
  const withSpaces = trimmed
    .replace(/[._\-\/\\]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z0-9]+)/g, '$1 $2')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  if (!withSpaces) return []
  return withSpaces.split(/\s+/).filter(Boolean)
}

const upperFirst = (word: string): string => {
  const w = word ?? ''
  if (!w) return ''
  return w.slice(0, 1).toUpperCase() + w.slice(1).toLowerCase()
}

const stripLlmNoise = (text: string): string => {
  // 去除常见"包裹层"与思考块，避免影响解析 / Strip common wrappers & thinking blocks
  const stripCodeFences = (input: string) => input.replace(/```(?:json)?\s*|\s*```/gi, '').trim()
  const stripThinkingBlocks = (input: string) => input.replace(THINK_BLOCK_RE, '').replace(THINK_TAG_RE, '').trim()
  return stripThinkingBlocks(stripCodeFences(text ?? ''))
}

const parseMarkedSections = (text: string) => {
  // 使用哨兵标签解析，避免 JSON 因引号/换行导致解析失败 / Parse sentinel sections
  const cleaned = stripLlmNoise(text)
  const translationTag = '<<<TRANSLATION>>>'
  const phoneticTag = '<<<PHONETIC>>>'
  const endTag = '<<<END>>>'

  const tIndex = cleaned.indexOf(translationTag)
  if (tIndex === -1) return null
  const pIndex = cleaned.indexOf(phoneticTag, tIndex + translationTag.length)
  if (pIndex === -1) return null
  const eIndex = cleaned.indexOf(endTag, pIndex + phoneticTag.length)
  if (eIndex === -1) return null

  const removeOneLeadingNewline = (s: string) => s.replace(/^\r?\n/, '')
  const removeOneTrailingNewline = (s: string) => s.replace(/\r?\n$/, '')

  const translationRaw = cleaned.slice(tIndex + translationTag.length, pIndex)
  const phoneticRaw = cleaned.slice(pIndex + phoneticTag.length, eIndex)

  return {
    translation: removeOneTrailingNewline(removeOneLeadingNewline(translationRaw)),
    phonetic: removeOneTrailingNewline(removeOneLeadingNewline(phoneticRaw)),
  }
}

const extractFirstJsonObject = (text: string) => {
  // 兼容旧的 JSON 输出（或模型未按要求输出哨兵标签） / Backward-compatible JSON extraction
  const cleaned = stripLlmNoise(text)

  try {
    return JSON.parse(cleaned)
  } catch {
    // fall through
  }

  const tryExtractJsonAt = (input: string, startIndex: number): string | null => {
    let depth = 0
    let inString = false
    let escaping = false
    for (let i = startIndex; i < input.length; i++) {
      const ch = input[i]
      if (inString) {
        if (escaping) {
          escaping = false
          continue
        }
        if (ch === '\\') {
          escaping = true
          continue
        }
        if (ch === '"') inString = false
        continue
      }
      if (ch === '"') {
        inString = true
        continue
      }
      if (ch === '{') {
        depth++
        continue
      }
      if (ch === '}') {
        depth--
        if (depth === 0) return input.slice(startIndex, i + 1)
        continue
      }
    }
    return null
  }

  for (let start = cleaned.indexOf('{'); start !== -1; start = cleaned.indexOf('{', start + 1)) {
    const candidate = tryExtractJsonAt(cleaned, start)
    if (!candidate) continue
    try {
      return JSON.parse(candidate)
    } catch {
      // keep scanning
    }
  }
  return null
}

const parseTranslateResult = (rawContent: string) => {
  // 目标：永远让"译文"文本框输出保持原输入格式（YAML/Markdown 等），而不是 JSON
  const marked = parseMarkedSections(rawContent)
  if (marked) return { translation: marked.translation, phonetic: marked.phonetic }
  const parsedJson = extractFirstJsonObject(rawContent) as { translation?: unknown; phonetic?: unknown } | null
  if (parsedJson) {
    const translation = typeof parsedJson.translation === 'string' ? parsedJson.translation : ''
    const phonetic = typeof parsedJson.phonetic === 'string' ? parsedJson.phonetic : ''
    if (translation.trim()) return { translation, phonetic }
  }
  return { translation: stripLlmNoise(rawContent), phonetic: '' }
}

const formatTime = (timestamp: number): string => {
  const date = new Date(timestamp)
  const yyyy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const mi = String(date.getMinutes()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`
}

const resolveModelList = (data: LlmConfigDoc): LlmConfig[] => {
  const rootBaseUrl = data?.baseUrl
  const rootApiKey = data?.apiKey ?? ''

  if (Array.isArray(data?.models)) {
    return data.models
      .map((item, index) => ({
        id: item.id || item.name || `model-${index}`,
        name: item.name || item.model || `模型 ${index + 1}`,
        vendor: item.vendor,
        disableThinking: item.disableThinking,
        baseUrl: item.baseUrl || rootBaseUrl,
        apiKey: item.apiKey ?? rootApiKey,
        model: item.model ?? '',
        maxLocalInputTokens: item.maxLocalInputTokens ?? 0,
        maxOutputTokens: item.maxOutputTokens ?? 0,
        temperature: item.temperature,
      }))
      .filter(item => item.baseUrl && item.model)
  }

  // Root-only doc (baseUrl + apiKey, no models[]): synthesize one entry keyed
  // by defaultModelId.
  if (data?.baseUrl && data.defaultModelId) {
    return [
      {
        id: data.defaultModelId,
        name: data.defaultModelId,
        baseUrl: data.baseUrl,
        apiKey: rootApiKey,
        model: data.defaultModelId,
        maxLocalInputTokens: data.maxLocalInputTokens ?? 0,
      },
    ]
  }

  return []
}

export default function TranslatePage() {
  const s = useAppStore()
  const [llmModelList, setLlmModelList] = useState<LlmConfig[]>([])
  const [loading, setLoading] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sourceInputRef = useRef<HTMLTextAreaElement | null>(null)
  const llmConfigRef = useRef<LlmConfig | null>(null)
  const hasLoadedReqOptsRef = useRef(false)
  const requestOptionsRef = useRef({ maxOutputTokens: 0, temperature: 0.3 })
  const localInputLimitRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)

  const showToast = useCallback((text: string) => {
    setToast(text)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2600)
  }, [])

  const caseVariants = useMemo(() => {
    const words = splitToWords(s.llmTranslateTranslatedText)
    if (!words.length) return []
    const lowerWords = words.map(w => w.toLowerCase())
    const camel = lowerWords[0] + lowerWords.slice(1).map(upperFirst).join('')
    const pascal = lowerWords.map(upperFirst).join('')
    const snake = lowerWords.join('_')
    const param = lowerWords.join('-')
    const header = lowerWords.map(upperFirst).join('-')
    const noCase = lowerWords.join(' ')
    const capital = lowerWords.map(upperFirst).join(' ')
    const dot = lowerWords.join('.')
    const path = lowerWords.join('/')
    const constant = lowerWords.join('_').toUpperCase()
    return [
      { key: 'camelCase', label: 'camelCase（驼峰小）', value: camel },
      { key: 'pascalCase', label: 'pascalCase（驼峰大）', value: pascal },
      { key: 'snakeCase', label: 'snakeCase（下划线）', value: snake },
      { key: 'paramCase', label: 'paramCase（中划线小）', value: param },
      { key: 'headerCase', label: 'headerCase（中划线大）', value: header },
      { key: 'noCase', label: 'noCase（分词小）', value: noCase },
      { key: 'capitalCase', label: 'capitalCase（分词大）', value: capital },
      { key: 'dotCase', label: 'dotCase（对象属性）', value: dot },
      { key: 'pathCase', label: 'pathCase（文件路径）', value: path },
      { key: 'constantCase', label: 'constantCase（常量）', value: constant },
    ]
  }, [s.llmTranslateTranslatedText])

  const pickModel = useCallback(
    (id: string): LlmConfig | null => llmModelList.find(item => item.id === id) ?? llmModelList[0] ?? null,
    [llmModelList],
  )

  const loadLlmConfig = useCallback(async () => {
    let data: LlmConfigDoc
    try {
      data = await host.getLlmConfig()
    } catch (error) {
      console.error('[LLM Translate] Failed to load llm-config:', error)
      llmConfigRef.current = null
      showToast('读取 LLM 配置失败（/llm-config），请检查宿主配置。')
      return
    }
    if (!data || (!data.baseUrl && !Array.isArray(data.models))) {
      llmConfigRef.current = null
      showToast('LLM 配置缺少 baseUrl/apiKey/model 字段，请在宿主侧填写 config-llm.yml。')
      return
    }
    const list = resolveModelList(data)
    setLlmModelList(list)
    if (!list.length) {
      llmConfigRef.current = null
      showToast('LLM 配置缺少有效的模型条目。')
      return
    }
    const current = app.getState().llmTranslateModelId
    const preferredId = current || data.defaultModelId || list[0].id
    app.set({ llmTranslateModelId: preferredId })
    const chosen = list.find(item => item.id === preferredId) || list[0]
    llmConfigRef.current = chosen
    if (!hasLoadedReqOptsRef.current) {
      requestOptionsRef.current = {
        maxOutputTokens: chosen.maxOutputTokens ?? 0,
        temperature: typeof chosen.temperature === 'number' ? chosen.temperature : 0.3,
      }
    }
    if (chosen.maxLocalInputTokens) localInputLimitRef.current = chosen.maxLocalInputTokens
  }, [showToast])

  const loadHistoryFromConfig = useCallback(async () => {
    try {
      const config = await host.getConfig()
      const patch: Record<string, unknown> = {}
      if (config && Array.isArray(config.llmTranslateHistory)) {
        const rows = (config.llmTranslateHistory as Array<Record<string, unknown>>)
          .map((item, index) => {
            const rawTranslatedText = typeof item.translatedText === 'string' ? item.translatedText : ''
            const rawPhoneticText = typeof item.phoneticText === 'string' ? item.phoneticText : ''
            const normalized = rawTranslatedText ? parseTranslateResult(rawTranslatedText) : null
            return {
              id: typeof item.id === 'number' ? item.id : Date.now() + index,
              sourceText: typeof item.sourceText === 'string' ? item.sourceText : '',
              translatedText: normalized?.translation ?? rawTranslatedText ?? '',
              phoneticText: rawPhoneticText || normalized?.phonetic || '',
              from: typeof item.from === 'string' ? item.from : '',
              to: typeof item.to === 'string' ? item.to : '',
              timestamp: typeof item.timestamp === 'number' ? item.timestamp : Date.now(),
            }
          })
          .sort((a, b) => b.timestamp - a.timestamp)
        patch.llmTranslateHistoryList = rows
      }
      if (typeof config?.llmTranslateIsHistoryCollapsed === 'boolean') patch.llmTranslateIsHistoryCollapsed = config.llmTranslateIsHistoryCollapsed
      if (typeof config?.llmTranslateIsPhoneticCollapsed === 'boolean') patch.llmTranslateIsPhoneticCollapsed = config.llmTranslateIsPhoneticCollapsed
      if (typeof config?.llmTranslateShowHistorySection === 'boolean') patch.llmTranslateShowHistorySection = config.llmTranslateShowHistorySection
      if (typeof config?.llmTranslateShowPhoneticSection === 'boolean') patch.llmTranslateShowPhoneticSection = config.llmTranslateShowPhoneticSection
      if (typeof config?.llmTranslateModelId === 'string' && config.llmTranslateModelId) patch.llmTranslateModelId = config.llmTranslateModelId
      if (config?.llmTranslateRequestOptions) {
        const opts = config.llmTranslateRequestOptions as Record<string, unknown>
        requestOptionsRef.current = {
          maxOutputTokens: Number(opts.maxOutputTokens) || 0,
          temperature: typeof opts.temperature === 'number' ? opts.temperature : 0.3,
        }
        hasLoadedReqOptsRef.current = true
      }
      if (config?.llmTranslateLocalInputLimit) localInputLimitRef.current = Number(config.llmTranslateLocalInputLimit) || 0
      if (Object.keys(patch).length) app.set(patch)
    } catch (error) {
      console.error('[LLM Translate] Failed to load history from config:', error)
    }
  }, [])

  const saveHistoryToConfig = useCallback(async () => {
    try {
      const st = app.getState()
      const config = await host.getConfig()
      if (!config) return
      config.llmTranslateHistory = st.llmTranslateHistoryList
      config.llmTranslateSourceLang = st.llmSourceLang
      config.llmTranslateTargetLang = st.llmTargetLang
      config.llmTranslateModelId = st.llmTranslateModelId
      config.llmTranslateRequestOptions = requestOptionsRef.current
      config.llmTranslateLocalInputLimit = localInputLimitRef.current
      await host.setConfig(config)
    } catch (error) {
      console.error('[LLM Translate] Failed to save history to config:', error)
    }
  }, [])

  const persistUiPrefs = useCallback(async () => {
    try {
      const st = app.getState()
      const config = await host.getConfig()
      if (!config) return
      config.llmTranslateIsHistoryCollapsed = st.llmTranslateIsHistoryCollapsed
      config.llmTranslateIsPhoneticCollapsed = st.llmTranslateIsPhoneticCollapsed
      config.llmTranslateShowHistorySection = st.llmTranslateShowHistorySection
      config.llmTranslateShowPhoneticSection = st.llmTranslateShowPhoneticSection
      await host.setConfig(config)
    } catch (error) {
      console.error('[LLM Translate] Failed to persist ui prefs to config:', error)
    }
  }, [])

  const copyText = useCallback(
    async (text: string) => {
      if (!text) {
        showToast('当前没有可复制的内容。')
        return
      }
      try {
        await host.copyToClipboard(text)
        showToast('已复制到剪贴板')
      } catch (error) {
        console.error('[LLM Translate] Failed to copy:', error)
        showToast('复制失败，请手动复制。')
      }
    },
    [showToast],
  )

  const abortTranslation = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
      setLoading(false)
      showToast('翻译已中断')
    }
  }, [showToast])

  const translate = useCallback(async () => {
    const llmConfig = llmConfigRef.current
    if (!llmConfig) {
      showToast('LLM 配置未加载，无法翻译。')
      return
    }
    const st = app.getState()
    if (!st.llmTranslateSourceText.trim()) {
      showToast('请输入要翻译的内容。')
      return
    }
    setLoading(true)
    app.set({ llmTranslateTranslatedText: '', llmTranslatePhoneticText: '' })
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    try {
      // 宿主侧翻译（aek-translate 引擎）：分块/严格提示词/重试/哨兵+JSON 解析全在宿主完成
      // Host-side translation (aek-translate engine); provider keys stay host-side.
      const from = st.llmSourceLang === 'auto' ? 'auto-detected language' : st.llmSourceLang
      const to = st.llmTargetLang
      const result = await host.translate(
        {
          sourceText: st.llmTranslateSourceText,
          from,
          to,
          modelId: llmConfig.id,
          requestOptions: {
            maxOutputTokens: requestOptionsRef.current.maxOutputTokens,
            temperature: requestOptionsRef.current.temperature,
          },
          localInputLimit: localInputLimitRef.current || llmConfig.maxLocalInputTokens || 0,
        },
        controller.signal,
      )
      const item: LlmTranslateHistoryItem = {
        id: Date.now(),
        sourceText: st.llmTranslateSourceText,
        translatedText: result.translation,
        phoneticText: result.phonetic,
        from,
        to,
        timestamp: Date.now(),
      }
      app.set(prev => ({
        llmTranslateTranslatedText: result.translation,
        llmTranslatePhoneticText: result.phonetic,
        llmTranslateHistoryList: [item, ...prev.llmTranslateHistoryList].slice(0, 100),
      }))
      await saveHistoryToConfig()
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        showToast('翻译已取消')
      } else if (error instanceof TranslateHttpError) {
        showToast(`翻译失败：${error.message}`)
      } else {
        console.error('[LLM Translate] Request failed:', error)
        showToast(`翻译失败：${error instanceof Error ? error.message : String(error)}`)
      }
    } finally {
      setLoading(false)
      abortRef.current = null
    }
  }, [saveHistoryToConfig, showToast])

  // on mount: load history then the llm model list
  useEffect(() => {
    void loadHistoryFromConfig().then(() => loadLlmConfig())
  }, [])

  // focus the source textarea when requested (from App onWindowShown)
  useEffect(() => {
    if (s.translateSourceFocusRequestId > 0) {
      requestAnimationFrame(() => sourceInputRef.current?.focus())
    }
  }, [s.translateSourceFocusRequestId])

  // persist lang / model prefs (skip the initial mount render)
  const firstLangRun = useRef(true)
  useEffect(() => {
    if (firstLangRun.current) {
      firstLangRun.current = false
      return
    }
    void host
      .getConfig()
      .then((config) => {
        if (!config) return
        const st = app.getState()
        config.llmTranslateSourceLang = st.llmSourceLang
        config.llmTranslateTargetLang = st.llmTargetLang
        config.llmTranslateModelId = st.llmTranslateModelId
        return host.setConfig(config)
      })
      .catch(error => console.error('[LLM Translate] Failed to persist lang prefs:', error))
  }, [s.llmSourceLang, s.llmTargetLang, s.llmTranslateModelId])

  // keep the selected-model ref + request options in sync with the chosen model
  useEffect(() => {
    const sel = pickModel(s.llmTranslateModelId)
    llmConfigRef.current = sel
    if (sel && !hasLoadedReqOptsRef.current) {
      requestOptionsRef.current = {
        maxOutputTokens: sel.maxOutputTokens ?? 0,
        temperature: typeof sel.temperature === 'number' ? sel.temperature : 0.3,
      }
    }
    if (sel?.maxLocalInputTokens) localInputLimitRef.current = sel.maxLocalInputTokens
  }, [s.llmTranslateModelId, pickModel])

  // persist ui prefs when the section toggles change (skip the initial mount)
  const firstUiRun = useRef(true)
  useEffect(() => {
    if (firstUiRun.current) {
      firstUiRun.current = false
      return
    }
    void persistUiPrefs()
  }, [
    s.llmTranslateShowHistorySection,
    s.llmTranslateShowPhoneticSection,
    s.llmTranslateIsHistoryCollapsed,
    s.llmTranslateIsPhoneticCollapsed,
    persistUiPrefs,
  ])

  const setAutoToEnglish = useCallback(() => app.set({ llmSourceLang: 'auto', llmTargetLang: 'English' }), [])
  const setAutoToChinese = useCallback(() => app.set({ llmSourceLang: 'auto', llmTargetLang: 'Chinese' }), [])
  const toggleHistory = useCallback(() => {
    app.set(prev => ({ llmTranslateIsHistoryCollapsed: !prev.llmTranslateIsHistoryCollapsed }))
  }, [])
  const togglePhonetic = useCallback(() => {
    app.set(prev => ({ llmTranslateIsPhoneticCollapsed: !prev.llmTranslateIsPhoneticCollapsed }))
  }, [])

  const handleSourceKeydown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void translate()
    }
  }

  const historyList = s.llmTranslateHistoryList

  return (
    <div className="translate-page">
      {toast && <div className="t-toast">{toast}</div>}
      <div className="header">
        <div className="title">翻译</div>
        <div className="config-status">
          <button onClick={() => void loadLlmConfig()}>重新加载配置</button>
          {!llmConfigRef.current && (
            <span className="config-missing">未加载到 config-llm.yml（仅本机文件，不会提交到 Git）</span>
          )}
        </div>
      </div>

      <div className="model-row">
        <select
          className="model-select"
          value={s.llmTranslateModelId}
          disabled={!llmModelList.length}
          onChange={e => app.set({ llmTranslateModelId: e.target.value })}
        >
          {llmModelList.length === 0 && <option value="">请选择要使用的模型</option>}
          {llmModelList.map(item => (
            <option key={item.id} value={item.id}>
              {item.name || item.model}
            </option>
          ))}
        </select>
      </div>

      <div className="controls-row">
        <select
          className="lang-select"
          value={s.llmSourceLang}
          onChange={e => app.set({ llmSourceLang: e.target.value as typeof s.llmSourceLang })}
        >
          <option value="auto">自动检测</option>
          <option value="Chinese">中文</option>
          <option value="English">英文</option>
          <option value="Japanese">日文</option>
        </select>
        <span className="arrow">→</span>
        <select
          className="lang-select"
          value={s.llmTargetLang}
          onChange={e => app.set({ llmTargetLang: e.target.value as typeof s.llmTargetLang })}
        >
          <option value="Chinese">中文</option>
          <option value="English">英文</option>
          <option value="Japanese">日文</option>
        </select>
        <div className="lang-shortcuts">
          <button onClick={setAutoToEnglish}>自动→英</button>
          <button onClick={setAutoToChinese}>自动→中</button>
        </div>
        <div className="translate-actions">
          <button className="translate-button" disabled={loading} onClick={() => void translate()}>
            {loading ? '翻译中…' : '翻译'}
          </button>
          <button className="translate-button abort" disabled={!loading} onClick={abortTranslation}>
            中断
          </button>
          <label className="t-settings-toggle">
            <input
              type="checkbox"
              checked={s.llmTranslateShowPhoneticSection}
              onChange={e => app.set({ llmTranslateShowPhoneticSection: e.target.checked })}
            />
            显示音标
          </label>
          <label className="t-settings-toggle">
            <input
              type="checkbox"
              checked={s.llmTranslateShowHistorySection}
              onChange={e => app.set({ llmTranslateShowHistorySection: e.target.checked })}
            />
            显示历史
          </label>
        </div>
      </div>

      <div className="content">
        <div className="upper-row">
          <div className="pane">
            <div className="pane-header">原文</div>
            <textarea
              ref={sourceInputRef}
              className="textarea"
              value={s.llmTranslateSourceText}
              spellCheck={false}
              placeholder="在这里输入需要翻译的内容（Enter 翻译，Shift+Enter 换行）"
              onChange={e => app.set({ llmTranslateSourceText: e.target.value })}
              onKeyDown={handleSourceKeydown}
            />
          </div>
          <div className="pane">
            <div className="pane-header pane-header-with-actions">
              <span>译文</span>
              <div className="pane-header-actions">
                <button className="t-text-btn" disabled={!s.llmTranslateTranslatedText} onClick={() => void copyText(s.llmTranslateTranslatedText)}>
                  复制
                </button>
              </div>
            </div>
            <textarea
              className="textarea"
              value={s.llmTranslateTranslatedText}
              spellCheck={false}
              placeholder="翻译结果将显示在这里"
              onChange={e => app.set({ llmTranslateTranslatedText: e.target.value })}
            />
          </div>
        </div>

        <div className="lower-row">
          <div className="case-section tool-panel">
            <div className="case-header">
              <span>格式转换（基于译文，本地生成）</span>
            </div>
            <div className="case-content">
              {caseVariants.length ? (
                <div className="case-grid">
                  {caseVariants.map(item => (
                    <div className="case-item" key={item.key}>
                      <div className="case-item__meta">
                        <div className="case-item__label">{item.label}</div>
                        <button className="t-text-btn" disabled={!item.value} onClick={() => void copyText(item.value)}>
                          复制
                        </button>
                      </div>
                      <div className="case-item__value">{item.value}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="case-empty">译文为空时不生成格式转换</div>
              )}
            </div>
          </div>

          {(s.llmTranslateShowPhoneticSection || s.llmTranslateShowHistorySection) && (
            <div className="side-panels">
              {s.llmTranslateShowPhoneticSection && (
                <div
                  className={`phonetic-section tool-panel ${s.llmTranslateIsPhoneticCollapsed ? 'phonetic-collapsed-mode' : ''}`}
                >
                  <div className="phonetic-header">
                    <span>音标</span>
                    <button className="t-text-btn" onClick={togglePhonetic}>
                      {s.llmTranslateIsPhoneticCollapsed ? '展开' : '折叠'}
                    </button>
                  </div>
                  {!s.llmTranslateIsPhoneticCollapsed && (
                    <div className="phonetic-content">
                      <textarea
                        className="phonetic-textarea"
                        value={s.llmTranslatePhoneticText}
                        spellCheck={false}
                        placeholder="单独显示发音（IPA、拼音等）"
                        onChange={e => app.set({ llmTranslatePhoneticText: e.target.value })}
                      />
                    </div>
                  )}
                </div>
              )}

              {s.llmTranslateShowHistorySection && (
                <div
                  className={`history-section tool-panel ${s.llmTranslateIsHistoryCollapsed ? 'history-collapsed-mode' : ''}`}
                >
                  <div className="history-header">
                    <span>翻译历史（新 → 旧）</span>
                    <button className="t-text-btn" onClick={toggleHistory}>
                      {s.llmTranslateIsHistoryCollapsed ? '展开' : '折叠'}
                    </button>
                  </div>
                  {!s.llmTranslateIsHistoryCollapsed && (
                    <div className="history-content">
                      {historyList.length ? (
                        <div className="history-list">
                          {historyList.map(item => (
                            <div className="history-item" key={item.id}>
                              <div className="history-meta">
                                <span className="history-langs">
                                  {item.from} → {item.to}
                                </span>
                                <span className="history-time">{formatTime(item.timestamp)}</span>
                              </div>
                              <div className="history-source">{item.sourceText}</div>
                              <div className="history-target">{item.translatedText}</div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="history-empty">当前还没有翻译历史</div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// re-export for callers that import the pure helpers
export { splitToWords, upperFirst, stripLlmNoise, parseMarkedSections, extractFirstJsonObject, parseTranslateResult }
