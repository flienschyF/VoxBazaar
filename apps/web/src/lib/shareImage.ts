// Link previews (Open Graph, X) and structured data need one absolute raster image per page.
const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://voxbazaar.com').replace(/\/+$/, '')

/** Absolute URL for a same-origin path such as /uploads/… or /images/…; absolute URLs pass through. */
export const absoluteUrl = (u: string | null | undefined): string => (!u ? '' : /^https?:\/\//i.test(u) ? u : SITE_URL + (u.startsWith('/') ? u : '/' + u))

// Social networks don't render SVG previews (a shop logo can be SVG), so those are skipped.
const usable = (u: unknown): u is string => typeof u === 'string' && u.trim() !== '' && !/\.svg(?:[?#]|$)/i.test(u)

/**
 * Metadata for the first usable image in `candidates` (e.g. product photo, then shop cover), falling back to
 * the site's default preview, so a shared link always shows a picture. Same image for Open Graph and X.
 */
type ShareImage = { url: string; alt: string; width?: number; height?: number }
export function shareImageMetadata(candidates: Array<string | null | undefined>, alt: string): { openGraph: { images: ShareImage[] }; twitter: { card: 'summary_large_image'; images: ShareImage[] } } {
  const url = candidates.find(usable)
  const image: ShareImage = url ? { url: absoluteUrl(url), alt } : { url: '/opengraph-image.png', width: 1200, height: 630, alt: 'VoxBazaar by Voxlumedia — Your Business. Your Booth. Your Marketplace.' }
  return { openGraph: { images: [image] }, twitter: { card: 'summary_large_image', images: [image] } }
}
