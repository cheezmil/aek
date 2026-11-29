// Shared Monaco environment (worker config + custom xdx themes) for the
// quick-prompt page. / 快捷提示词页共享的 Monaco 环境（worker 配置 + 自定义 xdx 主题）。
//
// Monaco is loaded lazily (`await import('monaco-editor')`) so the initial
// chunk stays small; the `?worker` imports below are Vite code-split workers.
/** The loaded monaco MODULE namespace (a value, not just the types). / 加载后的 monaco 模块命名空间（值）。 */
export type MonacoModule = typeof import('monaco-editor')
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker'
import cssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker'
import htmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker'
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker'

// Configure MonacoEnvironment for workers / 配置 MonacoEnvironment 以正确加载 workers
export const setupMonacoEnvironment = (): void => {
  // In browser/electron renderer, `globalThis` is window/self.
  // 在浏览器/Electron 渲染进程里 globalThis 等同于 window/self
  const g = globalThis as { MonacoEnvironment?: { getWorker: (id: unknown, label: string) => Worker } }
  g.MonacoEnvironment = {
    getWorker(_: unknown, label: string) {
      switch (label) {
        case 'json':
          return new (jsonWorker as unknown as new () => Worker)()
        case 'css':
        case 'scss':
        case 'less':
          return new (cssWorker as unknown as new () => Worker)()
        case 'html':
        case 'handlebars':
        case 'razor':
          return new (htmlWorker as unknown as new () => Worker)()
        case 'typescript':
        case 'javascript':
          return new (tsWorker as unknown as new () => Worker)()
        default:
          return new (editorWorker as unknown as new () => Worker)()
      }
    },
  }
}

let monacoPromise: Promise<MonacoModule> | null = null

/**
 * Load the monaco module (once), defining the custom xdx themes on first use.
 * / 加载 monaco 模块（单次），首次时定义自定义 xdx 主题。
 */
export function loadMonaco(): Promise<MonacoModule> {
  if (!monacoPromise) {
    monacoPromise = (async () => {
      setupMonacoEnvironment()
      // Lazy import to ensure MonacoEnvironment is set first / 懒加载以确保先设置 MonacoEnvironment
      const monaco = await import('monaco-editor')
      defineXdxThemes(monaco)
      return monaco
    })()
  }
  return monacoPromise
}

function defineXdxThemes(monaco: MonacoModule): void {
  const rules = [
    // Markdown headings / Markdown 标题
    { token: 'keyword.md', foreground: '569CD6' },
    { token: 'keyword.md.header', foreground: '569CD6' },
    { token: 'markup.heading', foreground: '569CD6' },
    { token: 'markup.heading.markdown', foreground: '569CD6' },
  ]
  monaco.editor.defineTheme('xdx-light-modern', { base: 'vs', inherit: true, rules, colors: {} })
  monaco.editor.defineTheme('xdx-dark-modern', { base: 'vs-dark', inherit: true, rules, colors: {} })
}
