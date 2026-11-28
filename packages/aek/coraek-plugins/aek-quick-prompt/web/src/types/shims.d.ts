/// <reference types="vite/client" />

// Vue single-file components: Vite compiles them; declare the module shape so
// plain `tsc` (and the editor) resolve `*.vue` imports without vue-tsc.
declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  export default component
}

// Third-party packages that ship no type declarations.
declare module 'vue3-virtual-scroller' {
  import type { DefineComponent, Plugin } from 'vue'
  const RecycleScroller: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  const DynamicScroller: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  const DynamicScrollerItem: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  const VirtualScroller: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  const VirtualScrollerItem: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  const VueVirtualScroller: Plugin & {
    RecycleScroller: typeof RecycleScroller
    DynamicScroller: typeof DynamicScroller
    DynamicScrollerItem: typeof DynamicScrollerItem
    VirtualScroller: typeof VirtualScroller
    VirtualScrollerItem: typeof VirtualScrollerItem
  }
  export default VueVirtualScroller
  export { RecycleScroller, DynamicScroller, DynamicScrollerItem, VirtualScroller, VirtualScrollerItem }
}
