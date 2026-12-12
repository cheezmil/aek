/**
 * Inline SVG icons for the web-search SPA.
 *
 * Shapes follow the Lucide icon set (ISC License, https://lucide.dev/license).
 * They are inlined (same rule as the host console, FF round: no icon runtime
 * package) and mirror the corresponding glyphs in
 * apps/aek-web/src/Icons.tsx — keep the two in lockstep.
 *
 * @module @cheezmil/aek-websearch/web/src/Icons
 */
import type { ReactNode } from 'react'

/** Every icon this SPA can render. */
export type IconName =
  | 'alert'
  | 'arrowLeft'
  | 'check'
  | 'chevronDown'
  | 'close'
  | 'copy'
  | 'edit'
  | 'eye'
  | 'eyeAll'
  | 'eyeOff'
  | 'globe'
  | 'lock'
  | 'plus'
  | 'refresh'
  | 'restore'
  | 'search'
  | 'shield'
  | 'trash'

/** Stroke-mode SVG fragments, drawn on a 24×24 viewBox. */
const ICONS: Record<IconName, ReactNode> = {
  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v4" />
      <path d="M12 16h.01" />
    </>
  ),
  /** Lucide `arrow-left`: the house header back affordance. */
  arrowLeft: (
    <>
      <path d="m12 19-7-7 7-7" />
      <path d="M19 12H5" />
    </>
  ),
  check: <path d="m5 13 4 4L19 7" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  /** Lucide `copy`: two overlapping sheets; used next to masked keys. */
  copy: (
    <>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>
  ),
  edit: (
    <>
      <path d="M4 20h4l11-11-4-4L4 16v4Z" />
      <path d="m13.5 6.5 4 4" />
    </>
  ),
  /** Lucide `eye`: the "show plaintext" affordance on a key row (C4). */
  eye: (
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  /** Lucide `eye-off`: the "hide again" state of the same toggle. */
  eyeOff: (
    <>
      <path d="m2 2 20 20" />
      <path d="M6.7 6.7C3.9 8.3 2 12 2 12s3.5 7 10 7c1.9 0 3.5-.5 4.9-1.3" />
      <path d="M10.6 5.1c.5-.1 1-.1 1.4-.1 6.5 0 10 7 10 7s-.7 1.4-2 2.9" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </>
  ),
  /** A double eye: reveal ALL keys at once. */
  eyeAll: (
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
      <path d="M12 1v2M12 21v2M1 12h2M21 12h2" />
    </>
  ),
  /** Lucide `globe`: the web-search family header glyph. */
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a15.3 15.3 0 0 1 0 18 15.3 15.3 0 0 1 0-18" />
    </>
  ),
  /** Lucide `lock`. */
  lock: (
    <>
      <rect x="4" y="10" width="16" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  /** Lucide `refresh-cw`: the board refresh affordance in the house header. */
  refresh: (
    <>
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M8 16H3v5" />
    </>
  ),
  /** Lucide `rotate-ccw`: restore from the key recycle bin. */
  restore: (
    <>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4.2-4.2" />
    </>
  ),
  shield: (
    <>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16" />
      <path d="M9 7V4h6v3" />
      <path d="M6 7l1 13h10l1-13" />
      <path d="M10 11v6M14 11v6" />
    </>
  ),
}

export interface IconProps {
  /** Which glyph to draw. */
  name: IconName
  /** Square size in px. */
  size?: number | undefined
  /** Optional extra class name (for color / animation). */
  className?: string | undefined
}

/**
 * One inline SVG icon. Uses `currentColor` so it inherits the surrounding
 * text color and needs no CSS of its own.
 * @param props - icon identity and sizing.
 * @returns the svg element.
 */
export function Icon({ name, size = 18, className }: IconProps): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[name]}
    </svg>
  )
}
