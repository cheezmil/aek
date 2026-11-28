// Reusable preset group logic for the quick-prompt page. / 快捷提示词页面可复用的预设组逻辑。
//
// Each "preset group" (预设提示词1 / 预设提示词2) owns:
//   - a Monaco editor instance bound to a store-backed prompt string,
//   - a numbered buttons row (1..N) backed by md files,
//   - add / delete / favorite / context-menu operations,
//   - config persistence for active index / count / favorites.
//
// The page instantiates this composable twice (group 1 and group 2), passing
// the matching store refs and config keys. Group 1 keeps the legacy config keys
// (isPresetPromptEnabled / activePresetIndex / presetCount / presetFavorites) for
// backward compatibility; group 2 uses the *2-suffixed keys.
//
// 每组预设拥有：一个绑定到 store 提示词字符串的 Monaco 编辑器、基于 md 文件的
// 数字按钮行（1..N）、新增/删除/收藏/右键菜单操作，以及激活索引/数量/收藏的配置持久化。
// 页面调用本组合式函数两次（预设1 与 预设2），传入对应的 store 引用与配置键。
// 预设1 沿用旧配置键以向后兼容；预设2 使用带 *2 后缀的键。
import { ref, watch, nextTick, onBeforeUnmount, type Ref } from 'vue'
import { ElMessageBox } from 'element-plus'
// 宿主桥：config 文档 + prompt 文件（REST，数据根相对路径）/ host bridge: config doc + prompt files
import host from '@/api/host-api'

export interface PresetGroupOptions {
  /** Group number, 1 or 2 (only used for logging). / 组号，1 或 2（仅用于日志） */
  group: number
  /** Display label, e.g. "预设提示词1". / 显示名称，如「预设提示词1」 */
  label: string
  /** Relative directory holding the group's md files, e.g. "pages/.../md" or "pages/.../md2". / 组 md 文件相对目录 */
  filesDir: string
  /** Store-backed enabled flag. / 启用开关（store 引用） */
  enabled: Ref<boolean>
  /** Store-backed prompt text. / 提示词文本（store 引用） */
  prompt: Ref<string>
  /** Store-backed active preset index. / 当前激活预设索引（store 引用） */
  activeIndex: Ref<number>
  /** Store-backed total preset count. / 预设总数（store 引用） */
  count: Ref<number>
  /** Store-backed favorite list. / 收藏列表（store 引用） */
  favorites: Ref<number[]>
  /** Config key for persisting active index. / 持久化激活索引的配置键 */
  configActiveKey: string
  /** Config key for persisting count. / 持久化数量的配置键 */
  configCountKey: string
  /** Config key for persisting favorites. / 持久化收藏的配置键 */
  configFavoritesKey: string
  /** Returns the shared monaco module (null until loaded). / 返回共享 monaco 模块（加载前为 null） */
  getMonacoModule: () => any
  /** Factory producing monaco editor options from an initial value. / 由初始值生成 monaco 编辑器选项的工厂 */
  monacoBaseOptions: (value: string) => any
  /** Optional logger. / 可选日志器 */
  $log?: { log?: (...args: any[]) => void; error?: (...args: any[]) => void }
}

/**
 * Create a self-contained preset group. / 创建一个自包含的预设组。
 */
export function usePresetGroup(opts: PresetGroupOptions) {
  // Template-bound refs / 模板绑定的引用
  const containerRef = ref<HTMLElement | null>(null)
  const buttonsRowRef = ref<HTMLElement | null>(null)
  const contextMenu = ref<{ visible: boolean; index: number; x: number; y: number }>({
    visible: false,
    index: 0,
    x: 0,
    y: 0,
  })

  // Editor instance (not reactive). / 编辑器实例（非响应式）
  let editor: any | null = null
  let suppressModelToState = false
  let suppressStateToModel = false

  const filePath = (idx: number) => `${opts.filesDir}/${idx}.md`

  // Patch a few keys onto config.yaml via getConfig/setConfig (state still lives in Pinia).
  // 通过 getConfig/setConfig 把若干键写回 config.yaml（状态仍由 Pinia 持有）。
  const patchConfig = async (patch: Record<string, any>) => {
    try {
      const config = await host.getConfig()
      Object.assign(config, patch)
      await host.setConfig(config)
    } catch (err) {
      opts.$log?.error?.(`[preset${opts.group}] failed to persist config:`, err)
    }
  }

  // Debounced persistence of prompt text to the active md file.
  // 将提示词文本防抖持久化到当前激活的 md 文件。
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  watch(
    () => opts.prompt.value,
    (newVal) => {
      const idx = opts.activeIndex.value
      if (idx < 1 || idx > opts.count.value) return
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = setTimeout(() => {
        host
          .writeFile(filePath(idx), newVal || '')
          .catch((err: any) => opts.$log?.error?.(`[preset${opts.group}] failed to save ${idx}.md:`, err))
      }, 500)
    },
  )

  // Load a preset file by index, saving the currently active one first.
  // 按索引加载预设文件，切换前先把当前激活的内容落盘。
  const loadPresetFile = async (index: number) => {
    const currentIdx = opts.activeIndex.value
    if (currentIdx >= 1 && currentIdx <= opts.count.value && currentIdx !== index) {
      const currentContent = opts.prompt.value || ''
      try {
        await host.writeFile(filePath(currentIdx), currentContent)
      } catch (err) {
        opts.$log?.error?.(`[preset${opts.group}] failed to save ${currentIdx}.md before switch:`, err)
      }
    }

    // Update active index immediately (UI feedback). / 立即更新激活索引（UI 即时反馈）
    opts.activeIndex.value = index

    let content = ''
    try {
      content = (await host.readFile(filePath(index))) || ''
    } catch (err) {
      opts.$log?.error?.(`[preset${opts.group}] failed to read ${index}.md:`, err)
    }

    // Set store directly (bypass computed setters if any). / 直接设置 store
    opts.prompt.value = content

    await patchConfig({ [opts.configActiveKey]: index })
  }

  // Append a new preset slot and switch to it. / 追加一个预设槽位并切过去。
  const addPreset = async () => {
    const curIdx = opts.activeIndex.value
    if (curIdx >= 1 && curIdx <= opts.count.value) {
      try {
        await host.writeFile(filePath(curIdx), opts.prompt.value || '')
      } catch (err) {
        opts.$log?.error?.(`[preset${opts.group}] failed to save ${curIdx}.md:`, err)
      }
    }

    const nextIdx = opts.count.value + 1
    opts.count.value = nextIdx

    try {
      await host.writeFile(filePath(nextIdx), '')
    } catch (err) {
      opts.$log?.error?.(`[preset${opts.group}] failed to create ${nextIdx}.md:`, err)
    }
    await patchConfig({ [opts.configCountKey]: nextIdx, [opts.configActiveKey]: nextIdx })

    opts.activeIndex.value = nextIdx
    opts.prompt.value = ''

    // Scroll the row to the end to reveal the new button. / 横向滚动到末尾露出新按钮
    await nextTick()
    const row = buttonsRowRef.value
    if (row) row.scrollTo({ left: row.scrollWidth, behavior: 'smooth' })
  }

  // Delete a preset slot and shift later ones down to keep contiguous numbering.
  // 删除某个预设，并把其后的预设前移以保持连续编号。
  const deletePresetAt = async (index: number) => {
    const n = opts.count.value
    if (index < 1 || index > n) return

    // Flush the currently active editor content first. / 先落盘当前激活预设内容
    const activeIdx = opts.activeIndex.value
    if (activeIdx >= 1 && activeIdx <= n) {
      await host.writeFile(filePath(activeIdx), opts.prompt.value || '')
    }

    // Shift contents down: copy k -> k-1 for k in (index+1 .. n). / 逐个后移：把 k 内容写入 k-1
    for (let k = index + 1; k <= n; k++) {
      const content = (await host.readFile(filePath(k))) ?? ''
      await host.writeFile(filePath(k - 1), content)
    }

    // Remove the now-orphaned last file. / 删除现在多余的最后一个文件
    await host.deleteFile(filePath(n))

    const newCount = n - 1
    // Prefer the neighbor that moved into this slot. / 优先落在填补该位置的相邻预设上
    let newActive = opts.activeIndex.value
    if (newActive > index) newActive -= 1
    if (newActive === index) newActive = Math.min(index, newCount)
    if (newActive < 1) newActive = newCount >= 1 ? 1 : 0

    opts.count.value = newCount
    await patchConfig({ [opts.configCountKey]: newCount, [opts.configActiveKey]: newActive })

    opts.activeIndex.value = newActive
    if (newActive >= 1) {
      const content = (await host.readFile(filePath(newActive))) ?? ''
      opts.prompt.value = content
    } else {
      opts.prompt.value = ''
    }
  }

  const closePresetContextMenu = () => {
    contextMenu.value.visible = false
  }

  const openPresetContextMenu = (e: MouseEvent, index: number) => {
    // Offset 1px so an edge click doesn't immediately close via the document listener.
    // 偏移 1px，避免紧贴边缘的点击被文档级监听立即关闭
    contextMenu.value = { visible: true, index, x: e.clientX + 1, y: e.clientY + 1 }
  }

  const confirmDeletePreset = async () => {
    const idx = contextMenu.value.index
    closePresetContextMenu()
    try {
      await ElMessageBox.confirm(
        `确定删除${opts.label} ${idx}？删除后其后的预设会自动前移补位，且无法撤销。`,
        `确认删除${opts.label}`,
        { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
      )
    } catch {
      return // user cancelled / 用户取消
    }
    await deletePresetAt(idx)
  }

  // Toggle favorite state for a preset number and persist. / 切换某预设的收藏状态并持久化。
  const toggleFavorite = (n: number) => {
    const list = opts.favorites.value
    const i = list.indexOf(n)
    if (i >= 0) list.splice(i, 1)
    else list.push(n)
    void patchConfig({ [opts.configFavoritesKey]: [...list] })
  }

  // --- Monaco editor mount/unmount --- / Monaco 编辑器挂载/销毁 ---
  const mount = () => {
    const monaco = opts.getMonacoModule()
    if (!monaco || !containerRef.value || editor) return
    editor = monaco.editor.create(containerRef.value, opts.monacoBaseOptions(opts.prompt.value))

    // Model -> state sync. / 编辑器内容同步到状态
    editor.onDidChangeModelContent(() => {
      if (!editor) return
      if (suppressModelToState) return
      suppressStateToModel = true
      opts.prompt.value = editor.getValue()
      suppressStateToModel = false
    })
  }

  const unmount = () => {
    try {
      editor?.dispose?.()
    } finally {
      editor = null
    }
  }

  // Apply option updates (e.g. line numbers) to this editor. / 给该编辑器应用选项更新（如行号）
  const updateOptions = (options: any) => {
    editor?.updateOptions?.(options)
  }

  // State -> model sync (e.g. switching preset files). / 状态变化同步到编辑器（如切换预设文件）
  watch(
    () => opts.prompt.value,
    (value) => {
      if (!editor) return
      if (suppressStateToModel) return
      const nextValue = value ?? ''
      if (editor.getValue() === nextValue) return
      suppressModelToState = true
      editor.setValue(nextValue)
      suppressModelToState = false
    },
  )

  // Mount/unmount the editor as the enable toggle flips. / 随启用开关挂载/销毁编辑器
  watch(
    () => opts.enabled.value,
    async (enabled) => {
      if (enabled) {
        await nextTick()
        mount()
      } else {
        unmount()
      }
    },
  )

  // On initial mount, load the active preset file if any. / 初始挂载时若有激活预设则载入
  const loadActiveIfAny = async () => {
    if (opts.activeIndex.value > 0 && opts.activeIndex.value <= opts.count.value) {
      await loadPresetFile(opts.activeIndex.value)
    }
  }

  onBeforeUnmount(() => {
    unmount()
  })

  return {
    containerRef,
    buttonsRowRef,
    contextMenu,
    loadPresetFile,
    addPreset,
    deletePresetAt,
    confirmDeletePreset,
    openPresetContextMenu,
    closePresetContextMenu,
    toggleFavorite,
    mount,
    unmount,
    updateOptions,
    loadActiveIfAny,
  }
}
