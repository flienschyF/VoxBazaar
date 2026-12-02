// Generates the favicon, the web app manifest icons and the Apple touch icon from the brand mark (app/icon.svg, the
// vector redraw of the VoxBazaar "V" mark). No new artwork and no external service: the SVG is rendered by a local
// Chrome through playwright-core. Re-run after changing app/icon.svg:
//   node scripts/generate-pwa-icons.mjs          (Chrome from VB_CHROME_PATH, the Windows default path, or the "chrome" channel)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const WEB = fileURLToPath(new URL('..', import.meta.url))
const mark = readFileSync(join(WEB, 'app', 'icon.svg'), 'utf8')
const viewBox = mark.match(/viewBox="([^"]+)"/)?.[1]
const art = mark.match(/<svg[^>]*>([\s\S]*)<\/svg>/)?.[1]
if (!viewBox || !art) throw new Error('app/icon.svg no longer has the expected viewBox and artwork')
const [vx, vy, vw] = viewBox.split(/\s+/).map(Number)

// The mark on the brand's white background. "scale" is the share of the tile the mark fills; "radius" rounds the tile.
// any: rounded white tile. Maskable: full-bleed, mark inside the 80% safe zone. Apple: full-bleed (iOS applies its own mask).
const tile = (scale, radius) => {
  const size = vw / scale, off = (size - vw) / 2
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx - off} ${vy - off} ${size} ${size}">` +
    `<rect x="${vx - off}" y="${vy - off}" width="${size}" height="${size}" rx="${size * radius}" fill="#FFFFFF"/>${art}</svg>`
}

const OUTPUTS = [
  ['public/icons/icon-192.png', tile(0.8, 0.22), 192],
  ['public/icons/icon-512.png', tile(0.8, 0.22), 512],
  ['public/icons/maskable-512.png', tile(0.62, 0), 512],
  ['app/apple-icon.png', tile(0.74, 0), 180],
  [null, mark, 32], // favicon.ico only
  [null, mark, 48],
]

const pw = await import('playwright-core')
const executablePath = process.env.VB_CHROME_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find((p) => existsSync(p))
const browser = await pw.chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' })
const rendered = {}
try {
  for (const [file, svg, size] of OUTPUTS) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 })
    await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">` +
      `<img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" width="${size}" height="${size}" style="display:block"></body></html>`)
    await page.locator('img').evaluate((img) => img.decode())
    rendered[size] = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } })
    await page.close()
    if (!file) continue
    const target = join(WEB, file)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, rendered[size])
    console.log(`${file} ${size}x${size}`)
  }
} finally { await browser.close() }

// app/favicon.ico for browsers and crawlers that ask for /favicon.ico: PNG-in-ICO with the 32 and 48 px renders.
const images = [[32, rendered[32]], [48, rendered[48]]]
const header = Buffer.alloc(6 + 16 * images.length)
header.writeUInt16LE(1, 2); header.writeUInt16LE(images.length, 4)
let offset = header.length
images.forEach(([size, png], i) => {
  const e = 6 + 16 * i
  header.writeUInt8(size, e); header.writeUInt8(size, e + 1); header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6)
  header.writeUInt32LE(png.length, e + 8); header.writeUInt32LE(offset, e + 12); offset += png.length
})
writeFileSync(join(WEB, 'app', 'favicon.ico'), Buffer.concat([header, ...images.map(([, png]) => png)]))
console.log('app/favicon.ico 32+48')
