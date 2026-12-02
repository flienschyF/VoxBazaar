// Seed data used by the local API adapter (src/api/local) during development.
// It is NOT bundled into API calls when VITE_API_URL is set; the backend is the
// source of truth in that case. Prices are integer cents.

// Demo images live in apps/web/public/images (shops/, categories/, products/) and are served by the web app
// (same-origin paths). An empty image shows the photo placeholder until a real photo is added.

export const US_STATES = {
  VA: 'Virginia', MD: 'Maryland', DC: 'Washington, DC', NC: 'North Carolina', PA: 'Pennsylvania',
  VT: 'Vermont', TX: 'Texas', NY: 'New York', CA: 'California', TN: 'Tennessee', OR: 'Oregon', ME: 'Maine',
}

// Categories follow the PDF's launch focus. Food is intentionally excluded at launch.
export const CATEGORIES = [
  { slug: 'home-living', name: 'Home & Living', image: '/images/categories/home-living.webp' },
  { slug: 'kitchen-dining', name: 'Kitchen & Dining', image: '/images/categories/kitchen-dining.webp' },
  { slug: 'jewelry-accessories', name: 'Jewelry & Accessories', image: '' },
  { slug: 'art-decor', name: 'Art & Decor', image: '/images/categories/art-decor.webp' },
]

const shop = (s) => ({
  status: 'approved', verification: 'verified', founding: false, instagram: '', website: '', ...s,
  policies: { returns: 'Returns accepted within 30 days of delivery for unused items.', ...(s.policies || {}) },
})

export const SHOPS = [
  shop({ id: 'shp_blueridge', slug: 'blue-ridge-clayworks', ownerId: 'usr_seller_blueridge', name: 'Blue Ridge Clayworks', tagline: 'Wheel-thrown stoneware for everyday rituals.',
    story: 'Every cup, bowl and vase is thrown on the wheel and glazed by hand in a small studio in the Blue Ridge Mountains. Glazes are mixed in small batches, so no two pieces are quite the same.',
    category: 'Ceramics', city: 'Asheville', state: 'NC', brandColor: '#2F5D8C', logo: '/images/shops/logo-blue-ridge-clayworks.svg', cover: '/images/shops/cover-blue-ridge-clayworks.webp', founding: true, instagram: 'https://instagram.com/',
    shipping: { flatRateCents: 600, freeOverCents: 7500, pickup: true, processingDays: [2, 4] } }),
  shop({ id: 'shp_greenmtn', slug: 'green-mountain-woodshop', ownerId: 'usr_seller_greenmtn', name: 'Green Mountain Woodshop', tagline: 'Hardwood goods, carved and finished by hand.',
    story: 'Serving pieces, trays and utensils carved from North American hardwoods and finished with food-safe oil. Engraving is done in-house.',
    category: 'Woodwork', city: 'Burlington', state: 'VT', brandColor: '#3F6B45', logo: '/images/shops/logo-green-mountain-woodshop.svg', cover: '/images/shops/cover-green-mountain-woodshop.webp', founding: true,
    shipping: { flatRateCents: 900, freeOverCents: 10000, pickup: false, processingDays: [3, 6] },
    policies: { returns: 'Returns within 30 days. Personalized and engraved pieces are final sale.' } }),
  shop({ id: 'shp_loom', slug: 'loom-and-thread', ownerId: 'usr_seller_loom', name: 'Loom & Thread', tagline: 'Hand-dyed and handwoven textiles.',
    story: 'Table linens, throws and cushions woven on a floor loom and dyed with natural indigo in a home studio outside Baltimore.',
    category: 'Textiles', city: 'Baltimore', state: 'MD', brandColor: '#3B4A7A', logo: '/images/shops/logo-loom-and-thread.svg', cover: '/images/shops/cover-loom-and-thread.webp',
    shipping: { flatRateCents: 700, freeOverCents: 9000, pickup: false, processingDays: [3, 5] } }),
  shop({ id: 'shp_shenandoah', slug: 'shenandoah-basket-co', ownerId: 'usr_seller_shenandoah', name: 'Shenandoah Basket Co.', tagline: 'Woven baskets and home goods from the Valley.',
    story: 'Baskets, trays and totes woven by hand from natural fibers in Harrisonburg, Virginia. Local pickup is available at the studio by appointment.',
    category: 'Basketry', city: 'Harrisonburg', state: 'VA', brandColor: '#8A5A2B', logo: '/images/shops/logo-shenandoah-basket-co.svg', cover: '/images/shops/cover-shenandoah-basket-co.webp', founding: true,
    shipping: { flatRateCents: 650, freeOverCents: 6000, pickup: true, processingDays: [1, 3] } }),
  shop({ id: 'shp_indigooak', slug: 'indigo-and-oak', ownerId: 'usr_seller_indigooak', name: 'Indigo & Oak Dye Studio', tagline: 'Resist-dyed cotton, made in small runs.',
    story: 'Napkins, scarves and table linens resist-dyed by hand with natural indigo in a Richmond row-house studio.',
    category: 'Hand-dyed textiles', city: 'Richmond', state: 'VA', brandColor: '#2E4E7E', logo: '/images/shops/logo-indigo-and-oak.svg', cover: '/images/shops/cover-indigo-and-oak.webp',
    shipping: { flatRateCents: 450, freeOverCents: 5000, pickup: true, processingDays: [2, 3] } }),
  shop({ id: 'shp_potomacglass', slug: 'potomac-glassworks', ownerId: 'usr_seller_potomacglass', name: 'Potomac Glassworks', tagline: 'Hand-blown glass for the table and home.',
    story: 'Candle holders and drinkware blown and finished by hand in Alexandria, Virginia. Every piece is inspected and double-boxed for shipping.',
    category: 'Glass', city: 'Alexandria', state: 'VA', brandColor: '#2E6E6A', logo: '/images/shops/logo-potomac-glassworks.svg', cover: '', founding: true,
    shipping: { flatRateCents: 800, freeOverCents: 8000, pickup: true, processingDays: [2, 5] } }),
  shop({ id: 'shp_steelcity', slug: 'steel-city-metalworks', ownerId: 'usr_seller_steelcity', name: 'Steel City Metalworks', tagline: 'Hammered brass, made to last.',
    story: 'Small-batch brass pieces hammered and finished by hand in Pittsburgh, from pour-over stands to everyday earrings.',
    category: 'Metalwork', city: 'Pittsburgh', state: 'PA', brandColor: '#9A6B1F', logo: '/images/shops/logo-steel-city-metalworks.svg', cover: '',
    shipping: { flatRateCents: 550, freeOverCents: 6000, pickup: false, processingDays: [2, 4] } }),
  shop({ id: 'shp_lonestar', slug: 'lone-star-leather', ownerId: 'usr_seller_lonestar', name: 'Lone Star Leather', tagline: 'Full-grain leather, stitched by hand.',
    story: 'Wallets, card holders and key fobs cut, stitched and burnished by hand in Austin. Most pieces can be monogrammed.',
    category: 'Leather goods', city: 'Austin', state: 'TX', brandColor: '#7E4426', logo: '/images/shops/logo-lone-star-leather.svg', cover: '',
    shipping: { flatRateCents: 500, freeOverCents: 5000, pickup: true, processingDays: [2, 4] },
    policies: { returns: 'Returns within 30 days. Monogrammed items are final sale.' } }),
]

let n = 0
const product = (p) => ({
  id: 'prd_' + (++n).toString().padStart(3, '0'), status: 'published', tags: ['handmade'], stock: 10, salePriceCents: null,
  variants: null, personalization: null, materials: '', weightOz: 16, createdAt: new Date(Date.UTC(2026, 9, 1 + n)).toISOString(),
  ...p, slug: p.slug, images: p.images,
})

export const PRODUCTS = [
  product({ slug: 'tenmoku-glazed-tea-bowl', shopId: 'shp_blueridge', title: 'Tenmoku Glazed Tea Bowl', category: 'kitchen-dining', priceCents: 2800, images: ['/images/products/tenmoku-glazed-tea-bowl.webp'],
    description: 'A wheel-thrown stoneware bowl with a deep, expressive tenmoku glaze. Sized for tea, rice or a small salad.', materials: 'Stoneware clay, mineral glaze', stock: 14 }),
  product({ slug: 'speckled-stoneware-mug', shopId: 'shp_blueridge', title: 'Speckled Stoneware Mug, 14 oz', category: 'kitchen-dining', priceCents: 3400, images: [],
    description: 'An everyday mug with a comfortable handle and a speckled glaze. Dishwasher and microwave safe.', materials: 'Stoneware clay, food-safe glaze', stock: 22,
    variants: { name: 'Glaze', options: [{ label: 'Oatmeal' }, { label: 'Blue Ridge blue' }, { label: 'Charcoal' }] } }),
  product({ slug: 'matte-ceramic-bud-vase', shopId: 'shp_blueridge', title: 'Matte Ceramic Bud Vase', category: 'home-living', priceCents: 4100, images: [],
    description: 'A small unglazed-exterior vase for a single stem or dried flowers. Watertight glazed interior.', materials: 'Stoneware clay', stock: 3 }),
  product({ slug: 'terracotta-fermentation-crock', shopId: 'shp_blueridge', title: 'Terracotta Fermentation Crock', category: 'kitchen-dining', priceCents: 3600, images: ['/images/products/terracotta-fermentation-crock.webp'],
    description: 'A lidded crock for pickles, kraut and kimchi, thrown by hand and glazed inside.', materials: 'Terracotta, lead-free glaze', stock: 6 }),
  product({ slug: 'ceramic-trinket-dish', shopId: 'shp_blueridge', title: 'Ceramic Trinket Dish', category: 'home-living', priceCents: 2100, salePriceCents: 1700, images: ['/images/products/ceramic-trinket-dish.webp'],
    description: 'A shallow dish for rings, keys or incense.', materials: 'Stoneware clay', stock: 18 }),
  product({ slug: 'celadon-porcelain-creamer', shopId: 'shp_blueridge', title: 'Celadon Porcelain Creamer', category: 'kitchen-dining', priceCents: 3400, images: [],
    description: 'A small pouring jug with a clean drip-free spout and a soft celadon glaze.', materials: 'Porcelain, celadon glaze', stock: 9 }),

  product({ slug: 'walnut-serving-bowl', shopId: 'shp_greenmtn', title: 'Hand-carved Walnut Serving Bowl', category: 'kitchen-dining', priceCents: 4200, images: ['/images/products/walnut-serving-bowl.webp'],
    description: 'Carved from a single piece of black walnut and finished by hand to bring out the grain.', materials: 'Black walnut, food-safe oil', stock: 7 }),
  product({ slug: 'engraved-maple-serving-tray', shopId: 'shp_greenmtn', title: 'Engraved Maple Serving Tray', category: 'kitchen-dining', priceCents: 4500, images: [],
    description: 'A hard maple tray with carved handles. Add a name, date or short line and we will engrave it before it ships.', materials: 'Hard maple, food-safe oil',
    tags: ['handmade', 'personalized', 'made-to-order'], stock: null, processingDays: [5, 8],
    personalization: { label: 'Name, date or short line to engrave', maxLength: 24, required: true } }),
  product({ slug: 'hand-planed-walnut-stand', shopId: 'shp_greenmtn', title: 'Hand-Planed Walnut Stand', category: 'home-living', priceCents: 6800, images: ['/images/products/hand-planed-walnut-stand.webp'],
    description: 'A low stand for plants, books or a cake. Made to order in two sizes.', materials: 'Black walnut', tags: ['handmade', 'made-to-order'], stock: null, processingDays: [7, 10],
    variants: { name: 'Size', options: [{ label: '10 in', priceCents: 6800 }, { label: '14 in', priceCents: 8800 }] } }),
  product({ slug: 'cherry-cooking-spoon-set', shopId: 'shp_greenmtn', title: 'Cherry Wood Cooking Spoon Set', category: 'kitchen-dining', priceCents: 3100, images: [],
    description: 'A set of three carved spoons for stirring, tasting and serving.', materials: 'Cherry wood', stock: 15 }),
  product({ slug: 'reclaimed-barn-wood-bookends', shopId: 'shp_greenmtn', title: 'Reclaimed Barn Wood Bookends', category: 'home-living', priceCents: 4400, images: [],
    description: 'A heavy pair of bookends made from reclaimed Vermont barn boards.', materials: 'Reclaimed pine', stock: 1, tags: ['handmade', 'vintage'] }),

  product({ slug: 'indigo-table-runner', shopId: 'shp_loom', title: 'Indigo Hand-dyed Table Runner', category: 'home-living', priceCents: 5400, images: ['/images/products/indigo-table-runner.webp'],
    description: 'Handwoven cotton runner dyed in natural indigo with a softly irregular pattern.', materials: 'Cotton, natural indigo', stock: 8,
    variants: { name: 'Length', options: [{ label: '72 in', priceCents: 5400 }, { label: '90 in', priceCents: 6400 }] } }),
  product({ slug: 'dip-dyed-linen-scarf', shopId: 'shp_loom', title: 'Dip-Dyed Linen Scarf', category: 'jewelry-accessories', priceCents: 3900, images: ['/images/products/dip-dyed-linen-scarf.webp'],
    description: 'A lightweight linen scarf, dip-dyed by hand.', materials: 'Linen', stock: 12 }),
  product({ slug: 'handwoven-throw', shopId: 'shp_loom', title: 'Handwoven Throw Blanket', category: 'home-living', priceCents: 8800, images: ['/images/products/handwoven-throw.webp'],
    description: 'A soft throw woven to order on a floor loom.', materials: 'Cotton and wool', tags: ['handmade', 'made-to-order'], stock: null, processingDays: [10, 14] }),
  product({ slug: 'linen-zipper-pouch', shopId: 'shp_loom', title: 'Natural Linen Zipper Pouch', category: 'jewelry-accessories', priceCents: 2200, images: [],
    description: 'A lined pouch for toiletries, pens or small tools.', materials: 'Linen, cotton lining', stock: 20 }),
  product({ slug: 'handwoven-cushion-cover', shopId: 'shp_loom', title: 'Handwoven Cushion Cover', category: 'home-living', priceCents: 5900, images: [],
    description: 'An 18 × 18 in cover with a hidden zipper. Insert not included.', materials: 'Cotton', stock: 5 }),

  product({ slug: 'woven-serving-tray', shopId: 'shp_shenandoah', title: 'Handwoven Serving Tray', category: 'kitchen-dining', priceCents: 3400, images: [],
    description: 'A sturdy woven tray with a reinforced rim.', materials: 'Natural rattan', stock: 10 }),
  product({ slug: 'woven-market-tote', shopId: 'shp_shenandoah', title: 'Woven Market Tote', category: 'jewelry-accessories', priceCents: 4600, images: [],
    description: 'A roomy market tote with leather handles.', materials: 'Natural fiber, leather', stock: 7,
    variants: { name: 'Size', options: [{ label: 'Medium', priceCents: 4600 }, { label: 'Large', priceCents: 5600 }] } }),
  product({ slug: 'woven-planter-cover', shopId: 'shp_shenandoah', title: 'Woven Planter Cover', category: 'home-living', priceCents: 2900, images: [],
    description: 'Fits a 6 in pot. A plastic liner is included.', materials: 'Natural rattan', stock: 16 }),
  product({ slug: 'woven-coasters', shopId: 'shp_shenandoah', title: 'Set of Four Woven Coasters', category: 'kitchen-dining', priceCents: 1800, images: [],
    description: 'Four round coasters, woven tight so they sit flat.', materials: 'Natural fiber', stock: 30 }),
  product({ slug: 'natural-fiber-storage-basket', shopId: 'shp_shenandoah', title: 'Natural Fiber Storage Basket', category: 'home-living', priceCents: 5700, images: ['/images/products/natural-fiber-storage-basket.webp'],
    description: 'A lidded basket for blankets, toys or laundry.', materials: 'Natural fiber', stock: 4 }),

  product({ slug: 'indigo-cotton-napkins', shopId: 'shp_indigooak', title: 'Indigo Cotton Napkin Pair', category: 'kitchen-dining', priceCents: 2600, images: [],
    description: 'Two resist-dyed cotton napkins. They soften with every wash.', materials: 'Cotton, natural indigo', stock: 18 }),
  product({ slug: 'resist-dyed-cotton-scarf', shopId: 'shp_indigooak', title: 'Resist-dyed Cotton Scarf', category: 'jewelry-accessories', priceCents: 4800, images: [],
    description: 'A long cotton scarf, resist-dyed by hand.', materials: 'Cotton, natural indigo', stock: 9 }),

  product({ slug: 'hand-blown-candle-holder', shopId: 'shp_potomacglass', title: 'Hand-blown Glass Candle Holder', category: 'home-living', priceCents: 3800, images: [],
    description: 'Holds a standard taper. Each piece varies slightly in shape.', materials: 'Soda-lime glass', stock: 11 }),
  product({ slug: 'ribbed-glass-tumbler', shopId: 'shp_potomacglass', title: 'Ribbed Glass Tumbler', category: 'kitchen-dining', priceCents: 2700, images: ['/images/products/ribbed-glass-tumbler.webp'],
    description: 'A ribbed tumbler that is easy to hold. Hand wash only.', materials: 'Borosilicate glass', stock: 24,
    variants: { name: 'Set', options: [{ label: 'Single', priceCents: 2700 }, { label: 'Set of 4', priceCents: 9600 }] } }),

  product({ slug: 'hammered-brass-pour-over-stand', shopId: 'shp_steelcity', title: 'Hammered Brass Pour-Over Stand', category: 'kitchen-dining', priceCents: 3700, images: ['/images/products/hammered-brass-pour-over-stand.webp'],
    description: 'A stand for most pour-over drippers, hammered by hand.', materials: 'Brass', stock: 6 }),
  product({ slug: 'hammered-brass-vessel', shopId: 'shp_steelcity', title: 'Hammered Brass Vessel', category: 'art-decor', priceCents: 3200, images: [],
    description: 'A small sculptural vessel for dried stems or the shelf.', materials: 'Brass', stock: 5 }),
  product({ slug: 'hammered-brass-earrings', shopId: 'shp_steelcity', title: 'Small Hammered Brass Earrings', category: 'jewelry-accessories', priceCents: 2500, images: [],
    description: 'Lightweight drops on hypoallergenic hooks.', materials: 'Brass, niobium hooks', stock: 13 }),

  product({ slug: 'monogram-leather-cardholder', shopId: 'shp_lonestar', title: 'Hand-stitched Leather Cardholder', category: 'jewelry-accessories', priceCents: 4900, images: [],
    description: 'Holds six cards and folded bills. Add a monogram for a personal gift.', materials: 'Full-grain leather, waxed thread', tags: ['handmade', 'personalized'], stock: 12,
    variants: { name: 'Color', options: [{ label: 'Tan' }, { label: 'Chestnut' }, { label: 'Black' }] },
    personalization: { label: 'Monogram, up to 3 letters', maxLength: 3, required: false } }),
  product({ slug: 'leather-key-fob', shopId: 'shp_lonestar', title: 'Leather Key Fob', category: 'jewelry-accessories', priceCents: 1600, images: [],
    description: 'A simple key fob with a solid brass ring.', materials: 'Full-grain leather, brass', tags: ['handmade', 'personalized'], stock: 25,
    personalization: { label: 'Initials, up to 3 letters', maxLength: 3, required: false } }),
]

// Account credentials are generated at approved local seed time by seed-accounts.ts.
export const SEED_USERS = []

// Demonstration tax rates for the local adapter only. Production tax comes from the
// backend tax service (e.g. Stripe Tax); never trust a client-side rate.
export const LOCAL_TAX_RATES = { VA: 0.06, MD: 0.06, DC: 0.06, NC: 0.07, PA: 0.06, VT: 0.06, TX: 0.0825, NY: 0.08875, CA: 0.0725, TN: 0.0925, OR: 0, ME: 0.055 }
export const LOCAL_PLATFORM_FEE_RATE = 0.05
