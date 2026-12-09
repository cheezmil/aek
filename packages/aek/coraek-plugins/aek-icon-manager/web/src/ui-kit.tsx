/**
 * The shared building blocks for the icon-manager SPA.
 *
 * A subset of the host console's ui-kit (apps/aek-web/src/ui-kit.tsx) —
 * `PanelCard` is all the icon panel face needs. The class strings are the
 * host's literal Tailwind utilities, so the SPA renders pixel-identical
 * inside the iframe.
 *
 * @module @cheezmil/aek-icon-manager/web/src/ui-kit
 */
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/* Host-parity class strings (verbatim from apps/aek-web/src/ui-kit.tsx). */
const PANEL_CARD = 'bg-card border border-border rounded-md shadow-sm'

/** Props for {@link PanelCard}. */
export interface PanelCardProps {
  /** Card content. */
  children: ReactNode
  /** Extra class names. */
  className?: string
}

/**
 * A consistent surface for every management panel.
 * @param props - content and optional class.
 * @returns the card.
 */
export function PanelCard({ children, className }: PanelCardProps): ReactNode {
  return <section className={cn(PANEL_CARD, className)}>{children}</section>
}
