/**
 * The style-gallery rail: renders the controls the aek-ui-gallery SPA posts
 * up (`useGalleryRail`) into the host's secondary rail, and echoes user
 * actions back down (`postGalleryCmd`).
 *
 * BQ14 (m01855 ①): the retired TopBar's tabs / stat + the 4 pool chips + the
 * grouped style list moved out of the SPA's own aside into this host rail. The
 * SPA stays the source of truth; this is a remote view + input.
 * M round (m01855): the pool search box moved BACK into the SPA's main content
 * area (the panel owns its own filtering input); the rail keeps everything
 * else.
 */
import { useState } from 'react'
import { cn } from '@/lib/utils'
import { postGalleryCmd, useGalleryRail } from './gallery-rail.ts'
import type { GalleryRailSection } from './gallery-rail.ts'

const ROW_BASE =
  'relative flex h-8.5 w-full items-center gap-2 rounded-sm px-2 text-aek-13 font-medium bg-transparent border-0 text-left whitespace-nowrap cursor-pointer transition-colors duration-140 ease-aek focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2'
/** Idle row: secondary text, hover wash + full text. */
const ROW_INACTIVE = 'text-text-secondary hover:bg-surface-hover hover:text-text'
/** The one true selection (the current style row): the full orange state.
    It is the ONLY strong-selected row in the art family's secondary rail —
    the art route rows are demoted to accent-text in PluginSubNav (M2 round,
    m03335 「二级侧边栏只能选中一个」). */
const ROW_ACTIVE =
  'text-accent-ink bg-accent-soft hover:bg-accent-soft hover:text-accent-ink before:absolute before:content-[""] before:left-0 before:top-1.5 before:bottom-1.5 before:w-0.75 before:rounded-r-aek-bar before:bg-primary'
/** Filter toggles (tabs / view chips) in their current position: a calm accent
    tint, no orange wash, no left bar — otherwise the rail reads as
    「全部选中」 (the 2026-12-04 m03241 screenshot had 4 orange rows at once). */
const ROW_TONE = 'text-accent-ink hover:bg-surface-hover hover:text-accent-ink'

/** Three tiny swatch chips (bg / accent / accent-deep) for a style row. */
function Swatch({ colors }: { colors?: [string, string, string] }) {
  if (colors === undefined) return null
  return (
    <span className="flex flex-none items-center gap-0.5">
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

export function GalleryRail({ labelsHidden = false }: { labelsHidden?: boolean }) {
  const model = useGalleryRail()

  const views = model?.sections.find(section => section.key === 'views')
  const statRow = views?.rows.find(row => row.kind === 'stat')
  const toggles = views?.rows.filter(row => row.kind === undefined)
  const groups = model?.sections.filter(section => section.key !== 'views')

  if (model === null) return null

  return (
    <div className="flex flex-col gap-2">
      {/* Tabs + the 4 pool chips (the view toggles). */}
      {toggles !== undefined && toggles.length > 0 ? (
        <div className="flex flex-col gap-0.5">
          {toggles.map(row => (
            <button
              key={row.id}
              type="button"
              className={cn(ROW_BASE, row.active ? ROW_TONE : ROW_INACTIVE, labelsHidden && 'justify-center px-0')}
              aria-current={row.active ? 'page' : undefined}
              title={row.label}
              onClick={() => { if (row.cmd !== undefined) postGalleryCmd(row.cmd) }}
            >
              <span data-aek-trunc={row.id} className={cn('min-w-0 flex-1 overflow-hidden text-ellipsis', labelsHidden && 'hidden')}>{row.label}</span>
              {row.badge !== undefined && row.badge !== null && row.badge > 0 ? (
                <span className={cn('min-w-4.5 flex-none rounded-full bg-surface-hover px-1.5 text-aek-11 tabular-nums text-text-muted', labelsHidden && 'hidden')}>{String(row.badge)}</span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}

      {statRow !== undefined ? (
        <div className={cn('px-2 text-aek-11 tabular-nums text-text-muted', labelsHidden && 'hidden')}>{statRow.label}</div>
      ) : null}

      {/* The grouped style list: one collapsible section per group, each row a
          swatch + name (the active one highlighted). */}
      {groups !== undefined && groups.length > 0 ? (
        <div className="flex flex-col gap-2">
          {groups.map(section => (
            <GalleryGroup key={section.key} section={section} labelsHidden={labelsHidden} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

function GalleryGroup({ section, labelsHidden }: {
  section: GalleryRailSection
  labelsHidden: boolean
}) {
  const [open, setOpen] = useState(section.defaultOpen !== false)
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
            <li key={row.id}>
              <button
                type="button"
                className={cn(ROW_BASE, row.active ? ROW_ACTIVE : ROW_INACTIVE, labelsHidden && 'justify-center px-0')}
                aria-current={row.active ? 'page' : undefined}
                title={row.label}
                onClick={() => { if (row.cmd !== undefined) postGalleryCmd(row.cmd) }}
              >
                <Swatch colors={row.colors} />
                <span data-aek-trunc={row.id} className={cn('min-w-0 flex-1 overflow-hidden text-ellipsis text-left', labelsHidden && 'hidden')}>{row.label}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
