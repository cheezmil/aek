<template>
  <div class="translate-page">
    <div class="header">
      <div class="title">翻译</div>
      <div class="config-status">
        <el-button size="small" @click="loadLlmConfig">重新加载配置</el-button>
        <span v-if="!llmConfig" class="config-missing">
          未加载到 config-llm.yml（仅本机文件，不会提交到 Git）
        </span>
      </div>
    </div>

    <div class="model-row">
      <el-select
        v-model="selectedModelId"
        filterable
        clearable
        size="small"
        class="model-select"
        placeholder="请选择要使用的模型"
        :disabled="!llmModelList.length"
      >
        <el-option
          v-for="item in llmModelList"
          :key="item.id"
          :label="item.name || item.model"
          :value="item.id"
        >
          <div class="model-option">
            <div class="model-option__title">{{ item.name || item.model }}</div>
            <div class="model-option__desc">{{ item.model }}</div>
          </div>
        </el-option>
      </el-select>
    </div>

    <div class="controls-row">
      <el-select v-model="sourceLang" size="small" class="lang-select">
        <el-option label="自动检测" value="auto" />
        <el-option label="中文" value="Chinese" />
        <el-option label="英文" value="English" />
        <el-option label="日文" value="Japanese" />
      </el-select>
      <span class="arrow">→</span>
      <el-select v-model="targetLang" size="small" class="lang-select">
        <el-option label="中文" value="Chinese" />
        <el-option label="英文" value="English" />
        <el-option label="日文" value="Japanese" />
      </el-select>
      <div class="lang-shortcuts">
        <el-button size="small" @click="setAutoToEnglish">自动→英</el-button>
        <el-button size="small" @click="setAutoToChinese">自动→中</el-button>
      </div>
      <div class="translate-actions">
        <el-button
          type="primary"
          size="small"
          :loading="loading"
          class="translate-button"
          @click="translate"
        >
          翻译
        </el-button>
        <el-button
          type="danger"
          plain
          size="small"
          :disabled="!loading"
          @click="abortTranslation"
        >
          中断
        </el-button>
        <el-popover placement="bottom-end" :width="280" trigger="click">
          <template #reference>
            <el-button size="small">设置</el-button>
          </template>
          <div class="translate-settings">
            <div class="translate-settings__item">
              <span>显示音标</span>
              <el-switch v-model="showPhoneticSection" size="small" />
            </div>
            <div class="translate-settings__item">
              <span>显示翻译历史（新 → 旧）</span>
              <el-switch v-model="showHistorySection" size="small" />
            </div>
          </div>
        </el-popover>
      </div>
    </div>

    <div class="content">
      <!-- 上半部分：左右原文/译文 -->
      <div class="upper-row">
        <div class="pane">
          <div class="pane-header">原文</div>
          <el-input
            ref="sourceInputRef"
            v-model="sourceText"
            type="textarea"
            resize="none"
            spellcheck="false"
            class="textarea"
            placeholder="在这里输入需要翻译的内容（Enter 翻译，Shift+Enter 换行）"
            @keydown="handleSourceKeydown"
          />
        </div>
        <div class="pane">
          <div class="pane-header pane-header-with-actions">
            <span>译文</span>
            <div class="pane-header-actions">
              <el-button size="small" text :disabled="!translatedText" @click="copyTranslation">
                <el-icon><DocumentCopy /></el-icon>
                复制
              </el-button>
            </div>
          </div>
          <el-input
            v-model="translatedText"
            type="textarea"
            resize="none"
            spellcheck="false"
            class="textarea"
            placeholder="翻译结果将显示在这里"
          />
        </div>
      </div>

      <div class="lower-row">
        <div class="case-section tool-panel">
          <div class="case-header">
            <span>格式转换（基于译文，本地生成）</span>
          </div>
          <div class="case-content">
            <div v-if="caseVariants.length" class="case-grid">
              <div v-for="item in caseVariants" :key="item.key" class="case-item">
                <div class="case-item__meta">
                  <div class="case-item__label">{{ item.label }}</div>
                  <el-button size="small" text :disabled="!item.value" @click="copyText(item.value)">
                    <el-icon><DocumentCopy /></el-icon>
                  </el-button>
                </div>
                <div class="case-item__value">{{ item.value }}</div>
              </div>
            </div>
            <div v-else class="case-empty">译文为空时不生成格式转换</div>
          </div>
        </div>

        <div v-if="showPhoneticSection || showHistorySection" class="side-panels">
          <!-- 音标 -->
          <div
            v-if="showPhoneticSection"
            class="phonetic-section tool-panel"
            :class="{ 'phonetic-collapsed-mode': isPhoneticCollapsed }"
          >
            <div class="phonetic-header">
              <span>音标</span>
              <el-button
                size="small"
                text
                circle
                :icon="isPhoneticCollapsed ? Expand : Fold"
                @click="togglePhonetic"
              />
            </div>
            <div v-if="!isPhoneticCollapsed" class="phonetic-content">
              <el-input
                v-model="phoneticText"
                type="textarea"
                resize="none"
                spellcheck="false"
                class="phonetic-textarea"
                placeholder="单独显示发音（IPA、拼音等）"
              />
            </div>
            <div v-else class="phonetic-collapsed"></div>
          </div>

          <!-- 翻译历史 -->
          <div
            v-if="showHistorySection"
            class="history-section tool-panel"
            :class="{ 'history-collapsed-mode': isHistoryCollapsed }"
          >
            <div class="history-header">
              <span>翻译历史（新 → 旧）</span>
              <el-button
                size="small"
                text
                circle
                :icon="isHistoryCollapsed ? Expand : Fold"
                @click="toggleHistory"
              />
            </div>
            <div v-if="!isHistoryCollapsed" class="history-content">
              <RecycleScroller
                v-if="historyList.length"
                class="history-list"
                :items="historyList"
                :item-size="72"
                key-field="id"
              >
                <template #default="{ item }">
                  <div class="history-item">
                    <div class="history-meta">
                      <span class="history-langs">{{ item.from }} → {{ item.to }}</span>
                      <span class="history-time">{{ formatTime(item.timestamp) }}</span>
                    </div>
                    <div class="history-source">{{ item.sourceText }}</div>
                    <div class="history-target">{{ item.translatedText }}</div>
                  </div>
                </template>
              </RecycleScroller>
              <div v-else class="history-empty">当前还没有翻译历史</div>
            </div>
            <div v-else class="history-collapsed"></div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, computed, watch, nextTick, toRaw } from 'vue';
import { storeToRefs } from 'pinia';
import { ElMessage } from 'element-plus';
import { useAppStore, type LlmTranslateHistoryItem } from '@/stores';
import { DocumentCopy, Fold, Expand } from '@element-plus/icons-vue';
// 宿主桥：config 文档（REST merge-patch）、LLM 配置与翻译调用（宿主侧，密钥不出宿主）
// host bridge: config doc (REST merge-patch), llm-config + host-side translate (keys stay host-side)
import host, { TranslateHttpError, type LlmConfigDoc } from '@/api/host-api';

interface LlmConfig {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  vendor?: string;
  disableThinking?: boolean;
  maxLocalInputTokens?: number; // 本地分段上限，不直接发给 API
  maxOutputTokens?: number;
  temperature?: number;
}

const appStore = useAppStore();
const {
  llmTranslateSourceText: sourceText,
  llmTranslateTranslatedText: translatedText,
  llmTranslatePhoneticText: phoneticText,
  llmTranslateHistoryList: historyList,
  llmTranslateModelId: selectedModelId,
  llmTranslateIsHistoryCollapsed: isHistoryCollapsed,
  llmTranslateIsPhoneticCollapsed: isPhoneticCollapsed,
  llmTranslateShowHistorySection: showHistorySection,
  llmTranslateShowPhoneticSection: showPhoneticSection,
} = storeToRefs(appStore);

const sourceInputRef = ref<any>(null);
const loading = ref(false);
const sourceLang = computed({
  get: () => appStore.llmSourceLang,
  set: (value: 'auto' | 'Chinese' | 'English' | 'Japanese') => {
    appStore.llmSourceLang = value;
  },
});
const targetLang = computed({
  get: () => appStore.llmTargetLang,
  set: (value: 'Chinese' | 'English' | 'Japanese') => {
    appStore.llmTargetLang = value;
  },
});
const llmModelList = ref<LlmConfig[]>([]);
const llmConfig = ref<LlmConfig | null>(null);
const hasLoadedRequestOptionsFromConfig = ref(false);
const requestOptions = ref({
  maxOutputTokens: 0,
  temperature: 0.3,
});
const localInputLimit = ref(0);
const currentAbortController = ref<AbortController | null>(null);

const toSerializable = <T,>(value: T): T => {
  // 将 Vue 响应式对象/Proxy 转成可通过 IPC 结构化克隆的数据（避免 “An object could not be cloned”）
  // Convert Vue reactive proxies into IPC-cloneable plain data (avoid "An object could not be cloned")
  const raw = toRaw(value as any) as any;
  try {
    return (typeof structuredClone === 'function' ? structuredClone(raw) : raw) as T;
  } catch {
    return JSON.parse(JSON.stringify(raw)) as T;
  }
};

const splitToWords = (input: string) => {
  const trimmed = (input ?? '').trim();
  if (!trimmed) return [];

  const withSpaces = trimmed
    .replace(/[._\-\/\\]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z0-9]+)/g, '$1 $2')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

  if (!withSpaces) return [];
  return withSpaces.split(/\s+/).filter(Boolean);
};

const upperFirst = (word: string) => {
  const w = word ?? '';
  if (!w) return '';
  return w.slice(0, 1).toUpperCase() + w.slice(1).toLowerCase();
};

const caseVariants = computed(() => {
  const words = splitToWords(translatedText.value);
  if (!words.length) return [];

  const lowerWords = words.map((w) => w.toLowerCase());
  const camel =
    lowerWords[0] +
    lowerWords
      .slice(1)
      .map((w) => upperFirst(w))
      .join('');
  const pascal = lowerWords.map((w) => upperFirst(w)).join('');
  const snake = lowerWords.join('_');
  const param = lowerWords.join('-');
  const header = lowerWords.map((w) => upperFirst(w)).join('-');
  const noCase = lowerWords.join(' ');
  const capital = lowerWords.map((w) => upperFirst(w)).join(' ');
  const dot = lowerWords.join('.');
  const path = lowerWords.join('/');
  const constant = lowerWords.join('_').toUpperCase();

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
  ];
});

const copyText = async (text: string) => {
  if (!text) {
    ElMessage.warning('当前没有可复制的内容。');
    return;
  }
  try {
    // host 内部已含 aekAux 桥 / navigator.clipboard 降级，直接调用
    // host.copyToClipboard already degrades to aekAux bridge / navigator.clipboard
    await host.copyToClipboard(text);
    ElMessage.success('已复制到剪贴板');
  } catch (error) {
    console.error('[LLM Translate] Failed to copy:', error);
    ElMessage.error('复制失败，请手动复制。');
  }
};

const handleSourceKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    translate();
  }
};

const focusSourceInput = async () => {
  await nextTick();
  sourceInputRef.value?.focus?.();
};

watch(
  () => appStore.translateSourceFocusRequestId,
  () => {
    focusSourceInput();
  }
);

const formatTime = (timestamp: number) => {
  const date = new Date(timestamp);
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
};

const stripLlmNoise = (text: string) => {
  // 去除常见“包裹层”与思考块，避免影响解析 / Strip common wrappers & thinking blocks for parsing stability
  const stripCodeFences = (input: string) => input.replace(/```(?:json)?\s*|\s*```/gi, '').trim();
  const stripThinkingBlocks = (input: string) =>
    input
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/<\/?think>/gi, '')
      .trim();

  return stripThinkingBlocks(stripCodeFences(text ?? ''));
};

const parseMarkedSections = (text: string) => {
  // 使用哨兵标签解析，避免 JSON 因引号/换行导致解析失败 / Parse sentinel sections to avoid JSON fragility
  const cleaned = stripLlmNoise(text);
  const translationTag = '<<<TRANSLATION>>>';
  const phoneticTag = '<<<PHONETIC>>>';
  const endTag = '<<<END>>>';

  const tIndex = cleaned.indexOf(translationTag);
  if (tIndex === -1) return null;
  const pIndex = cleaned.indexOf(phoneticTag, tIndex + translationTag.length);
  if (pIndex === -1) return null;
  const eIndex = cleaned.indexOf(endTag, pIndex + phoneticTag.length);
  if (eIndex === -1) return null;

  const removeOneLeadingNewline = (s: string) => s.replace(/^\r?\n/, '');
  const removeOneTrailingNewline = (s: string) => s.replace(/\r?\n$/, '');

  const translationRaw = cleaned.slice(tIndex + translationTag.length, pIndex);
  const phoneticRaw = cleaned.slice(pIndex + phoneticTag.length, eIndex);

  return {
    translation: removeOneTrailingNewline(removeOneLeadingNewline(translationRaw)),
    phonetic: removeOneTrailingNewline(removeOneLeadingNewline(phoneticRaw)),
  };
};

const extractFirstJsonObject = (text: string) => {
  // 兼容旧的 JSON 输出（或模型未按要求输出哨兵标签） / Backward-compatible JSON extraction
  const cleaned = stripLlmNoise(text);

  // 直接尝试完整解析 / Try full JSON parse first
  try {
    return JSON.parse(cleaned);
  } catch {}

  const tryExtractJsonAt = (input: string, startIndex: number) => {
    let depth = 0;
    let inString = false;
    let escaping = false;

    for (let i = startIndex; i < input.length; i++) {
      const ch = input[i];

      if (inString) {
        if (escaping) {
          escaping = false;
          continue;
        }
        if (ch === '\\') {
          escaping = true;
          continue;
        }
        if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === '{') {
        depth++;
        continue;
      }
      if (ch === '}') {
        depth--;
        if (depth === 0) {
          return input.slice(startIndex, i + 1);
        }
        continue;
      }
    }

    return null;
  };

  // 尝试从文本中提取第一个完整 JSON 对象（忽略前后杂质，比如 <think> 或说明文字）
  // Extract the first complete JSON object (ignore surrounding noise like <think> or explanations)
  for (let start = cleaned.indexOf('{'); start !== -1; start = cleaned.indexOf('{', start + 1)) {
    const candidate = tryExtractJsonAt(cleaned, start);
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch {}
  }

  return null;
};

const parseTranslateResult = (rawContent: string) => {
  // 目标：永远让“译文”文本框输出保持原输入格式（YAML/Markdown 等），而不是 JSON / Goal: keep output format, never show JSON wrapper
  const marked = parseMarkedSections(rawContent);
  if (marked) return { translation: marked.translation, phonetic: marked.phonetic };

  const parsedJson = extractFirstJsonObject(rawContent);
  if (parsedJson) {
    const translation = typeof (parsedJson as any).translation === 'string' ? (parsedJson as any).translation : '';
    const phonetic = typeof (parsedJson as any).phonetic === 'string' ? (parsedJson as any).phonetic : '';
    if (translation.trim()) return { translation, phonetic };
  }

  return { translation: stripLlmNoise(rawContent), phonetic: '' };
};

const loadHistoryFromConfig = async () => {
  try {
    const config = await host.getConfig();
    if (config && Array.isArray(config.llmTranslateHistory)) {
      historyList.value = (config.llmTranslateHistory as any[])
        .map((item, index) => {
          const rawTranslatedText = typeof item.translatedText === 'string' ? item.translatedText : '';
          const rawPhoneticText = typeof item.phoneticText === 'string' ? item.phoneticText : '';
          const normalized = rawTranslatedText ? parseTranslateResult(rawTranslatedText) : null;
          return {
            id: typeof item.id === 'number' ? item.id : Date.now() + index,
            sourceText: item.sourceText ?? '',
            translatedText: normalized?.translation ?? rawTranslatedText ?? '',
            phoneticText: rawPhoneticText || normalized?.phonetic || '',
            from: item.from ?? '',
            to: item.to ?? '',
            timestamp: typeof item.timestamp === 'number' ? item.timestamp : Date.now(),
          };
        })
        .sort((a, b) => b.timestamp - a.timestamp);
    }

    if (typeof config?.llmTranslateIsHistoryCollapsed === 'boolean') {
      isHistoryCollapsed.value = config.llmTranslateIsHistoryCollapsed;
    }

    if (typeof config?.llmTranslateIsPhoneticCollapsed === 'boolean') {
      isPhoneticCollapsed.value = config.llmTranslateIsPhoneticCollapsed;
    }

    if (typeof config?.llmTranslateShowHistorySection === 'boolean') {
      showHistorySection.value = config.llmTranslateShowHistorySection;
    }

    if (typeof config?.llmTranslateShowPhoneticSection === 'boolean') {
      showPhoneticSection.value = config.llmTranslateShowPhoneticSection;
    }

    if (config?.llmTranslateModelId) {
      selectedModelId.value = config.llmTranslateModelId;
    }

    if (config?.llmTranslateRequestOptions) {
      requestOptions.value = {
        maxOutputTokens: Number(config.llmTranslateRequestOptions.maxOutputTokens) || 0,
        temperature:
          typeof config.llmTranslateRequestOptions.temperature === 'number'
            ? config.llmTranslateRequestOptions.temperature
            : 0.3,
      };
      hasLoadedRequestOptionsFromConfig.value = true;
    }

    if (config?.llmTranslateLocalInputLimit) {
      localInputLimit.value = Number(config.llmTranslateLocalInputLimit) || 0;
    }
  } catch (error) {
    console.error('[LLM Translate] Failed to load history from config:', error);
  }
};

const saveHistoryToConfig = async () => {
  try {
    const config = await host.getConfig();
    if (!config) {
      return;
    }
    config.llmTranslateHistory = toSerializable(historyList.value);
    config.llmTranslateSourceLang = sourceLang.value;
    config.llmTranslateTargetLang = targetLang.value;
    config.llmTranslateModelId = selectedModelId.value;
    config.llmTranslateRequestOptions = toSerializable(requestOptions.value);
    config.llmTranslateLocalInputLimit = localInputLimit.value;
    await host.setConfig(config);
  } catch (error) {
    console.error('[LLM Translate] Failed to save history to config:', error);
  }
};

watch(
  () => [sourceLang.value, targetLang.value, selectedModelId.value],
  async () => {
    try {
      const config = await host.getConfig();
      if (!config) {
        return;
      }
      config.llmTranslateSourceLang = sourceLang.value;
      config.llmTranslateTargetLang = targetLang.value;
      config.llmTranslateModelId = selectedModelId.value;
      await host.setConfig(config);
    } catch (error) {
      console.error('[LLM Translate] Failed to persist lang prefs to config:', error);
    }
  }
);

watch(
  () => requestOptions.value,
  async () => {
    try {
      const config = await host.getConfig();
      if (!config) {
        return;
      }
      config.llmTranslateRequestOptions = toSerializable(requestOptions.value);
      await host.setConfig(config);
    } catch (error) {
      console.error('[LLM Translate] Failed to persist request options:', error);
    }
  },
  { deep: true }
);

watch(
  () => [showHistorySection.value, showPhoneticSection.value],
  () => {
    void persistUiPrefsToConfig();
  }
);

const resolveModelList = (data: any) => {
  const rootBaseUrl = data?.baseUrl;
  const rootApiKey = data?.apiKey ?? '';
  const rootLocalLimit =
    data?.maxLocalInputTokens ?? data?.maxInputTokens ?? data?.max_input_tokens ?? 0;
  const rootVendor = data?.vendor;
  const rootDisableThinking = Boolean(data?.disableThinking);

  if (Array.isArray(data?.models)) {
    return (data.models as any[])
      .map((item, index) => ({
        id: item.id || item.name || `model-${index}`,
        name: item.name || item.model || `模型 ${index + 1}`,
        vendor: item.vendor ?? rootVendor,
        disableThinking: Boolean(item.disableThinking ?? rootDisableThinking),
        baseUrl: item.baseUrl || rootBaseUrl,
        apiKey: item.apiKey ?? rootApiKey,
        model: item.model,
        maxLocalInputTokens:
          item.maxLocalInputTokens ??
          item.maxInputTokens ??
          item.max_input_tokens ??
          rootLocalLimit,
        maxOutputTokens: item.maxOutputTokens ?? item.max_tokens ?? item.max_output_tokens,
        temperature: item.temperature,
      }))
      .filter((item) => item.baseUrl && item.model);
  }

  if (data?.baseUrl && data?.model) {
    return [
      {
        id: data.id || 'default',
        name: data.name || data.model,
        vendor: data.vendor,
        disableThinking: Boolean(data.disableThinking),
        baseUrl: data.baseUrl,
        apiKey: data.apiKey ?? '',
        model: data.model,
        maxLocalInputTokens: data.maxLocalInputTokens ?? data.maxInputTokens ?? data.max_input_tokens,
        maxOutputTokens: data.maxOutputTokens ?? data.max_tokens ?? data.max_output_tokens,
        temperature: data.temperature,
      },
    ];
  }

  return [];
};

// 宿主侧 LLM 配置文档（config-llm.yml；密钥不出宿主）。
// Host-side LLM config doc (config-llm.yml; keys never leave the host).
// 宿主路由对缺失文件返回空文档 {}（llmConfigOrEmpty），因此“未填写”走下面的缺字段分支。
// A missing file yields the empty doc {} from the host route, so “not filled in”
// falls into the missing-fields branch below.
const loadLlmConfig = async () => {
  let data: LlmConfigDoc;
  try {
    data = await host.getLlmConfig();
  } catch (error) {
    console.error('[LLM Translate] Failed to load llm-config:', error);
    llmConfig.value = null;
    ElMessage.error('读取 LLM 配置失败（/llm-config），请检查宿主配置。');
    return;
  }
  if (!data || (!data.baseUrl && !Array.isArray(data.models))) {
    llmConfig.value = null;
    ElMessage.warning('LLM 配置缺少 baseUrl/apiKey/model 字段，请在宿主侧填写 config-llm.yml。');
    return;
  }

  const list = resolveModelList(data);
  llmModelList.value = list;
  if (!list.length) {
    llmConfig.value = null;
    ElMessage.error('LLM 配置缺少有效的模型条目。');
    return;
  }

  const preferredId = selectedModelId.value || data.defaultModelId || list[0].id;
  selectedModelId.value = preferredId;

  const selected = list.find((item) => item.id === preferredId) || list[0];
  llmConfig.value = selected || null;

  if (!hasLoadedRequestOptionsFromConfig.value && selected) {
    requestOptions.value = {
      maxOutputTokens: selected.maxOutputTokens ?? 0,
      temperature: typeof selected.temperature === 'number' ? selected.temperature : 0.3,
    };
  }

  if (selected?.maxLocalInputTokens) {
    localInputLimit.value = selected.maxLocalInputTokens;
  }
};

watch(
  () => selectedModelId.value,
  (value) => {
    const selected = llmModelList.value.find((item) => item.id === value);
    if (selected) {
      llmConfig.value = selected;
      if (!hasLoadedRequestOptionsFromConfig.value) {
        requestOptions.value = {
          maxOutputTokens: selected.maxOutputTokens ?? 0,
          temperature: typeof selected.temperature === 'number' ? selected.temperature : 0.3,
        };
      }
      if (selected.maxLocalInputTokens) {
        localInputLimit.value = selected.maxLocalInputTokens;
      }
    } else {
      const fallback = llmModelList.value[0] || null;
      llmConfig.value = fallback;
      if (fallback && value !== fallback.id) {
        selectedModelId.value = fallback.id;
      }
    }
  }
);

const copyTranslation = async () => {
  await copyText(translatedText.value);
};

const setAutoToEnglish = () => {
  sourceLang.value = 'auto';
  targetLang.value = 'English';
};

const setAutoToChinese = () => {
  sourceLang.value = 'auto';
  targetLang.value = 'Chinese';
};

const toggleHistory = () => {
  isHistoryCollapsed.value = !isHistoryCollapsed.value;
  void persistUiPrefsToConfig();
};

const togglePhonetic = () => {
  isPhoneticCollapsed.value = !isPhoneticCollapsed.value;
  void persistUiPrefsToConfig();
};

const persistUiPrefsToConfig = async () => {
  try {
    const config = await host.getConfig();
    if (!config) {
      return;
    }
    config.llmTranslateIsHistoryCollapsed = isHistoryCollapsed.value;
    config.llmTranslateIsPhoneticCollapsed = isPhoneticCollapsed.value;
    config.llmTranslateShowHistorySection = showHistorySection.value;
    config.llmTranslateShowPhoneticSection = showPhoneticSection.value;
    await host.setConfig(config);
  } catch (error) {
    console.error('[LLM Translate] Failed to persist ui prefs to config:', error);
  }
};

const abortTranslation = () => {
  if (currentAbortController.value) {
    currentAbortController.value.abort();
    currentAbortController.value = null;
    loading.value = false;
    ElMessage.info('翻译已中断');
  }
};

const translate = async () => {
  if (!llmConfig.value) {
    ElMessage.error('LLM 配置未加载，无法翻译。');
    return;
  }
  if (!sourceText.value.trim()) {
    ElMessage.warning('请输入要翻译的内容。');
    return;
  }

  loading.value = true;
  translatedText.value = '';
  phoneticText.value = '';
  currentAbortController.value?.abort();
  const controller = new AbortController();
  currentAbortController.value = controller;

  try {
    // 宿主侧翻译（aek-translate 引擎）：分块 / 严格提示词 / “展开”重试 /
    // sentinel+JSON 解析全部在 host 完成，provider 密钥只在宿主使用。
    // Host-side translation (aek-translate engine): chunking, strict prompts,
    // the expansion retry and sentinel/JSON parsing all run on the host;
    // provider keys are used host-side only.
    const from = sourceLang.value === 'auto' ? 'auto-detected language' : sourceLang.value;
    const to = targetLang.value;
    const result = await host.translate(
      {
        sourceText: sourceText.value,
        from,
        to,
        modelId: llmConfig.value.id,
        requestOptions: {
          maxOutputTokens: requestOptions.value.maxOutputTokens,
          temperature: requestOptions.value.temperature,
        },
        localInputLimit: localInputLimit.value || llmConfig.value.maxLocalInputTokens || 0,
      },
      controller.signal,
    );

    translatedText.value = result.translation;
    phoneticText.value = result.phonetic;

    const item: LlmTranslateHistoryItem = {
      id: Date.now(),
      sourceText: sourceText.value,
      translatedText: translatedText.value,
      phoneticText: phoneticText.value,
      from,
      to,
      timestamp: Date.now(),
    };
    historyList.value = [item, ...historyList.value].slice(0, 100);
    await saveHistoryToConfig();
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      ElMessage.info('翻译已取消');
    } else if (error instanceof TranslateHttpError) {
      ElMessage.error(`翻译失败：${error.message}`);
    } else {
      console.error('[LLM Translate] Request failed:', error);
      ElMessage.error(`翻译失败：${error instanceof Error ? error.message : String(error)}`);
    }
  } finally {
    loading.value = false;
    currentAbortController.value = null;
  }
};

onMounted(async () => {
  await loadHistoryFromConfig();
  await loadLlmConfig();
});
</script>

<style scoped>
.translate-page {
  display: flex;
  flex-direction: column;
  padding: 12px 16px;
  height: 100%;
  box-sizing: border-box;
}

.content {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
}

.header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.title {
  font-size: 16px;
  font-weight: 600;
}

.config-status {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.config-missing {
  color: #e6a23c;
}

.controls-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.model-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.model-select {
  width: 240px;
}

.model-option {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}

.model-option__title {
  font-size: 13px;
  font-weight: 600;
}

.model-option__desc {
  font-size: 12px;
  color: #909399;
}

.lang-select {
  width: 140px;
}

.arrow {
  font-size: 14px;
  color: #909399;
}

.lang-shortcuts {
  display: flex;
  align-items: center;
  gap: 8px;
}

.upper-row {
  display: flex;
  gap: 8px;
  flex: 3;
  min-height: 0;
}

.pane {
  flex: 1;
  display: flex;
  flex-direction: column;
}

.pane-header {
  font-size: 13px;
  margin-bottom: 4px;
}

.pane-header-with-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.pane-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.textarea :deep(.el-textarea__inner) {
  height: 100%;
  resize: none;
}

.textarea {
  flex: 1;
}

.lower-row {
  flex: 2;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tool-panel {
  border: 1px solid #ebeef5;
  border-radius: 8px;
  padding: 8px;
  box-sizing: border-box;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.side-panels {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.phonetic-section {
  flex: 0.7;
}

.phonetic-header {
  font-size: 13px;
  margin-bottom: 4px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.phonetic-content {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.phonetic-collapsed-mode {
  flex: 0 0 40px;
}

.phonetic-collapsed {
  height: 0;
}

.phonetic-textarea {
  flex: 1;
  min-height: 0;
}

.phonetic-textarea :deep(.el-textarea__inner) {
  height: 100%;
  resize: none;
}

.case-section {
  flex: 1;
  min-height: 0;
}

.case-header {
  font-size: 13px;
  margin-bottom: 6px;
}

.case-content {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.case-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.case-item {
  border: 1px solid #ebeef5;
  border-radius: 6px;
  padding: 8px;
  min-width: 0;
}

.case-item__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
}

.case-item__label {
  font-size: 12px;
  color: #606266;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.case-item__value {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono',
    'Courier New', monospace;
  font-size: 12px;
  color: #303133;
  overflow-wrap: anywhere;
}

.case-empty {
  font-size: 12px;
  color: #909399;
}

.history-section {
  flex: 1.3;
}

.history-collapsed-mode {
  flex: 0 0 40px;
}

.history-header {
  font-size: 13px;
  margin-bottom: 4px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.history-content {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.history-list {
  flex: 1;
  min-height: 0;
}

.history-item {
  padding: 4px 6px;
  border-bottom: 1px solid #f0f0f0;
  font-size: 12px;
}

.history-meta {
  display: flex;
  justify-content: space-between;
  color: #909399;
  margin-bottom: 2px;
}

.history-source {
  color: #606266;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.history-target {
  color: #303133;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.history-empty {
  font-size: 12px;
  color: #909399;
}

.history-collapsed {
  height: 0;
}

.translate-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.translate-settings {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.translate-settings__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
}
</style>
