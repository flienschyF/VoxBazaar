// Which loading shape each page uses (Step 4 of the states work). Source checks: the unit suite has no DOM renderer.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = (p) => readFileSync(new URL('../../src/' + p, import.meta.url), 'utf8')

test('Async can show a Skeleton shape instead of the spinner', () => {
  assert.match(src('components/ui.tsx'), /skeleton \? <Skeleton \{\.\.\.\(typeof skeleton === 'string' \? \{ variant: skeleton \} : skeleton\)\} \/> : <LoadingBlock \/>/)
})
test('Shop All loads with the product grid skeleton; product page with the detail skeleton', () => {
  assert.match(src('views/Products.tsx'), /<Skeleton variant="grid"/)
  assert.doesNotMatch(src('views/Products.tsx'), /animate-pulse/)
  assert.match(src('views/Product.tsx'), /<Async resource=\{res\} skeleton="detail"/)
})
test('My Orders loads with the list skeleton', () => {
  assert.match(src('views/Account.tsx'), /<Async resource=\{res\} skeleton=\{\{ variant: 'list', count: 3 \}\}>\{\(orders\)/)
})
test('My Shop Dashboard and Marketplace Admin load with Skeletons, not the page spinner or plain "Loading…"', () => {
  const files = ['seller/Orders.tsx', 'seller/Products.tsx', 'seller/Overview.tsx', 'seller/Payouts.tsx', 'seller/Booth.tsx', 'seller/Shipping.tsx', 'seller/Settings.tsx', 'seller/SellerPages.tsx',
    'admin/Overview.tsx', 'admin/Orders.tsx', 'admin/Sellers.tsx', 'admin/Listings.tsx', 'admin/Reports.tsx', 'admin/Audit.tsx', 'admin/Settings.tsx', 'admin/AdminPages.tsx']
  for (const f of files) {
    const code = src(f)
    assert.doesNotMatch(code, /<Async resource=\{\w+\}>/, f + ' has an Async without a skeleton')
    assert.doesNotMatch(code, /<p[^>]*>Loading…<\/p>/, f + ' still shows plain "Loading…"')
  }
  assert.match(src('admin/Overview.tsx'), /<Skeleton variant="list" count=\{3\} plain \/>/)
})
