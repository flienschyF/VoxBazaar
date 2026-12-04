// Photos are resized and re-encoded in the browser before upload:
// - a phone photo (4000px, 3-8 MB) would otherwise be served as-is to every product card, and
// - phone photos carry EXIF metadata, often GPS coordinates. Makers photograph at home, and a seller's home
//   address must never be public (CLAUDE.md rule 7). Re-encoding through a canvas keeps only the pixels.
// Videos and anything the browser can't decode are passed through unchanged; the API still checks every upload.

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/** Largest size within `maxEdge` on the long side, never upscaled. */
export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  if (!(width > 0 && height > 0)) return { width: 0, height: 0 }
  const scale = Math.min(1, maxEdge / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

async function decode(file: Blob): Promise<CanvasImageSource & { width: number; height: number; close?: () => void }> {
  // EXIF orientation is applied ('from-image'), so a sideways phone photo comes out upright.
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }) } catch { /* fall back to <img> */ }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image(); img.src = url; await img.decode()
    return Object.assign(img, { width: img.naturalWidth, height: img.naturalHeight })
  } finally { URL.revokeObjectURL(url) }
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, quality))

/**
 * Returns a metadata-free WebP (JPEG, or PNG for transparent images, where WebP encoding isn't supported)
 * no larger than `maxEdge` on its long side. Returns the original file when it isn't a photo type or the
 * browser can't process it.
 */
export async function prepareImageUpload(file: File, { maxEdge = 2000, quality = 0.82 }: { maxEdge?: number; quality?: number } = {}): Promise<File> {
  if (!IMAGE_TYPES.includes(file.type) || typeof document === 'undefined') return file
  let source: Awaited<ReturnType<typeof decode>>
  try { source = await decode(file) } catch { return file }
  try {
    const { width, height } = fitWithin(source.width, source.height, maxEdge)
    if (!width) return file
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height
    const ctx = canvas.getContext('2d'); if (!ctx) return file
    ctx.imageSmoothingQuality = 'high'; ctx.drawImage(source, 0, 0, width, height)
    let blob = await toBlob(canvas, 'image/webp', quality)
    if (!blob || blob.type !== 'image/webp') {
      // No WebP encoder (older Safari): JPEG for photos, PNG to keep a logo's transparency.
      blob = file.type === 'image/jpeg' ? await toBlob(canvas, 'image/jpeg', 0.85) : await toBlob(canvas, 'image/png', 1)
    }
    if (!blob) return file
    const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg'
    return new File([blob], (file.name.replace(/\.[^.]*$/, '') || 'photo') + '.' + ext, { type: blob.type })
  } finally { source.close?.() }
}
