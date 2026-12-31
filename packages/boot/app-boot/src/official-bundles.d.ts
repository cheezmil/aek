/** Official bundles offered without installing their provider runtimes in the DSH distribution. */
// slim-r5b: dsh-package-manifest cut (B族) — display-metadata face inlined locally.
export interface PluginLocalizedMeta {
  readonly title?: string | { readonly en: string; readonly [locale: string]: string }
  readonly description?: string | { readonly en: string; readonly [locale: string]: string }
  readonly icon?: string
  readonly error?: string
}
export { ON_DEMAND_BUNDLES } from './official-bundle-packages.ts'
/** Offline discovery metadata; installation state and the requested version belong to the running host. */
export interface OfficialBundleCatalogEntry {
  /** Exact npm package name accepted by the existing bundle installer. */
  readonly packageName: string
  /** Package-owned localized text and a self-contained icon, embedded without provider code. */
  readonly meta: Required<Pick<PluginLocalizedMeta, 'title' | 'description' | 'icon'>>
}
export { OFFICIAL_ON_DEMAND_CATALOG } from './official-bundles.generated.ts'
//# sourceMappingURL=official-bundles.d.ts.map
