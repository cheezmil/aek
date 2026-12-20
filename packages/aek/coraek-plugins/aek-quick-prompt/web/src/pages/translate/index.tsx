// Translate page (React port of llm-translate/index.vue, 1213 lines).
// 翻译页（llm-translate/index.vue 的 React 移植版）
//
// 纯文本辅助函数（splitToWords/upperFirst/stripLlmNoise/sentinel/JSON 解析）与
// Vue 版逐字节一致；LLM 调用走宿主 REST（密钥永不出宿主）；UI 状态走外部 store。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import host, { TranslateHttpError, type LlmConfigDoc } from '@/api/host-api'
import { app, useAppStore, type LlmSourceLang, type LlmTargetLang, type LlmTranslateHistoryItem } from '@/store'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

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

// i18n key map for the case-variant labels (module-level, CJK-free).
const CASE_LABEL_KEYS: Record<string, string> = {
  camelCase: 'translate.case.camel',
  pascalCase: 'translate.case.pascal',
  snakeCase: 'translate.case.snake',
  paramCase: 'translate.case.param',
  headerCase: 'translate.case.header',
  noCase: 'translate.case.noCase',
  capitalCase: 'translate.case.capitalCase',
  dotCase: 'translate.case.dotCase',
  pathCase: 'translate.case.pathCase',
  constantCase: 'translate.case.constantCase',
}

const resolveModelList = (data: LlmConfigDoc, fallbackName?: (index: number) => string): LlmConfig[] => {
  const rootBaseUrl = data?.baseUrl
  const rootApiKey = data?.apiKey ?? ''

  if (Array.isArray(data?.models)) {
    return data.models
      .map((item, index) => ({
        id: item.id || item.name || `model-${index}`,
        name: item.name || item.model || (fallbackName ? fallbackName(index + 1) : `model-${index + 1}`),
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
  const { t, tf } = useI18n()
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
    return ([
      { key: 'camelCase', value: camel },
      { key: 'pascalCase', value: pascal },
      { key: 'snakeCase', value: snake },
      { key: 'paramCase', value: param },
      { key: 'headerCase', value: header },
      { key: 'noCase', value: noCase },
      { key: 'capitalCase', value: capital },
      { key: 'dotCase', value: dot },
      { key: 'pathCase', value: path },
      { key: 'constantCase', value: constant },
    ])
      .map(item => ({ ...item, label: t(CASE_LABEL_KEYS[item.key] ?? item.key) }))
  }, [s.llmTranslateTranslatedText, t])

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
      showToast(t('translate.toast.llmLoadFailed'))
      return
    }
    if (!data || (!data.baseUrl && !Array.isArray(data.models))) {
      llmConfigRef.current = null
      showToast(t('translate.toast.llmMissingFields'))
      return
    }
    const list = resolveModelList(data, n => tf('translate.modelFallback', { index: n }))
    setLlmModelList(list)
    if (!list.length) {
      llmConfigRef.current = null
      showToast(t('translate.toast.llmNoModels'))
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
  }, [showToast, t, tf])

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
        showToast(t('translate.toast.nothingToCopy'))
        return
      }
      try {
        await host.copyToClipboard(text)
        showToast(t('translate.toast.copied'))
      } catch (error) {
        console.error('[LLM Translate] Failed to copy:', error)
        showToast(t('translate.toast.copyFailed'))
      }
    },
    [showToast, t],
  )

  const abortTranslation = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
      setLoading(false)
      showToast(t('translate.toast.interrupted'))
    }
  }, [showToast, t])

  const setShowPhonetic = useCallback(
    (checked: boolean) => app.set({ llmTranslateShowPhoneticSection: checked }),
    [],
  )
  const setShowHistory = useCallback(
    (checked: boolean) => app.set({ llmTranslateShowHistorySection: checked }),
    [],
  )

  const translate = useCallback(async () => {
    const llmConfig = llmConfigRef.current
    if (!llmConfig) {
      showToast(t('translate.toast.llmNotLoaded'))
      return
    }
    const st = app.getState()
    if (!st.llmTranslateSourceText.trim()) {
      showToast(t('translate.toast.emptySource'))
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
        showToast(t('translate.toast.cancelled'))
      } else if (error instanceof TranslateHttpError) {
        showToast(tf('translate.toast.failed', { message: error.message }))
      } else {
        console.error('[LLM Translate] Request failed:', error)
        showToast(tf('translate.toast.failed', { message: error instanceof Error ? error.message : String(error) }))
      }
    } finally {
      setLoading(false)
      abortRef.current = null
    }
  }, [saveHistoryToConfig, showToast, t, tf])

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
    <div className="flex h-full w-full flex-col gap-3 overflow-y-auto p-4 text-foreground text-[var(--app-font-size,14px)]">
      {toast && (
        <div className="fixed top-3 left-1/2 z-50 -translate-x-1/2 rounded-md bg-foreground px-3 py-1.5 text-xs text-background shadow-md">
          {toast}
        </div>
      )}
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">{t('page.translate')}</h2>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="xs" onClick={() => void loadLlmConfig()}>
            {t('translate.reloadConfig')}
          </Button>
          {!llmConfigRef.current && (
            <span className="text-xs text-muted-foreground">{t('translate.noLlmConfig')}</span>
          )}
        </div>
      </div>

      <div>
        <Select
          value={s.llmTranslateModelId}
          onValueChange={value => app.set({ llmTranslateModelId: String(value ?? s.llmTranslateModelId) })}
          disabled={!llmModelList.length}
        >
          <SelectTrigger className="w-full max-w-72">
            <SelectValue placeholder={llmModelList.length === 0 ? t('translate.modelPlaceholder') : undefined} />
          </SelectTrigger>
          <SelectContent>
            {llmModelList.map(item => (
              <SelectItem key={item.id} value={item.id}>
                {item.name || item.model}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={s.llmSourceLang}
          onValueChange={value => app.set({ llmSourceLang: String(value ?? s.llmSourceLang) as LlmSourceLang })}
        >
          <SelectTrigger className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t('translate.lang.auto')}</SelectItem>
            <SelectItem value="Chinese">{t('translate.lang.zh')}</SelectItem>
            <SelectItem value="English">{t('translate.lang.en')}</SelectItem>
            <SelectItem value="Japanese">{t('translate.lang.ja')}</SelectItem>
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground">→</span>
        <Select
          value={s.llmTargetLang}
          onValueChange={value => app.set({ llmTargetLang: String(value ?? s.llmTargetLang) as LlmTargetLang })}
        >
          <SelectTrigger className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="Chinese">{t('translate.lang.zh')}</SelectItem>
            <SelectItem value="English">{t('translate.lang.en')}</SelectItem>
            <SelectItem value="Japanese">{t('translate.lang.ja')}</SelectItem>
          </SelectContent>
        </Select>
        <Button variant="outline" size="xs" onClick={setAutoToEnglish}>{t('translate.autoToEn')}</Button>
        <Button variant="outline" size="xs" onClick={setAutoToChinese}>{t('translate.autoToZh')}</Button>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <Button size="sm" disabled={loading} onClick={() => void translate()}>
            {loading ? t('translate.translating') : t('panel.translate')}
          </Button>
          <Button variant="outline" size="sm" disabled={!loading} onClick={abortTranslation}>
            {t('translate.abort')}
          </Button>
          <Label className="flex cursor-pointer items-center gap-1.5 text-xs">
            <Checkbox
              checked={s.llmTranslateShowPhoneticSection}
              onCheckedChange={v => setShowPhonetic(v === true)}
            />
            {t('translate.showPhonetic')}
          </Label>
          <Label className="flex cursor-pointer items-center gap-1.5 text-xs">
            <Checkbox
              checked={s.llmTranslateShowHistorySection}
              onCheckedChange={v => setShowHistory(v === true)}
            />
            {t('translate.showHistory')}
          </Label>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="grid min-h-[200px] flex-1 grid-cols-2 gap-3">
          <div className="flex flex-col overflow-hidden rounded-lg border bg-card">
            <div className="border-b px-3 py-1.5 text-xs font-medium">{t('translate.source')}</div>
            <Textarea
              ref={sourceInputRef}
              className="flex-1 resize-none rounded-none border-0 focus-visible:ring-0"
              value={s.llmTranslateSourceText}
              spellCheck={false}
              placeholder={t('translate.sourcePlaceholder')}
              onChange={e => app.set({ llmTranslateSourceText: e.target.value })}
              onKeyDown={handleSourceKeydown}
            />
          </div>
          <div className="flex flex-col overflow-hidden rounded-lg border bg-card">
            <div className="flex items-center justify-between border-b px-3 py-1.5 text-xs font-medium">
              <span>{t('translate.target')}</span>
              <Button variant="ghost" size="xs" disabled={!s.llmTranslateTranslatedText} onClick={() => void copyText(s.llmTranslateTranslatedText)}>
                {t('common.copy')}
              </Button>
            </div>
            <Textarea
              className="flex-1 resize-none rounded-none border-0 focus-visible:ring-0"
              value={s.llmTranslateTranslatedText}
              spellCheck={false}
              placeholder={t('translate.targetPlaceholder')}
              onChange={e => app.set({ llmTranslateTranslatedText: e.target.value })}
            />
          </div>
        </div>

        <div className="grid grid-cols-[1fr_auto] items-start gap-3">
          <div className="rounded-lg border bg-card">
            <div className="border-b px-3 py-1.5 text-xs font-medium">{t('translate.caseSection')}</div>
            <div className="p-3">
              {caseVariants.length ? (
                <div className="grid grid-cols-2 gap-2">
                  {caseVariants.map(item => (
                    <div key={item.key} className="flex flex-col gap-1 rounded-md border bg-background p-2">
                      <div className="flex items-center justify-between">
                        <div className="text-xs font-medium">{item.label}</div>
                        <Button variant="ghost" size="xs" disabled={!item.value} onClick={() => void copyText(item.value)}>
                          {t('common.copy')}
                        </Button>
                      </div>
                      <div className="whitespace-pre-wrap break-all text-xs text-muted-foreground">{item.value}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-muted-foreground">{t('translate.noCaseVariants')}</div>
              )}
            </div>
          </div>

          {(s.llmTranslateShowPhoneticSection || s.llmTranslateShowHistorySection) && (
            <div className="flex w-64 flex-col gap-3">
              {s.llmTranslateShowPhoneticSection && (
                <div className="rounded-lg border bg-card">
                  <div className="flex items-center justify-between border-b px-3 py-1.5 text-xs font-medium">
                    <span>{t('translate.phonetic')}</span>
                    <Button variant="ghost" size="xs" onClick={togglePhonetic}>
                      {s.llmTranslateIsPhoneticCollapsed ? t('common.expand') : t('common.collapse')}
                    </Button>
                  </div>
                  {!s.llmTranslateIsPhoneticCollapsed && (
                    <div className="p-2">
                      <Textarea
                        className="resize-none rounded-md border bg-background"
                        value={s.llmTranslatePhoneticText}
                        spellCheck={false}
                        placeholder={t('translate.phoneticPlaceholder')}
                        onChange={e => app.set({ llmTranslatePhoneticText: e.target.value })}
                      />
                    </div>
                  )}
                </div>
              )}

              {s.llmTranslateShowHistorySection && (
                <div className="rounded-lg border bg-card">
                  <div className="flex items-center justify-between border-b px-3 py-1.5 text-xs font-medium">
                    <span>{t('translate.historyTitle')}</span>
                    <Button variant="ghost" size="xs" onClick={toggleHistory}>
                      {s.llmTranslateIsHistoryCollapsed ? t('common.expand') : t('common.collapse')}
                    </Button>
                  </div>
                  {!s.llmTranslateIsHistoryCollapsed && (
                    <div className="max-h-72 overflow-y-auto p-2">
                      {historyList.length ? (
                        <div className="flex flex-col gap-2">
                          {historyList.map(item => (
                            <div key={item.id} className={cn('rounded-md border bg-background p-2 text-xs')}>
                              <div className="mb-1 flex items-center justify-between text-muted-foreground">
                                <span>{item.from} → {item.to}</span>
                                <span>{formatTime(item.timestamp)}</span>
                              </div>
                              <div className="mb-1 whitespace-pre-wrap">{item.sourceText}</div>
                              <div className="whitespace-pre-wrap">{item.translatedText}</div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="p-1 text-xs text-muted-foreground">{t('translate.noHistory')}</div>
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
