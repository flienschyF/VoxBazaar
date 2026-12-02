'use client'
import { useState, type ReactNode } from 'react'
import { ArrowRight, BadgeCheck, MapPin, PenLine, Search, ShieldCheck, Store, Truck } from 'lucide-react'
import { US_STATES } from '@voxbazaar/shared'
import { api } from '../api'
import { useResource } from '../lib/useResource'
import { ErrorState } from '../components/ui'
import { NoLocalMakers } from './Shop'
import { Media, ProductCard, ProductGrid, ShopCard } from '../components/Cards'
import { SectionHeading } from '../components/Layout'
import { href, navigate } from '../lib/router'

// The hero photo is 2:1 and is cropped (object-fit: cover) into a taller frame: 4:3 on phones, 16:9 on
// tablets, 5:4 beside the copy from lg. Its height decides how many pixels are needed, so `sizes` gives
// the width the photo is drawn at, not the frame's width: 2 x frame height.
const HERO_SIZES = '(min-width: 1280px) 905px, (min-width: 1024px) calc(78vw - 94px), (min-width: 768px) calc(112.5vw - 54px), calc(150vw - 48px)'

// Homepage order follows Capt's sketch (Recommendations PDF §8): hero with search and the two
// audience paths, categories, products, makers, local makers, then the seller invitation.

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

function CardSkeletons({ count, className = '' }: { count: number; className?: string }) {
  return <ProductGrid className={className}>{Array.from({ length: count }, (_, i) => <li key={i} aria-hidden="true"><div className="aspect-square animate-pulse rounded-xl bg-[#E6E8EC] motion-reduce:animate-none" /><div className="mt-3 h-3 w-4/5 rounded bg-[#E6E8EC]" /><div className="mt-2 h-3 w-1/3 rounded bg-[#E6E8EC]" /></li>)}</ProductGrid>
}

function Section({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={'vb-shell py-10 md:py-14 ' + className}>{children}</section>
}

/** Horizontal scroller on phones; a regular grid from `md` up. */
function ShopRow({ shops }: { shops: any[] }) {
  return <ul className="scroll-row m-0 -mx-4 flex list-none snap-x snap-mandatory scroll-px-4 gap-3 px-4 pb-1 md:mx-0 md:grid md:grid-cols-3 md:gap-5 md:overflow-visible md:px-0 [&_.vb-booth-card]:h-full">
    {shops.map((s) => <li key={s.id} className="w-[78%] shrink-0 snap-start sm:w-[46%] md:w-auto">{<ShopCard shop={s} />}</li>)}
  </ul>
}

export function Home() {
  const [q, setQ] = useState('')
  const [state, setState] = useState('VA')
  const categories = useResource<any[]>(() => api.catalog.categories(), [])
  const fresh = useResource<{ items: any[] }>(() => api.catalog.products({ sort: 'newest', limit: 8 }), [])
  const personal = useResource<{ items: any[] }>(() => api.catalog.products({ tags: 'personalized', sort: 'newest', limit: 4 }), [])
  const home = useResource<any>(() => api.catalog.home(), [])
  const banner = home.data?.banner
  const local = useResource<any[]>(() => api.catalog.shops({ state }), [state])
  const featured: any[] = home.data?.featuredProducts || []
  // If the catalog can't load, show one error card (with Try again) instead of skeletons that never finish.
  const loadError = categories.error || home.error || (fresh.error && !featured.length ? fresh.error : null)
  const retryFailed = () => { for (const r of [categories, fresh, personal, home]) if (r.error) r.reload() }

  return <>
    {banner?.enabled && banner.title && <div className="vb-home-banner"><div className="vb-container"><b>{banner.title}</b>{banner.body && <span>{banner.body}</span>}{banner.linkUrl && <a href={banner.linkUrl}>{banner.linkText || 'Learn more'} <ArrowRight size={15} /></a>}</div></div>}

    {/* Hero: Capt's wording, unchanged. */}
    <section className="vb-shell grid items-center gap-8 pb-6 pt-8 md:pt-12 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-14 lg:pb-10 lg:pt-14">
      <div className="min-w-0">
        <p className="m-0 mb-4 text-[11px] font-bold uppercase tracking-[.14em] text-vb-blue">Independent makers across the U.S.</p>
        <h1 className="m-0 font-display text-[38px] font-semibold leading-[1.08] tracking-[-.025em] text-ink [text-wrap:balance] sm:text-[46px] lg:text-[60px]">Discover something <span className="font-medium text-vb-blue">made different.</span></h1>
        <p className="m-0 mt-4 max-w-[34rem] text-[16px] leading-relaxed text-muted md:text-[17px]">Shop unique handmade products and support independent makers and small businesses. Every shop is run by the person who makes the goods.</p>
        <form role="search" onSubmit={(e) => { e.preventDefault(); navigate('/products?q=' + encodeURIComponent(q.trim())) }}
          className="mt-6 flex h-14 max-w-[36rem] items-center gap-2 rounded-2xl border border-outline bg-white pl-4 pr-1.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-vb-blue md:h-16">
          <Search size={20} aria-hidden="true" className="shrink-0 text-muted" />
          <label className="vb-sr-only" htmlFor="hero-search">Search handmade products, gifts and makers</label>
          <input id="hero-search" type="search" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search handmade products, gifts, makers…" className="h-full min-w-0 flex-1 border-0 bg-transparent text-[16px] text-ink outline-none placeholder:text-[#5B6B80]" />
          <button className="vbx-btn min-h-11 px-4 md:min-h-12 md:px-5" type="submit">Search</button>
        </form>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
          <a href={href('/products')} className="vbx-btn">Shop Products <ArrowRight size={18} aria-hidden="true" /></a>
          <a href={href('/sell')} className="inline-flex min-h-12 items-center gap-2 text-[15px] font-semibold text-vb-link no-underline hover:underline">Open Your Shop <ArrowRight size={18} aria-hidden="true" /></a>
        </div>
      </div>
      <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-photo md:aspect-[16/9] lg:aspect-[5/4]">
        <Media eager src="/images/visitor-hero-artisan.webp"
          srcSet="/images/visitor-hero-artisan-900.webp 900w, /images/visitor-hero-artisan-1400.webp 1400w, /images/visitor-hero-artisan.webp 1774w"
          sizes={HERO_SIZES} alt="Artisan in her studio with handmade ceramics, candles and wrapped gifts" className="size-full [&_img]:object-[85%_50%]" />
        <div className="absolute bottom-3 left-3 max-w-[16rem] rounded-xl bg-white/95 px-4 py-3 shadow-[0_3px_18px_rgba(0,0,0,.12)]">
          <span className="block text-[10px] font-bold tracking-[.12em] text-vb-link">MEET THE MAKERS</span>
          <b className="mt-1 block text-sm text-ink">Every maker has a story.</b>
        </div>
      </div>
    </section>

    {/* Trust strip: only promises the product already keeps. */}
    <div className="vb-shell">
      <ul className="scroll-row m-0 flex list-none gap-6 border-y border-line p-0 py-3.5 text-[13px] font-medium text-[#33465F] lg:justify-between">
        {[[BadgeCheck, 'Every shop is reviewed before it opens'], [Store, 'Run by the person who makes the goods'], [Truck, 'Ships directly from the maker'], [ShieldCheck, 'Covered by the VoxBazaar Buyer Promise']].map(([Icon, text]: any) =>
          <li key={text} className="flex shrink-0 items-center gap-2"><Icon size={17} aria-hidden="true" className="text-vb-blue" />{text}</li>)}
      </ul>
    </div>

    {loadError ? <Section><ErrorState error={loadError} onRetry={retryFailed} /></Section> : <>
    <Section>
      <SectionHeading eyebrow="Shop by category" title="Find your kind of handmade" link="/products" linkText="Shop All" />
      {/* Render after load: tiles inserted before a snapped tile make the browser scroll the row to it. */}
      {categories.data ? <ul className="scroll-row m-0 -mx-4 flex list-none snap-x scroll-px-4 gap-3 px-4 md:mx-0 md:grid md:grid-cols-5 md:gap-4 md:px-0">
        {(categories.data || []).map((c) => <li key={c.slug} className="w-[40%] shrink-0 snap-start sm:w-[28%] md:w-auto">
          <a className="group block no-underline" href={href('/products?category=' + c.slug)}>
            <div className="aspect-[4/3] overflow-hidden rounded-xl bg-photo"><Media src={c.image} alt="" className="size-full transition-transform duration-(--vb-duration-slow) ease-vb group-hover:scale-[1.03] motion-reduce:transition-none" /></div>
            <b className="mt-2.5 block text-[14px] font-semibold text-ink group-hover:text-vb-link group-hover:underline">{c.name}</b>
            <small className="block text-xs text-muted">{plural(c.productCount, 'item')}</small>
          </a>
        </li>)}
        <li className="w-[40%] shrink-0 snap-start sm:w-[28%] md:w-auto">
          <a className="group block no-underline" href={href('/products?tags=personalized')}>
            <div className="aspect-[4/3] overflow-hidden rounded-xl bg-photo"><Media src={null} alt="" className="size-full transition-transform duration-(--vb-duration-slow) ease-vb group-hover:scale-[1.03] motion-reduce:transition-none" /></div>
            <b className="mt-2.5 block text-[14px] font-semibold text-ink group-hover:text-vb-link group-hover:underline">Personalized Gifts</b>
            <small className="block text-xs text-muted">Names, initials and dates</small>
          </a>
        </li>
      </ul> : <div aria-hidden="true" className="flex gap-3 overflow-hidden md:grid md:grid-cols-5 md:gap-4">{Array.from({ length: 5 }, (_, i) => <div key={i} className="w-[40%] shrink-0 sm:w-[28%] md:w-auto"><div className="aspect-[4/3] animate-pulse rounded-xl bg-[#E6E8EC] motion-reduce:animate-none" /><div className="mt-3 h-3 w-2/3 rounded bg-[#E6E8EC]" /></div>)}</div>}
    </Section>

    <Section className="pt-0 md:pt-0">
      {featured.length
        ? <><SectionHeading eyebrow="Picked by our team" title="Featured finds" body="Handmade pieces we love this week." link="/products" linkText="Shop All" />
          <ProductGrid className="md:grid-cols-4">{featured.slice(0, 8).map((p, i) => <li key={p.id}><ProductCard product={p} eager={i < 2} /></li>)}</ProductGrid></>
        : <><SectionHeading eyebrow="Fresh from the studio" title="New arrivals" body="Recently listed by independent makers." link="/products" linkText="Shop All" />
          {fresh.loading ? <CardSkeletons count={8} className="md:grid-cols-4" /> : <ProductGrid className="md:grid-cols-4">{(fresh.data?.items || []).map((p, i) => <li key={p.id}><ProductCard product={p} eager={i < 2} /></li>)}</ProductGrid>}</>}
    </Section>

    {(personal.data?.items?.length ?? 0) > 0 && <div className="bg-white">
      <Section>
        <SectionHeading eyebrow={<span className="inline-flex items-center gap-1.5"><PenLine size={13} aria-hidden="true" /> Made for them</span>} title="Gifts you can personalize" body="Names, initials and dates, added by the maker before it ships." link="/products?tags=personalized" linkText="See all" />
        <ProductGrid className="md:grid-cols-4">{personal.data!.items.map((p) => <li key={p.id}><ProductCard product={p} /></li>)}</ProductGrid>
      </Section>
    </div>}

    <Section>
      <SectionHeading eyebrow="Meet the Makers" title="Every maker has a story." body="Meet the people behind the products and discover the creativity behind every shop." link="/makers" linkText="All makers" />
      {home.loading ? <CardSkeletons count={3} className="md:grid-cols-3 lg:grid-cols-3" /> : <ShopRow shops={(home.data?.featuredShops || []).slice(0, 3)} />}
    </Section>
    </>}

    <Section className="pt-0 md:pt-0">
      <div className="rounded-2xl border border-line bg-white p-5 md:p-8">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="m-0 mb-2 text-[11px] font-bold uppercase tracking-[.13em] text-vb-blue">Shop Local Makers</p>
            <h2 className="m-0 font-display text-[24px] leading-tight md:text-[30px]">Independent businesses near you</h2>
            <label className="mt-3 flex flex-wrap items-center gap-2 text-[15px] text-muted">
              <MapPin size={18} aria-hidden="true" className="text-vb-blue" /> Showing makers in
              <select value={state} onChange={(e) => setState(e.target.value)} className="min-h-11 rounded-lg border border-outline bg-white px-2 text-[15px] font-semibold text-ink">
                {Object.entries(US_STATES).map(([code, name]) => <option key={code} value={code}>{name as string}</option>)}
              </select>
            </label>
          </div>
          <a className="flex min-h-11 items-center gap-1.5 text-sm font-semibold text-vb-link no-underline hover:underline" href={href('/local?state=' + state)}>All local makers <ArrowRight size={16} aria-hidden="true" /></a>
        </div>
        {local.loading ? <CardSkeletons count={3} className="md:grid-cols-3 lg:grid-cols-3" /> : (local.data || []).length
          ? <ShopRow shops={(local.data || []).slice(0, 3)} />
          : <NoLocalMakers compact state={state} />}
      </div>
    </Section>

    <Section className="pt-0 md:pt-0" >
      <div id="founding" className="grid gap-6 rounded-2xl bg-[#0F2C5E] p-6 text-white md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] md:items-center md:p-10">
        <div>
          <p className="m-0 mb-3 text-[11px] font-bold uppercase tracking-[.14em] text-[#A9C6FF]">For makers and small businesses</p>
          <h2 className="m-0 font-display text-[28px] leading-tight text-white md:text-[36px]">Have something special to sell?</h2>
          <p className="m-0 mt-3 max-w-[38rem] leading-relaxed text-[#D6E2F7]">Turn your passion into an online business. Open your own VoxBazaar shop and start selling. Founding Makers in the Northern Virginia pilot get free setup, a Founding Maker badge and featured placement at launch.</p>
          <ul className="m-0 mt-4 grid list-none gap-2 p-0 text-[15px] text-white">
            {['Open your booth in minutes', 'Your own branded storefront', 'Products, orders and payouts in one dashboard'].map((t) => <li key={t} className="flex items-center gap-2"><BadgeCheck size={17} aria-hidden="true" className="text-[#8FB5FF]" />{t}</li>)}
          </ul>
          <a href={href('/sell')} className="vbx-btn mt-6 border-white bg-white text-[#0F2C5E] hover:border-[#E8F0FF] hover:bg-[#E8F0FF]">Start Selling Today <ArrowRight size={17} aria-hidden="true" /></a>
        </div>
        <div className="hidden rounded-2xl border border-white/15 bg-white/5 p-6 text-center md:block">
          <Store size={52} strokeWidth={1.2} aria-hidden="true" className="mx-auto text-[#A9C6FF]" />
          <p className="m-0 mt-3 font-display text-[22px] leading-snug text-white">Your Business. Your Booth.<br />Your Marketplace.</p>
        </div>
      </div>
    </Section>
  </>
}
