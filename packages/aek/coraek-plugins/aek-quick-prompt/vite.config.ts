/**
 * Vite build for the quick-prompt SPA (`web/` → `dist/`).
 *
 * The built SPA is served host-side by this plugin's `/ui/quick-prompt`
 * prefix route (`src/web-ui.ts`), so the asset base is that prefix.
 * / vite 构建（web/ → dist/）；产物由宿主前缀路由 /ui/quick-prompt 提供，
 * 因此 base 取该前缀。
 */
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const here = fileURLToPath(new URL('.', import.meta.url))
const webDir = resolve(here, 'web')

export default defineConfig({
  root: webDir,
  base: '/ui/quick-prompt/',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': resolve(webDir, 'src') },
  },
  build: {
    outDir: resolve(here, 'dist'),
    emptyOutDir: true,
    // Chrome 100+ (the host webui target) / 宿主 webui 目标 Chrome 100+
    target: 'chrome100',
  },
})
