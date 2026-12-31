/** Browser title projection: the slim host has no durable sessions, so the product title is the whole story. */
import { useEffect } from 'react'

/** Props for the browser title projection. */
export type DocumentTitleProps = {
  /** Build-configured or localized product title. */
  productTitle: string
}

/**
 * Set the build-selected product title on mount and restore it on unmount.
 * @param props - The product title.
 * @returns No rendered content.
 */
export function DocumentTitle({ productTitle }: DocumentTitleProps): null {
  useEffect(() => {
    document.title = productTitle
    return () => { document.title = productTitle }
  }, [productTitle])
  return null
}
