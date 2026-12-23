// Reusable preset group logic for the quick-prompt page (React port). / 快捷提示词页面可复用的预设组逻辑（React 版）。
//
// Each "preset group" (预设提示词1 .. 预设提示词6) owns:
//   - a Monaco editor instance bound to a store-backed prompt string,
//   - a numbered buttons row (1..N) backed by md files,
//   - add / delete / favorite / context-menu operations,
//   - config persistence for active index / count / favorites.
//
// 每组预设拥有：一个绑定到 store 提示词字符串的 Monaco 编辑器、基于 md 文件的
// 数字按钮行（1..N）、新增/删除/收藏/右键菜单操作，以及激活索引/数量/收藏的配置持久化。
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type * as monacoNs from 'monaco-editor'
import type { MonacoModule } from './monaco-env'
// 宿主桥：config 文档 + prompt 文件（REST，数据根相对路径）/ host bridge: config doc + prompt files
import host from '@/api/host-api'
import log from '@/utils/loglevel'
import { app, type AppState } from '@/store'
import { useI18n } from '@/i18n'

export interface PresetGroupConfig {
  /** Group number, 1..6 (used for logging + dynamic store/config keys). / 组号（用于日志与动态键名） */
  group: number
  /** Display label, e.g. "预设提示词1". / 显示名称 */
  label: string
  /** Relative directory holding the group's md files. / 组 md 文件相对目录 */
  filesDir: string
  // Store field names (typed via keyof AppState so we avoid `as any`).
  // 状态字段名（经 keyof AppState 类型约束）
  enabledKey: keyof AppState
  promptKey: keyof AppState
  activeKey: keyof AppState
  countKey: keyof AppState
  favoritesKey: keyof AppState
  /** Config key for persisting active index. / 持久化激活索引的配置键 */
  configActiveKey: string
  /** Config key for persisting count. / 持久化数量的配置键 */
  configCountKey: string
  /** Config key for persisting favorites. / 持久化收藏的配置键 */
  configFavoritesKey: string
  /** Returns the shared monaco module (null until loaded). / 返回共享 monaco 模块（加载前为 null） */
  getMonacoModule: () => MonacoModule | null
  /** Factory producing monaco editor options from an initial value. / 由初始值生成 monaco 编辑器选项的工厂 */
  monacoBaseOptions: (value: string) => monacoNs.editor.IStandaloneEditorConstructionOptions
}

/**
 * Create a self-contained preset group. / 创建一个自包含的预设组。
 */
export function usePresetGroup(opts: PresetGroupConfig) {
  const { tf } = useI18n()
  const s = app.getState()
  // Template-bound reactive values (read from the external store each render).
  // 模板绑定的响应式值（每次渲染从外部 store 读取）
  const enabled = s[opts.enabledKey] as boolean
  const prompt = s[opts.promptKey] as string
  const activeIndex = s[opts.activeKey] as number
  const count = s[opts.countKey] as number
  const favorites = s[opts.favoritesKey] as number[]

  const containerRef = useRef<HTMLDivElement | null>(null)
  const buttonsRowRef = useRef<HTMLDivElement | null>(null)
  const [contextMenu, setContextMenu] = useState<{ visible: boolean; index: number; x: number; y: number }>({
    visible: false,
    index: 0,
    x: 0,
    y: 0,
  })

  // Editor instance (not reactive). / 编辑器实例（非响应式）
  const editorRef = useRef<monacoNs.editor.IStandaloneCodeEditor | null>(null)
  const suppressModelToState = useRef(false)
  const suppressStateToModel = useRef(false)

  const filePath = (idx: number) => `${opts.filesDir}/${idx}.md`

  // Patch a few keys onto config.json5 via getConfig/setConfig.
  // 通过 getConfig/setConfig 把若干键写回 config.json5
  const patchConfig = useCallback(
    async (patch: Record<string, unknown>) => {
      try {
        const config = await host.getConfig()
        Object.assign(config, patch)
        await host.setConfig(config)
      } catch (err) {
        log.error(`[preset${opts.group}] failed to persist config:`, err)
      }
    },
    [opts.group],
  )

  // Debounced persistence of prompt text to the active md file.
  // 将提示词文本防抖持久化到当前激活的 md 文件。
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    const idx = activeIndex
    if (idx < 1 || idx > count) return
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      host
        .writeFile(filePath(idx), prompt || '')
        .catch((err: unknown) => log.error(`[preset${opts.group}] failed to save ${idx}.md:`, err))
    }, 500)
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current)
    }
  }, [prompt, activeIndex, count, opts.group])

  // Load a preset file by index, saving the currently active one first.
  // 按索引加载预设文件，切换前先把当前激活的内容落盘。
  const loadPresetFile = useCallback(
    async (index: number) => {
      const st = app.getState()
      const currentIdx = st[opts.activeKey] as number
      const currentContent = st[opts.promptKey] as string
      const curCount = st[opts.countKey] as number
      if (currentIdx >= 1 && currentIdx <= curCount && currentIdx !== index) {
        try {
          await host.writeFile(filePath(currentIdx), currentContent)
        } catch (err) {
          log.error(`[preset${opts.group}] failed to save ${currentIdx}.md before switch:`, err)
        }
      }
      // Update active index immediately (UI feedback). / 立即更新激活索引（UI 即时反馈）
      app.set({ [opts.activeKey]: index } as Partial<AppState>)
      let content = ''
      try {
        content = (await host.readFile(filePath(index))) || ''
      } catch (err) {
        log.error(`[preset${opts.group}] failed to read ${index}.md:`, err)
      }
      app.set({ [opts.promptKey]: content } as Partial<AppState>)
      await patchConfig({ [opts.configActiveKey]: index })
    },
    [opts],
  )

  // Append a new preset slot and switch to it. / 追加一个预设槽位并切过去。
  const addPreset = useCallback(async () => {
    const st = app.getState()
    const curIdx = st[opts.activeKey] as number
    const curCount = st[opts.countKey] as number
    const curPrompt = st[opts.promptKey] as string
    if (curIdx >= 1 && curIdx <= curCount) {
      try {
        await host.writeFile(filePath(curIdx), curPrompt || '')
      } catch (err) {
        log.error(`[preset${opts.group}] failed to save ${curIdx}.md:`, err)
      }
    }
    const nextIdx = curCount + 1
    try {
      await host.writeFile(filePath(nextIdx), '')
    } catch (err) {
      log.error(`[preset${opts.group}] failed to create ${nextIdx}.md:`, err)
    }
    app.set({ [opts.countKey]: nextIdx, [opts.activeKey]: nextIdx, [opts.promptKey]: '' } as Partial<AppState>)
    await patchConfig({ [opts.configCountKey]: nextIdx, [opts.configActiveKey]: nextIdx })
    // Scroll the row to the end to reveal the new button. / 横向滚动到末尾露出新按钮
    const row = buttonsRowRef.current
    if (row) requestAnimationFrame(() => row.scrollTo({ left: row.scrollWidth, behavior: 'smooth' }))
  }, [opts, patchConfig])

  // Delete a preset slot and shift later ones down to keep contiguous numbering.
  // 删除某个预设，并把其后的预设前移以保持连续编号。
  const deletePresetAt = useCallback(
    async (index: number) => {
      const st = app.getState()
      const n = st[opts.countKey] as number
      if (index < 1 || index > n) return
      const activeIdx = st[opts.activeKey] as number
      const curPrompt = st[opts.promptKey] as string
      // Flush the currently active editor content first. / 先落盘当前激活预设内容
      if (activeIdx >= 1 && activeIdx <= n) {
        await host.writeFile(filePath(activeIdx), curPrompt || '')
      }
      // Shift contents down: copy k -> k-1 for k in (index+1 .. n). / 逐个后移
      for (let k = index + 1; k <= n; k++) {
        const content = (await host.readFile(filePath(k))) ?? ''
        await host.writeFile(filePath(k - 1), content)
      }
      // Remove the now-orphaned last file. / 删除现在多余的最后一个文件
      await host.deleteFile(filePath(n))
      const newCount = n - 1
      // Prefer the neighbor that moved into this slot. / 优先落在填补该位置的相邻预设上
      let newActive = activeIdx
      if (newActive > index) newActive -= 1
      if (newActive === index) newActive = Math.min(index, newCount)
      if (newActive < 1) newActive = newCount >= 1 ? 1 : 0
      app.set({ [opts.countKey]: newCount, [opts.activeKey]: newActive } as Partial<AppState>)
      await patchConfig({ [opts.configCountKey]: newCount, [opts.configActiveKey]: newActive })
      if (newActive >= 1) {
        const content = (await host.readFile(filePath(newActive))) ?? ''
        app.set({ [opts.promptKey]: content } as Partial<AppState>)
      } else {
        app.set({ [opts.promptKey]: '' } as Partial<AppState>)
      }
    },
    [opts, patchConfig],
  )

  const closePresetContextMenu = useCallback(() => {
    setContextMenu(c => ({ ...c, visible: false }))
  }, [])

  // Delete the LAST preset slot (count-1), the inverse of addPreset. No confirm
  // dialog (native dialogs are forbidden); the user explicitly clicked "−".
  // 删除最后一个预设槽位（count-1），addPreset 的逆操作。不用确认对话框（禁用原生弹窗）。
  const removePreset = useCallback(async () => {
    const st = app.getState()
    const n = st[opts.countKey] as number
    if (n <= 0) return
    await deletePresetAt(n)
  }, [opts, deletePresetAt])

  const openPresetContextMenu = useCallback((e: React.MouseEvent, index: number) => {
    // Offset 1px so an edge click doesn't immediately close via the document listener.
    // 偏移 1px，避免紧贴边缘的点击被文档级监听立即关闭
    setContextMenu({ visible: true, index, x: e.clientX + 1, y: e.clientY + 1 })
  }, [])

  const confirmDeletePreset = useCallback(async () => {
    const idx = contextMenu.index
    closePresetContextMenu()
    const ok = window.confirm(tf('preset.confirmDelete', { label: opts.label, index: idx }))
    if (!ok) return // user cancelled / 用户取消
    await deletePresetAt(idx)
  }, [contextMenu.index, opts.label, closePresetContextMenu, deletePresetAt, tf])

  // Toggle favorite state for a preset number and persist. / 切换某预设的收藏状态并持久化。
  const toggleFavorite = useCallback(
    (n: number) => {
      const list = [...((app.getState()[opts.favoritesKey] as number[]) ?? [])]
      const i = list.indexOf(n)
      if (i >= 0) list.splice(i, 1)
      else list.push(n)
      app.set({ [opts.favoritesKey]: list } as Partial<AppState>)
      void patchConfig({ [opts.configFavoritesKey]: [...list] })
    },
    [opts, patchConfig],
  )

  // --- Monaco editor mount/unmount --- / Monaco 编辑器挂载/销毁 ---
  const mount = useCallback(() => {
    const monaco = opts.getMonacoModule()
    const container = containerRef.current
    if (!monaco || !container || editorRef.current) return
    editorRef.current = monaco.editor.create(container, opts.monacoBaseOptions(prompt))
    // Model -> state sync. / 编辑器内容同步到状态
    editorRef.current.onDidChangeModelContent(() => {
      const ed = editorRef.current
      if (!ed || suppressModelToState.current) return
      suppressStateToModel.current = true
      app.set({ [opts.promptKey]: ed.getValue() } as Partial<AppState>)
      suppressStateToModel.current = false
    })
  }, [opts, prompt])

  const unmount = useCallback(() => {
    try {
      editorRef.current?.dispose()
    } finally {
      editorRef.current = null
    }
  }, [])

  // Apply option updates (e.g. line numbers) to this editor. / 给该编辑器应用选项更新（如行号）
  const updateOptions = useCallback((options: monacoNs.editor.IStandaloneEditorConstructionOptions) => {
    editorRef.current?.updateOptions(options)
  }, [])

  // BQ29-3: re-layout the editor when its container resizes (preset height setting).
  const layout = useCallback(() => {
    editorRef.current?.layout()
  }, [])

  // State -> model sync (e.g. switching preset files). / 状态变化同步到编辑器（如切换预设文件）
  useEffect(() => {
    const ed = editorRef.current
    if (!ed || suppressStateToModel.current) return
    const nextValue = prompt ?? ''
    if (ed.getValue() === nextValue) return
    suppressModelToState.current = true
    ed.setValue(nextValue)
    suppressModelToState.current = false
  }, [prompt])

  // Mount/unmount the editor as the enable toggle flips. / 随启用开关挂载/销毁编辑器
  useEffect(() => {
    if (enabled) {
      requestAnimationFrame(() => mount())
    } else {
      unmount()
    }
  }, [enabled])

  // On initial mount, load the active preset file if any. / 初始挂载时若有激活预设则载入
  useEffect(() => {
    const st = app.getState()
    const ai = st[opts.activeKey] as number
    const cc = st[opts.countKey] as number
    if (ai > 0 && ai <= cc) void loadPresetFile(ai)
  }, [])

  // Dispose the editor on unmount. / 组件卸载时销毁编辑器
  useEffect(() => {
    return () => {
      unmount()
    }
  }, [unmount])

  return {
    containerRef,
    buttonsRowRef,
    contextMenu,
    enabled,
    prompt,
    activeIndex,
    count,
    favorites,
    loadPresetFile,
    addPreset,
    removePreset,
    deletePresetAt,
    confirmDeletePreset,
    openPresetContextMenu,
    closePresetContextMenu,
    toggleFavorite,
    mount,
    unmount,
    updateOptions,
    layout,
  }
}

export type PresetGroupHandle = ReturnType<typeof usePresetGroup>
export type { RefObject }
