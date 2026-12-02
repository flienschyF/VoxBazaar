'use client'
import { forwardRef, useEffect, useRef, useState, type FormEvent } from 'react'
import { BadgeCheck, Bookmark, CheckCircle2, Clock3, Flag, MapPin, MessageCircle, Minus, PenLine, Plus, ShieldCheck, ShoppingBag, Truck, X, ZoomIn } from 'lucide-react'
import { api } from '../api'
import { useResource, fieldErrors } from '../lib/useResource'
import { Breadcrumbs, SectionHeading } from '../components/Layout'
import { Media, ProductCard, ProductGrid } from '../components/Cards'
import { Async, FieldError, FormAlert } from '../components/ui'
import { useCart } from '../state/cart'
import { useSaved } from '../state/saved'
import { useSession } from '../state/session'
import { arrivalWindow, formatCents, processingLabel } from '../lib/format'
import { href } from '../lib/router'
import { Stars, ReviewList, VerifiedBadge } from '../components/Reviews'

type MediaItem = { type: 'image' | 'video'; src: string }

export function ProductPage({ slug, initial }: { slug: string; initial?: any }) {
  const res = useResource<any>(() => api.catalog.product(slug), [slug], { initial })
  return <div className="vb-shell pb-16 pt-4 md:pt-6"><Async resource={res} skeleton="detail" errorTitle="This item isn’t available">{(d: any) => <ProductView key={d.product.id} {...d} />}</Async></div>
}

/** Swipe gallery below `lg`; thumbnail rail + main image with zoom from `lg` up. */
function Gallery({ media, title }: { media: MediaItem[]; title: string }) {
  const [index, setIndex] = useState(0)
  const [zoom, setZoom] = useState(false)
  const track = useRef<HTMLDivElement>(null)
  const goTo = (i: number) => { setIndex(i); track.current?.scrollTo({ left: i * track.current.clientWidth, behavior: 'smooth' }) }
  useEffect(() => {
    if (!zoom) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setZoom(false) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [zoom])
  const slide = (m: MediaItem, i: number, eager: boolean) => m.type === 'video'
    ? <video className="size-full bg-black object-contain" src={m.src} controls playsInline preload="metadata" aria-label={`${title} video`} />
    : <Media className="size-full" src={m.src} alt={i === 0 ? title : `${title}, photo ${i + 1}`} eager={eager} />
  const current = media[index] || media[0]
  return <div className="min-w-0 lg:sticky lg:top-[132px] lg:self-start">
    {/* Phones and tablets */}
    <div className="relative lg:hidden">
      <div ref={track} onScroll={(e) => setIndex(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
        className="scroll-row -mx-4 flex snap-x snap-mandatory sm:mx-0 sm:overflow-hidden sm:rounded-2xl md:mx-auto md:max-w-[640px]" aria-label="Product photos">
        {(media.length ? media : [{ type: 'image', src: '' } as MediaItem]).map((m, i) => <div key={i} className="aspect-square w-full shrink-0 snap-center bg-photo">{slide(m, i, i === 0)}</div>)}
      </div>
      {media.length > 1 && <>
        <span className="absolute right-3 top-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold text-white md:right-[calc(50%-308px)]">{index + 1} / {media.length}</span>
        <div className="mt-2 flex justify-center gap-0.5">{media.map((_, i) => <button key={i} type="button" onClick={() => goTo(i)} aria-label={`Show ${media[i].type} ${i + 1}`} aria-current={i === index}
          className="btn-reset grid size-6 place-items-center"><span className={'block size-2 rounded-full ' + (i === index ? 'bg-ink' : 'bg-[#B9C3CF]')} /></button>)}</div>
      </>}
    </div>
    {/* Desktop */}
    <div className={'hidden gap-3 lg:grid ' + (media.length > 1 ? 'grid-cols-[64px_minmax(0,1fr)]' : '')}>
      {media.length > 1 && <div className="flex flex-col gap-2">{media.map((m, i) => <button key={i} type="button" onClick={() => setIndex(i)} aria-label={`Show ${m.type} ${i + 1}`} aria-pressed={i === index}
        className={'btn-reset size-16 overflow-hidden rounded-lg border-2 bg-photo ' + (i === index ? 'border-ink' : 'border-transparent hover:border-outline')}>
        {m.type === 'video' ? <span className="grid size-full place-items-center bg-ink text-[11px] font-bold text-white">Video</span> : <Media src={m.src} alt="" eager className="size-full" />}
      </button>)}</div>}
      <div className="relative aspect-square overflow-hidden rounded-2xl bg-photo">
        {slide(current || { type: 'image', src: '' }, index, true)}
        {current?.type === 'image' && current.src && <button type="button" onClick={() => setZoom(true)} aria-label="Zoom photo" className="btn-reset absolute bottom-3 right-3 grid size-11 place-items-center rounded-full bg-white/95 text-ink shadow-sm hover:text-vb-link"><ZoomIn size={19} /></button>}
      </div>
    </div>
    {zoom && current?.type === 'image' && <div role="dialog" aria-modal="true" aria-label={`${title}, enlarged photo`} className="fixed inset-0 z-50 grid place-items-center bg-[#0B1730]/90 p-4" onClick={() => setZoom(false)}>
      <img src={current.src} alt={title} className="max-h-[90vh] max-w-full rounded-lg object-contain" />
      <button type="button" autoFocus onClick={() => setZoom(false)} aria-label="Close enlarged photo" className="btn-reset absolute right-4 top-4 grid size-11 place-items-center rounded-full bg-white text-ink"><X size={22} /></button>
    </div>}
  </div>
}

function ProductView({ product: p, shop, more = [], similar = [], reviews = [] }: { product: any; shop: any; more?: any[]; similar?: any[]; reviews?: any[] }) {
  const cart = useCart(), saved = useSaved()
  const [variant, setVariant] = useState<string | null>((p.variants?.options.find((o: any) => o.stock !== 0) || p.variants?.options[0])?.label || null)
  const [pers, setPers] = useState('')
  const [qty, setQty] = useState(1)
  const [error, setError] = useState('')
  const [added, setAdded] = useState(false)
  const [arrival, setArrival] = useState('')
  const askRef = useRef<HTMLElement>(null)
  const [askPrefill, setAskPrefill] = useState('')

  const option = p.variants?.options.find((o: any) => o.label === variant)
  const unit: number = option?.priceCents ?? p.salePriceCents ?? p.priceCents
  const available: number | null = option && option.stock != null ? option.stock : p.stock
  const soldOut = available === 0
  const maxQty = available == null ? 10 : Math.max(1, Math.min(10, available))
  const proc: number[] = p.processingDays || shop.shipping.processingDays
  const madeToOrder = p.tags.includes('made-to-order')
  const media: MediaItem[] = [...p.images.map((src: string) => ({ type: 'image' as const, src })), ...(p.videoUrl ? [{ type: 'video' as const, src: p.videoUrl }] : [])]
  // Dates depend on the viewer's clock and time zone, so they are computed after hydration.
  useEffect(() => { setArrival(arrivalWindow(proc)) }, [proc[0], proc[1]])

  const add = () => {
    setError('')
    if (p.personalization?.required && !pers.trim()) { document.getElementById('personalization')?.focus(); return setError('Add your personalization before adding this item to your bag.') }
    cart.add({ productId: p.id, slug: p.slug, variant, personalization: pers.trim() || null, quantity: qty })
    setAdded(true)
  }
  const askCustom = () => { setAskPrefill(`Hi! Could you make a custom version of “${p.title}” with `); askRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }
  const quiet = 'btn-reset inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-vb-link hover:underline'

  return <>
    <Breadcrumbs items={[{ name: 'Shop All', path: '/products' }, { name: shop.name, path: '/shop/' + shop.slug }, { name: p.title }]} />
    <div className="grid gap-6 md:gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,.9fr)] lg:gap-12 xl:gap-16">
      <Gallery media={media} title={p.title} />

      <div className="min-w-0">
        <a className="group inline-flex items-center gap-3 no-underline" href={href('/shop/' + shop.slug)}>
          <Media src={shop.logo} alt="" className="size-10 shrink-0 rounded-full" fallback={<span aria-hidden="true" className="grid size-full place-items-center bg-vb-wash font-bold text-vb-link">{shop.name[0]}</span>} />
          <span><b className="block text-[15px] text-ink group-hover:text-vb-link group-hover:underline">{shop.name}</b><small className="flex items-center gap-1 text-xs text-muted"><MapPin size={12} aria-hidden="true" /> {shop.city}, {shop.state}{shop.founding ? ' · Founding Maker' : ''}</small></span>
        </a>
        <div className="mt-2 flex flex-wrap items-center gap-3 [&_.vb-stars]:m-0">{shop.verified && <VerifiedBadge />}{shop.ratingCount > 0 && <span className="text-xs text-muted">Shop rating <Stars value={shop.ratingAvg} count={shop.ratingCount} size={12} /></span>}</div>

        <h1 className="m-0 mt-4 font-display text-[26px] font-semibold leading-[1.15] tracking-[-.02em] [text-wrap:balance] md:text-[32px]">{p.title}</h1>
        {p.ratingCount > 0 && <a className="mt-2 inline-flex min-h-6 no-underline [&_.vb-stars]:m-0" href="#reviews"><Stars value={p.ratingAvg} count={p.ratingCount} /></a>}
        <p className="m-0 mt-3 flex flex-wrap items-baseline gap-x-2 text-[26px] font-bold text-ink">
          {formatCents(unit * qty)}
          {qty > 1 && <small className="text-sm font-medium text-muted">({formatCents(unit)} each)</small>}
          {p.salePriceCents != null && !p.hasPriceRange && <s className="text-base font-medium text-muted">{formatCents(p.priceCents)}</s>}
        </p>
        <ul className="m-0 mt-3 flex list-none flex-wrap gap-2 p-0 text-xs font-semibold">
          <li className="rounded-full bg-vb-wash px-2.5 py-1 text-[#123E8C]">{p.tags.includes('vintage') ? 'Vintage' : 'Handmade'}</li>
          {madeToOrder && <li className="rounded-full bg-vb-wash px-2.5 py-1 text-[#123E8C]">Made to order</li>}
          {p.personalization && <li className="rounded-full bg-vb-wash px-2.5 py-1 text-[#123E8C]">Personalizable</li>}
          {soldOut ? <li className="rounded-full bg-warn-wash px-2.5 py-1 text-warn">Sold out</li> : available != null && available <= 3 && <li className="rounded-full bg-warn-wash px-2.5 py-1 text-warn">Only {available} left</li>}
        </ul>

        {p.variants && <fieldset className="m-0 mt-6 border-0 p-0">
          <legend className="mb-2 p-0 text-sm text-muted">{p.variants.name}: <b className="text-ink">{variant}</b></legend>
          <div className="flex flex-wrap gap-2">{p.variants.options.map((o: any) => <button key={o.label} type="button" aria-pressed={variant === o.label} onClick={() => { setVariant(o.label); setQty(1) }}
            className={'vbx-chip ' + (o.stock === 0 ? 'text-muted line-through decoration-1' : '')}>{o.label}{o.priceCents ? ` · ${formatCents(o.priceCents)}` : ''}{o.stock === 0 && <span className="vb-sr-only"> (sold out)</span>}</button>)}</div>
        </fieldset>}

        {p.personalization && <div className="mt-6">
          <label htmlFor="personalization" className="block text-sm font-semibold text-ink">Personalization <span className="font-normal text-muted">{p.personalization.required ? '(required)' : '(optional)'}</span></label>
          <p id="pers-help" className="m-0 mt-1 text-[13px] leading-relaxed text-muted">{p.personalization.label}. Personalized items are usually final sale, so please check spelling.</p>
          <div className="mt-2 flex min-h-12 items-center rounded-xl border border-outline bg-white pr-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-vb-blue">
            <input id="personalization" maxLength={p.personalization.maxLength} value={pers} onChange={(e) => { setPers(e.target.value); setError('') }} aria-describedby="pers-help pers-count" aria-required={p.personalization.required || undefined}
              className="h-12 min-w-0 flex-1 rounded-xl border-0 bg-transparent px-3.5 text-[16px] text-ink outline-none" />
            <span id="pers-count" className="text-xs tabular-nums text-muted">{pers.length}/{p.personalization.maxLength}</span>
          </div>
        </div>}

        <div className="mt-6 flex gap-3">
          <div className="inline-flex h-12 shrink-0 items-center rounded-xl border border-outline bg-white" role="group" aria-label="Quantity">
            <button type="button" className="btn-reset grid h-full w-11 place-items-center rounded-l-xl hover:bg-[#F0F4FA] disabled:opacity-40" onClick={() => setQty(Math.max(1, qty - 1))} disabled={qty <= 1} aria-label="Decrease quantity"><Minus size={16} /></button>
            <span className="w-8 text-center text-[15px] font-semibold tabular-nums" aria-live="polite">{qty}</span>
            <button type="button" className="btn-reset grid h-full w-11 place-items-center rounded-r-xl hover:bg-[#F0F4FA] disabled:opacity-40" onClick={() => setQty(Math.min(maxQty, qty + 1))} disabled={qty >= maxQty} aria-label="Increase quantity"><Plus size={16} /></button>
          </div>
          <button className="vbx-btn flex-1" type="button" onClick={add} disabled={soldOut}><ShoppingBag size={18} aria-hidden="true" /> {soldOut ? 'Sold out' : 'Add to bag'}</button>
        </div>
        {error && <p className="vb-field-error mt-2" role="alert">{error}</p>}
        {added && <p className="m-0 mt-3 flex flex-wrap items-center gap-x-2 rounded-xl bg-success-wash px-3.5 py-3 text-sm text-success" role="status"><CheckCircle2 size={16} aria-hidden="true" /> Added to your bag. <a className="font-semibold underline" href={href('/cart')}>View bag</a> · <a className="font-semibold underline" href={href('/products')}>Keep shopping</a></p>}
        <div className="mt-2 flex flex-wrap gap-x-6">
          <button type="button" className={quiet} onClick={() => saved.toggle(p.slug)} aria-pressed={saved.has(p.slug)}><Bookmark size={16} fill={saved.has(p.slug) ? 'currentColor' : 'none'} aria-hidden="true" /> {saved.has(p.slug) ? 'Saved' : 'Save'}</button>
          <button type="button" className={quiet} onClick={askCustom}><PenLine size={16} aria-hidden="true" /> Request a custom version</button>
        </div>

        <ul className="m-0 mt-5 list-none divide-y divide-line rounded-2xl border border-line bg-white p-0">
          {[
            [Clock3, `${madeToOrder ? 'Made to order · ready' : 'Ready'} to ship in ${processingLabel(proc)}`, !soldOut && arrival ? `Estimated arrival ${arrival}` : null],
            [Truck, p.freeShipping ? 'Free shipping' : `Ships from ${shop.city}, ${shop.state}`, `${shop.shipping.flatRateCents === 0 ? 'Free shipping on every order' : `${formatCents(shop.shipping.flatRateCents)} per order from this shop${shop.shipping.freeOverCents != null ? `, free over ${formatCents(shop.shipping.freeOverCents)}` : ''}`}${shop.shipping.pickup ? ` · Free local pickup in ${shop.city}` : ''}`],
          ].map(([Icon, title, detail]: any) => <li key={title} className="flex gap-3 px-4 py-3.5"><Icon size={19} aria-hidden="true" className="mt-0.5 shrink-0 text-vb-blue" /><span><b className="block text-sm text-ink">{title}</b>{detail && <small className="block text-[13px] leading-relaxed text-muted">{detail}</small>}</span></li>)}
          <li className="flex gap-3 px-4 py-3.5"><ShieldCheck size={19} aria-hidden="true" className="mt-0.5 shrink-0 text-vb-blue" /><span><b className="block text-sm text-ink">VoxBazaar Buyer Promise</b><small className="block text-[13px] leading-relaxed text-muted">{shop.policies?.returns} If your order doesn’t arrive or isn’t as described, we’ll help make it right. <a className="font-semibold text-vb-link underline" href={href('/help/buyer-promise')}>Learn more</a></small></span></li>
        </ul>

        <section className="mt-8 border-t border-line pt-6" aria-labelledby="about-item">
          <h2 id="about-item" className="m-0 font-display text-[22px] leading-tight">About this item</h2>
          <p className="m-0 mt-3 whitespace-pre-line text-[15px] leading-relaxed text-[#33465F]">{p.description}</p>
          {(p.materials || p.dimensions) && <dl className="m-0 mt-5 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[auto_1fr]">
            {p.materials && <><dt className="font-semibold text-ink">Materials</dt><dd className="m-0 text-muted">{p.materials}</dd></>}
            {p.dimensions && <><dt className="font-semibold text-ink">Dimensions</dt><dd className="m-0 text-muted">{p.dimensions}</dd></>}
          </dl>}
        </section>
      </div>
    </div>

    <div className="mt-12 grid gap-5 lg:grid-cols-2">
      <section className="rounded-2xl border border-line bg-white p-5 md:p-6" aria-labelledby="meet-maker">
        <p className="m-0 mb-3 text-[11px] font-bold uppercase tracking-[.13em] text-vb-blue">Meet the maker</p>
        <div className="flex items-center gap-3">
          <Media src={shop.logo} alt="" className="size-14 shrink-0 rounded-full" fallback={<span aria-hidden="true" className="grid size-full place-items-center bg-vb-wash text-lg font-bold text-vb-link">{shop.name[0]}</span>} />
          <div><h2 id="meet-maker" className="m-0 font-display text-[22px] leading-tight">{shop.name}</h2><small className="text-[13px] text-muted">{shop.city}, {shop.state}</small></div>
        </div>
        {shop.story && <p className="m-0 mt-4 text-[15px] leading-relaxed text-[#33465F]">{shop.story}</p>}
        <a className="mt-4 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-vb-link no-underline hover:underline" href={href('/shop/' + shop.slug)}>Visit the booth <BadgeCheck size={16} aria-hidden="true" /></a>
      </section>
      <AskMaker ref={askRef} shop={shop} product={p} prefill={askPrefill} />
    </div>

    <p className="m-0 mt-4 text-sm"><ReportLink targetType="product" targetId={p.id} /></p>

    <section className="mt-12" id="reviews">
      <SectionHeading eyebrow="Verified purchases" title={p.ratingCount ? `Reviews (${p.ratingCount})` : 'Reviews'} />
      {p.ratingCount > 0 && <div className="vb-rating-summary"><strong>{Number(p.ratingAvg).toFixed(1)}</strong><Stars value={p.ratingAvg} label={false} size={18} /><small>Only buyers who received this item can review it.</small></div>}
      <ReviewList reviews={reviews} empty="No reviews yet. Buyers can review this item after it’s delivered." />
    </section>

    {more.length > 0 && <section className="mt-14"><SectionHeading title={`More from ${shop.name}`} link={'/shop/' + shop.slug} linkText="Visit booth" /><ProductGrid className="md:grid-cols-4">{more.map((x) => <li key={x.id}><ProductCard product={x} showShop={false} /></li>)}</ProductGrid></section>}
    {similar.length > 0 && <section className="mt-14"><SectionHeading title="You might also like" link="/products" linkText="Shop All" /><ProductGrid className="md:grid-cols-4">{similar.map((x) => <li key={x.id}><ProductCard product={x} /></li>)}</ProductGrid></section>}

    {/* Phones and tablets: buy bar stays in reach while reading. */}
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_20px_rgba(16,36,72,.08)] lg:hidden">
      <div className="vb-shell flex items-center justify-between gap-3 py-2.5">
        <div className="min-w-0"><b className="block text-[17px] text-ink">{formatCents(unit)}</b><small className="block truncate text-xs text-muted">{soldOut ? 'Sold out' : variant ? `${p.variants.name}: ${variant}` : `Ready in ${processingLabel(proc)}`}</small></div>
        <button className="vbx-btn shrink-0" type="button" onClick={add} disabled={soldOut}><ShoppingBag size={17} aria-hidden="true" /> {soldOut ? 'Sold out' : added ? 'Add another' : 'Add to bag'}</button>
      </div>
    </div>
  </>
}

export const AskMaker = forwardRef<HTMLElement, { shop: any; product?: any; prefill?: string }>(function AskMaker({ shop, product, prefill = '' }, ref) {
  const { user } = useSession()
  const [body, setBody] = useState('')
  const [email, setEmail] = useState('')
  const [state, setState] = useState<{ busy: boolean; error: any; sent: boolean }>({ busy: false, error: null, sent: false })
  useEffect(() => { if (prefill) setBody(prefill) }, [prefill])
  const errs = fieldErrors(state.error)
  const send = async (e: FormEvent) => {
    e.preventDefault(); setState({ busy: true, error: null, sent: false })
    try { await api.messages.send({ shopId: shop.id, productId: product?.id || null, body, email }); setState({ busy: false, error: null, sent: true }); setBody('') }
    catch (error) { setState({ busy: false, error, sent: false }) }
  }
  const field = 'mt-1.5 w-full rounded-xl border border-outline bg-white px-3.5 text-[16px] text-ink'
  return <section ref={ref} id="ask" className="rounded-2xl border border-line bg-white p-5 md:p-6" aria-labelledby="ask-title">
    <p className="m-0 mb-3 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[.13em] text-vb-blue"><MessageCircle size={13} aria-hidden="true" /> Ask the maker</p>
    <h2 id="ask-title" className="m-0 font-display text-[22px] leading-tight">Questions before you buy?</h2>
    <p className="m-0 mt-2 text-[15px] leading-relaxed text-muted">Ask about size, materials, gift wrap or a custom order. {shop.name} will reply by message{user ? '' : ' and email'}.</p>
    {state.sent ? <div className="mt-4"><FormAlert success={<>Message sent. {user ? <a href={href('/account/messages')}>View your messages</a> : 'Check your email for the reply.'}</>} /></div> :
      <form onSubmit={send} className="mt-4 flex flex-col gap-4" noValidate>
        {!user && <label className="text-sm font-semibold text-ink">Your email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" aria-invalid={!!errs.email} className={field + ' h-12'} /><FieldError message={errs.email} /></label>}
        <label className="text-sm font-semibold text-ink">Message<textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} aria-invalid={!!errs.body} className={field + ' resize-y py-3'} /><FieldError message={errs.body} /></label>
        {state.error && !Object.keys(errs).length && <FormAlert error={state.error} />}
        <div><button className="vbx-btn-outline" type="submit" disabled={state.busy}>{state.busy ? 'Sending…' : 'Send message'}</button></div>
      </form>}
  </section>
})

const REASONS = ['Counterfeit or trademark issue', 'Prohibited or unsafe item', 'Not handmade as described', 'Food or regulated product', 'Other']
export function ReportLink({ targetType, targetId }: { targetType: string; targetId: string }) {
  const [open, setOpen] = useState(false), [reason, setReason] = useState(''), [details, setDetails] = useState(''), [done, setDone] = useState(false), [error, setError] = useState<any>(null)
  const submit = async (e: FormEvent) => { e.preventDefault(); try { await api.reports.create({ targetType, targetId, reason, details }); setDone(true) } catch (err) { setError(err) } }
  if (done) return <span className="vb-muted-note" role="status">Thanks. Our team will review this {targetType}.</span>
  if (!open) return <button type="button" className="vb-link-button inline-flex min-h-11 items-center gap-1.5" onClick={() => setOpen(true)}><Flag size={14} aria-hidden="true" /> Report this {targetType}</button>
  return <form className="vb-report-form" onSubmit={submit}>
    <label>Reason<select value={reason} onChange={(e) => setReason(e.target.value)} required><option value="">Choose a reason</option>{REASONS.map((r) => <option key={r}>{r}</option>)}</select></label>
    <label>Details (optional)<input value={details} onChange={(e) => setDetails(e.target.value)} maxLength={500} /></label>
    {error && <FormAlert error={error} />}
    <div><button className="vb-outline-button" type="submit">Send report</button> <button type="button" className="vb-link-button" onClick={() => setOpen(false)}>Cancel</button></div>
  </form>
}
