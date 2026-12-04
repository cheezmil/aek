/**
 * The style-gallery rail (the host secondary rail's LOWER section): renders the
 * controls the aek-ui-gallery SPA posts up (`useGalleryRail`) and echoes user
 * actions back down (`postGalleryCmd`).
 *
 * N round (m03493 ②⑧):
 *   - the host secondary rail is split into an UPPER section (the fixed routes
 *     首页/设置页) and this LOWER section (the page-specific controls). The two
 *     use DIFFERENT selection colors so the hierarchy reads: an upper route is
 *     「where you are」, a lower row is 「what you're looking at inside it」.
 *   - the host rail's own search box filters these rows LOCALLY (`needle`) —
 *     no per-keystroke postMessage round-trip to the SPA (the m03493 ⑧ lag).
 *   - groups default CLOSED except the one holding the current style, so the
 *     rail never keeps ~300 style rows mounted at once.
 *   - collapsed (labelsHidden): the swatch is the row's aligned glyph.
 */
import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import { postGalleryCmd, useGalleryRail } from './gallery-rail.ts'
import type { GalleryRailRow, GalleryRailSection } from './gallery-rail.ts'

const ROW_BASE =
  'relative flex h-8.5 w-full items-center gap-2 rounded-sm px-2 text-aek-13 font-medium bg-transparent border-0 text-left whitespace-nowrap cursor-pointer transition-colors duration-140 ease-aek focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2'
/** Idle row: secondary text, hover wash + full text. */
const ROW_INACTIVE = 'text-text-secondary hover:bg-surface-hover hover:text-text'
/** LOWER-section selection (a lower row, not an upper route): a calm accent
     tint, no left bar — deliberately DIFFERENT from the upper route's strong
     orange so the two levels read apart (m03493 ② 「上下栏选中颜色要有区别」). */
const LOWER_ACTIVE = 'text-accent-ink bg-surface-hover hover:bg-surface-hover hover:text-accent-ink'

/** Three tiny swatch chips (bg / accent / accent-deep) for a style row. */
function Swatch({ colors, labelsHidden }: { colors?: [string, string, string]; labelsHidden: boolean }) {
  if (colors === undefined) return null
  return (
    <span className={cn('flex flex-none items-center gap-0.5', labelsHidden && 'justify-center')}>
      {colors.map((c, i) => (
        <span
          key={i}
          className="size-2.5 rounded-aek-bar border border-border"
          style={{ backgroundColor: c }}
        />
      ))}
    </span>
  )
}

/**
 * A lower-section row. When the labels are hidden the row centers its glyph
 * (a style row's swatch) so the collapsed column stays aligned (m03493 ②).
 */
function LowerRow({ row, labelsHidden }: { row: GalleryRailRow; labelsHidden: boolean }) {
  const hasGlyph = row.colors !== undefined
  return (
    <button
      type="button"
      className={cn(ROW_BASE, row.active ? LOWER_ACTIVE : ROW_INACTIVE, labelsHidden && 'justify-center px-0', !hasGlyph && labelsHidden && 'invisible')}
      aria-current={row.active ? 'page' : undefined}
      title={row.label}
      onClick={() => { if (row.cmd !== undefined) postGalleryCmd(row.cmd) }}
    >
      <Swatch colors={row.colors} labelsHidden={labelsHidden} />
      <span data-aek-trunc={row.id} className={cn('min-w-0 flex-1 overflow-hidden text-ellipsis text-left', labelsHidden && 'hidden')}>{row.label}</span>
    </button>
  )
}

export function GalleryRail({ labelsHidden = false, needle = '' }: { labelsHidden?: boolean; needle?: string }) {
  const model = useGalleryRail()

  // N round: the host rail's search filters the LOWER style rows locally — no
  // postMessage to the SPA per keystroke (the m03493 ⑧ 掉帧 fix).
  const q = needle.trim().toLowerCase()

  const views = model?.sections.find(section => section.key === 'views')
  const statRow = views?.rows.find(row => row.kind === 'stat')
  const toggles = views?.rows.filter(row => row.kind === undefined)
  const groups = (model?.sections.filter(section => section.key !== 'views') ?? [])
    .map((section) => {
      if (q === '') return section
      const rows = section.rows.filter(row => row.label.toLowerCase().includes(q))
      return { ...section, rows }
    })
    .filter(section => section.rows.length > 0)

  if (model === null) return null

  return (
    <div className="flex flex-col gap-2">
      {/* The view toggles (the retired TopBar's tabs / 4 pool chips). */}
      {toggles !== undefined && toggles.length > 0 ? (
        <div className="flex flex-col gap-0.5">
          {toggles.map(row => (
            <LowerRow key={row.id} row={row} labelsHidden={labelsHidden} />
          ))}
        </div>
      ) : null}

      {statRow !== undefined ? (
        <div className={cn('px-2 text-aek-11 tabular-nums text-text-muted', labelsHidden && 'hidden')}>{statRow.label}</div>
      ) : null}

      {/* The grouped style list: one collapsible section per group. */}
      {groups.length > 0 ? (
        <div className="flex flex-col gap-2">
          {q !== '' ? (
            // Live search: flatten every matching row (no group chrome).
            <ul className="flex flex-col gap-0.5">
              {groups.flatMap(section => section.rows).map(row => (
                <li key={row.id}><LowerRow row={row} labelsHidden={labelsHidden} /></li>
              ))}
            </ul>
          ) : (
            groups.map(section => (
              <GalleryGroup key={section.key} section={section} labelsHidden={labelsHidden} />
            ))
          )}
        </div>
      ) : null}
    </div>
  )
}

function GalleryGroup({ section, labelsHidden }: {
  section: GalleryRailSection
  labelsHidden: boolean
}) {
  // N round ⑧: groups default CLOSED (fewer mounted rows); a group that the
  // SPA marks `defaultOpen` (the one holding the current style) auto-opens.
  const [open, setOpen] = useState(section.defaultOpen === true)
  useEffect(() => { if (section.defaultOpen) { setOpen(true) } }, [section.defaultOpen])
  return (
    <div className="flex flex-col">
      <button
        type="button"
        className={cn('flex w-full items-center gap-1 rounded-sm border-0 bg-transparent p-1 text-aek-11 font-semibold text-text-muted cursor-pointer transition-colors duration-140 ease-aek hover:text-text', labelsHidden && 'justify-center')}
        aria-expanded={open}
        onClick={() => { setOpen((value) => { return !value }) }}
      >
        <span className={cn('inline-flex flex-none text-text-muted transition-transform duration-140', !open && '-rotate-90')}>▾</span>
        <span className={cn('min-w-0 overflow-hidden text-ellipsis', labelsHidden && 'hidden')}>{section.title}</span>
      </button>
      {open ? (
        <ul className="mt-0.5 flex flex-col gap-0.5 pl-1">
          {section.rows.map(row => (
            <li key={row.id}><LowerRow row={row} labelsHidden={labelsHidden} /></li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
