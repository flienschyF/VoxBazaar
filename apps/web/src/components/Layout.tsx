'use client'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, Bookmark, ChevronDown, Home, LayoutGrid, LogOut, Menu, Search, ShoppingBag, Store, UserRound, X } from 'lucide-react'
import { api } from '../api'
import { useResource } from '../lib/useResource'
import { useCart } from '../state/cart'
import { useSaved } from '../state/saved'
import { useSession, type SessionUser } from '../state/session'
import { href, navigate } from '../lib/router'

interface Category { slug: string; name: string }

// Official UI terms (PDF §8 / brief §4): Shop All, Meet the Makers, Shop Local Makers.
export const navLinks = [
  { name: 'Shop All', path: '/products' },
  { name: 'Meet the Makers', path: '/makers' },
  { name: 'Shop Local Makers', path: '/local' },
]

/** Seller and staff get their workspace; everyone else is invited to open a shop. */
const workspaceLink = (user: SessionUser | null) =>
  user?.role === 'seller' ? { label: 'My Shop', path: '/studio' } : user?.role === 'admin' ? { label: 'Marketplace Admin', path: '/admin' } : { label: 'Open Your Shop', path: '/sell' }

const isCurrent = (pathname: string, path: string) => (path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(path + '/'))

export function Brand() {
  return <a className="vb-brand min-h-11" href={href('/')} aria-label="VoxBazaar home"><img src="/images/voxbazaar-logo.svg" alt="VoxBazaar by Voxlumedia" width={1296} height={265} fetchPriority="high" className="block h-auto w-[148px] min-[375px]:w-[176px] md:w-[224px]" /></a>
}

function CountBadge({ value }: { value: number }) {
  if (!value) return null
  return <span className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-vb-blue px-1 text-[10px] font-bold leading-none text-white">{value > 99 ? '99+' : value}</span>
}

function SearchForm({ id, value, onChange, onSubmit, className = '' }: { id: string; value: string; onChange: (v: string) => void; onSubmit: (e: FormEvent) => void; className?: string }) {
  return <form role="search" onSubmit={onSubmit} className={'flex h-11 items-center gap-2 rounded-xl border border-outline bg-[#F8F9FB] pl-3 pr-1 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-vb-blue ' + className}>
    <label className="vb-sr-only" htmlFor={id}>Search handmade products, gifts and makers</label>
    <Search size={18} aria-hidden="true" className="shrink-0 text-muted" />
    <input id={id} value={value} onChange={(e) => onChange(e.target.value)} type="search" enterKeyHint="search" autoComplete="off"
      placeholder="Search handmade products, gifts, makers…" className="h-full min-w-0 flex-1 border-0 bg-transparent text-[15px] text-ink outline-none placeholder:text-[#5B6B80] md:text-sm" />
    <button type="submit" aria-label="Search" className="btn-reset grid size-9 shrink-0 place-items-center rounded-lg text-ink hover:bg-[#E8ECF2]"><ArrowRight size={18} /></button>
  </form>
}

function AccountMenu() {
  const { user, logout } = useSession()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [])
  if (!user) return <a className="flex min-h-11 items-center gap-2 px-1 text-sm font-semibold text-ink no-underline hover:text-vb-link" href={href('/login')}><UserRound size={19} /><span>Sign in</span></a>
  const item = 'flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-ink no-underline hover:bg-[#EEF3FD] hover:text-vb-link'
  const ws = workspaceLink(user)
  return <div className="relative" ref={ref}>
    <button type="button" className="btn-reset flex min-h-11 items-center gap-1.5 px-1 text-sm font-semibold text-ink hover:text-vb-link" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}>
      <UserRound size={19} /><span className="max-w-28 truncate">{user.fullName.split(' ')[0]}</span><ChevronDown size={15} aria-hidden="true" />
    </button>
    {open && <div role="menu" className="absolute right-0 top-[calc(100%+8px)] z-40 flex min-w-56 flex-col rounded-2xl border border-line bg-white p-1.5 shadow-[0_14px_34px_rgba(16,36,72,.12)]">
      <a role="menuitem" className={item} href={href('/account')} onClick={() => setOpen(false)}>My Orders</a>
      <a role="menuitem" className={item} href={href('/account/messages')} onClick={() => setOpen(false)}>Messages</a>
      <a role="menuitem" className={item} href={href('/account/saved')} onClick={() => setOpen(false)}>Saved items</a>
      {user.role !== 'buyer' && <a role="menuitem" className={item} href={href(ws.path)} onClick={() => setOpen(false)}>{user.role === 'seller' ? 'My Shop Dashboard' : 'Marketplace Admin'}</a>}
      <button role="menuitem" type="button" className={'btn-reset mt-1 border-t border-line ' + item} onClick={async () => { setOpen(false); if (await logout()) navigate('/') }}><LogOut size={16} /> Sign out</button>
    </div>}
  </div>
}

/** Off-canvas menu for phones and tablets. Holds everything the compact header leaves out, including Sign out. */
function MenuSheet({ open, onClose, categories, returnFocus }: { open: boolean; onClose: () => void; categories: Category[]; returnFocus: () => void }) {
  const { user, logout } = useSession()
  const panel = useRef<HTMLDivElement>(null)
  // Open/close animation: `mounted` keeps the sheet in the page while it slides out,
  // `shown` drives the slide/fade classes. Reduced motion closes instantly.
  const [mounted, setMounted] = useState(open)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (open) {
      setMounted(true)
      let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setShown(true)) })
      return () => cancelAnimationFrame(frame)
    }
    setShown(false)
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const timer = window.setTimeout(() => setMounted(false), reduce ? 0 : 200)
    return () => window.clearTimeout(timer)
  }, [open])
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panel.current?.querySelector<HTMLElement>('button, a')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onClose(); returnFocus() }
      if (e.key !== 'Tab' || !panel.current) return
      const items = [...panel.current.querySelectorAll<HTMLElement>('a[href], button')]
      const first = items[0], last = items[items.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.body.style.overflow = prev; document.removeEventListener('keydown', onKey) }
  }, [open, onClose, returnFocus])
  if (!open && !mounted) return null
  const ws = workspaceLink(user)
  const link = 'flex min-h-12 items-center rounded-lg px-3 text-[15px] font-medium text-ink no-underline hover:bg-[#EEF3FD] hover:text-vb-link'
  const heading = 'px-3 pb-1 pt-4 text-[11px] font-bold uppercase tracking-[.12em] text-muted'
  const motion = 'duration-(--vb-duration-base) ease-vb motion-reduce:transition-none '
  return <div className={'fixed inset-0 z-50 lg:hidden' + (open ? '' : ' pointer-events-none')} aria-hidden={open ? undefined : true}>
    <button type="button" aria-label="Close menu" tabIndex={-1} className={'btn-reset absolute inset-0 bg-[#0B1730]/45 transition-opacity ' + motion + (shown ? 'opacity-100' : 'opacity-0')} onClick={() => { onClose(); returnFocus() }} />
    <div ref={panel} role="dialog" aria-modal="true" aria-label="Menu"
      className={'absolute inset-y-0 right-0 flex w-[min(360px,88vw)] flex-col overflow-y-auto bg-white pb-[env(safe-area-inset-bottom)] shadow-[-12px_0_32px_rgba(16,36,72,.18)] transition-transform ' + motion + (shown ? 'translate-x-0' : 'translate-x-full')}>
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
        <span className="text-sm font-semibold text-muted">{user ? `Hi, ${user.fullName.split(' ')[0]}` : 'Welcome to VoxBazaar'}</span>
        <button type="button" aria-label="Close menu" className="btn-reset grid size-11 place-items-center rounded-lg text-ink hover:bg-[#EEF3FD]" onClick={() => { onClose(); returnFocus() }}><X size={22} /></button>
      </div>
      <nav aria-label="Menu" className="flex flex-col px-2 pb-6">
        {!user && <div className="grid grid-cols-2 gap-2 px-1 pt-4">
          <a className="vbx-btn min-h-11 text-sm" href={href('/login')}>Sign in</a>
          <a className="vbx-btn-outline" href={href('/register')}>Create account</a>
        </div>}
        <p className={heading}>Discover &amp; Shop</p>
        <a className={link} href={href('/products')}>Shop All</a>
        {categories.map((c) => <a key={c.slug} className={link} href={href('/products?category=' + c.slug)}>{c.name}</a>)}
        <a className={link} href={href('/products?tags=personalized')}>Personalized Gifts</a>
        <a className={link} href={href('/makers')}>Meet the Makers</a>
        <a className={link} href={href('/local')}>Shop Local Makers</a>
        <p className={heading}>Your account</p>
        <a className={link} href={href(user ? '/account' : '/login?next=/account')}>My Orders</a>
        <a className={link} href={href(user ? '/account/messages' : '/login?next=/account/messages')}>Messages</a>
        <a className={link} href={href('/account/saved')}>Saved items</a>
        <p className={heading}>Sell on VoxBazaar</p>
        <a className={link} href={href(ws.path)}>{user?.role === 'seller' ? 'My Shop Dashboard' : ws.label}</a>
        <p className={heading}>Help</p>
        <a className={link} href={href('/help/buyer-promise')}>Buyer Promise</a>
        <a className={link} href={href('/help/shipping-returns')}>Shipping &amp; returns</a>
        {user && <button type="button" className={'btn-reset mt-4 w-full border-t border-line pt-2 text-left ' + link} onClick={async () => { onClose(); if (await logout()) navigate('/') }}><LogOut size={17} className="mr-2" /> Sign out</button>}
      </nav>
    </div>
  </div>
}

export function Header({ pathname, params }: { pathname: string; params: URLSearchParams }) {
  const [menu, setMenu] = useState(false)
  const [hideSearch, setHideSearch] = useState(false)
  const { count } = useCart()
  const saved = useSaved()
  const { user } = useSession()
  const categories = useResource<Category[]>(() => api.catalog.categories(), [])
  const [search, setSearch] = useState('')
  const menuButton = useRef<HTMLButtonElement>(null)
  const q = params.get('q') || ''
  useEffect(() => { setSearch(q) }, [q])
  useEffect(() => { setMenu(false) }, [pathname])

  // Phones: the search row tucks away while scrolling down and returns when scrolling up.
  useEffect(() => {
    let last = window.scrollY
    const onScroll = () => {
      const y = window.scrollY
      if (document.activeElement?.id === 'header-search-phone') return
      if (Math.abs(y - last) < 8) return
      setHideSearch(y > last && y > 140)
      last = y
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const submit = (e: FormEvent) => { e.preventDefault(); navigate('/products?q=' + encodeURIComponent(search.trim())) }
  const ws = workspaceLink(user)
  const cats = categories.data || []
  const iconLink = 'relative inline-flex size-11 items-center justify-center rounded-xl text-ink no-underline hover:bg-[#F0F4FA] hover:text-vb-link'
  const barLink = (active: boolean) => 'flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-0.5 text-[13.5px] font-medium no-underline ' + (active ? 'border-vb-blue text-vb-link' : 'border-transparent text-[#33465F] hover:text-vb-link')
  const catActive = (slug: string) => pathname === '/products' && params.get('category') === slug

  return <>
    <header className="sticky top-0 z-30 border-b border-line bg-white">
      <div className="vb-shell flex h-14 items-center gap-3 md:h-[68px] md:gap-5">
        <Brand />
        <SearchForm id="header-search" value={search} onChange={setSearch} onSubmit={submit} className="hidden max-w-[640px] flex-1 md:flex" />
        <div className="ml-auto flex items-center gap-0.5 lg:gap-2">
          <a className={iconLink} href={href('/account/saved')} aria-label={`Saved items (${saved.ids.length})`}><Bookmark size={20} /><CountBadge value={saved.ids.length} /></a>
          <a className={iconLink + ' lg:w-auto lg:gap-2 lg:px-3'} href={href('/cart')} aria-label={`Bag with ${count} ${count === 1 ? 'item' : 'items'}`}>
            <ShoppingBag size={20} /><span className="hidden text-sm font-semibold lg:inline">Bag</span><CountBadge value={count} />
          </a>
          <a className="vbx-btn-outline hidden lg:inline-flex" href={href(ws.path)}>{ws.label}</a>
          <div className="hidden lg:block"><AccountMenu /></div>
          <button ref={menuButton} type="button" className="btn-reset grid size-11 place-items-center rounded-xl text-ink hover:bg-[#F0F4FA] lg:hidden" onClick={() => setMenu(true)} aria-label="Open menu" aria-expanded={menu} aria-haspopup="dialog"><Menu size={23} /></button>
        </div>
      </div>
      <div className={'grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none md:hidden ' + (hideSearch ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]')}>
        <div className="overflow-hidden"><div className="vb-shell pb-2.5"><SearchForm id="header-search-phone" value={search} onChange={setSearch} onSubmit={submit} /></div></div>
      </div>
      <nav aria-label="Shop by category" className="hidden border-t border-line md:block">
        <div className="vb-shell scroll-row flex items-center gap-6">
          <a className={barLink(pathname === '/products' && !params.get('category') && !params.get('tags'))} href={href('/products')}>Shop All</a>
          {cats.map((c) => <a key={c.slug} className={barLink(catActive(c.slug))} href={href('/products?category=' + c.slug)} aria-current={catActive(c.slug) ? 'page' : undefined}>{c.name}</a>)}
          <a className={barLink(pathname === '/products' && params.get('tags') === 'personalized')} href={href('/products?tags=personalized')}>Personalized Gifts</a>
          <span aria-hidden="true" className="h-5 w-px shrink-0 bg-line" />
          <a className={barLink(isCurrent(pathname, '/local'))} href={href('/local')} aria-current={isCurrent(pathname, '/local') ? 'page' : undefined}>Shop Local Makers</a>
          <a className={barLink(isCurrent(pathname, '/makers'))} href={href('/makers')} aria-current={isCurrent(pathname, '/makers') ? 'page' : undefined}>Meet the Makers</a>
        </div>
      </nav>
    </header>
    <MenuSheet open={menu} onClose={() => setMenu(false)} categories={cats} returnFocus={() => menuButton.current?.focus()} />
  </>
}

export function Footer() {
  // Footer links get a 32px row height so each one is a comfortable touch target (WCAG 2.5.8).
  return <footer className="vb-footer max-md:pb-[calc(68px+env(safe-area-inset-bottom))] md:pb-0 [&_.vb-footer-grid>div:not(:first-child)]:gap-1 [&_.vb-footer-grid>div:not(:first-child)>a]:inline-flex [&_.vb-footer-grid>div:not(:first-child)>a]:min-h-8 [&_.vb-footer-grid>div:not(:first-child)>a]:items-center [&_.vb-footer-grid>div:not(:first-child)>a]:text-[13px]">
    <div className="vb-container vb-footer-grid vb-footer-grid-5">
      <div><Brand /><p>Your Business. Your Booth. Your Marketplace. An independent marketplace where small businesses become discoverable, independent and ready to sell.</p></div>
      <div><b>Shop</b><a href="/products">Shop All</a><a href="/makers">Meet the Makers</a><a href="/local">Shop Local Makers</a><a href="/products?tags=personalized">Personalized gifts</a></div>
      <div><b>Sell</b><a href="/sell">Open Your Shop</a><a href="/sell#founding">Founding Makers</a><a href="/help/seller-policy">Seller policy</a><a href="/studio">My Shop Dashboard</a></div>
      <div><b>Help</b><a href="/help/buyer-promise">Buyer Promise</a><a href="/help/shipping-returns">Shipping & returns</a><a href="/help/prohibited-items">Prohibited items</a><a href="/help/report">Report a listing</a></div>
      <div><b>VoxBazaar</b><a href="/help/about">About</a><a href="/help/privacy">Privacy</a><a href="/help/terms">Terms</a><a href="/help/contact">Contact</a></div>
    </div>
    <div className="vb-container vb-footer-bottom"><span>© {new Date().getFullYear()} VoxBazaar · A Voxlumedia company</span><span>Made for independent makers across the United States</span></div>
  </footer>
}

/** Phone-only tab bar (below 768px). Tablets and desktops use the full header. */
export function BottomNav({ pathname }: { pathname: string }) {
  const { count } = useCart()
  const links = [
    { name: 'Home', path: '/', icon: Home }, { name: 'Shop', path: '/products', icon: LayoutGrid }, { name: 'Makers', path: '/makers', icon: Store },
    { name: 'Bag', path: '/cart', icon: ShoppingBag, badge: count }, { name: 'Account', path: '/account', icon: UserRound },
  ]
  return <nav aria-label="Mobile navigation" className="fixed inset-x-0 bottom-0 z-30 flex h-[calc(64px+env(safe-area-inset-bottom))] border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
    {links.map(({ name, path, icon: Icon, badge }) => {
      const current = isCurrent(pathname, path)
      return <a key={name} href={href(path)} aria-current={current ? 'page' : undefined} aria-label={badge ? `${name}, ${badge} ${badge === 1 ? 'item' : 'items'}` : undefined}
        className={'relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-semibold no-underline ' + (current ? 'text-vb-blue' : 'text-[#536276]')}>
        <span className="relative"><Icon size={22} strokeWidth={1.9} aria-hidden="true" /><CountBadge value={badge || 0} /></span>{name}
      </a>
    })}
  </nav>
}

export function SectionHeading({ eyebrow, title, body, link, linkText = 'View all' }: { eyebrow?: ReactNode; title: ReactNode; body?: ReactNode; link?: string; linkText?: string }) {
  return <div className="mb-5 flex items-end justify-between gap-4 md:mb-6">
    <div className="min-w-0">
      {eyebrow && <p className="m-0 mb-2 text-[11px] font-bold uppercase tracking-[.13em] text-vb-blue">{eyebrow}</p>}
      <h2 className="m-0 font-display text-[24px] leading-tight md:text-[30px]">{title}</h2>
      {body && <p className="m-0 mt-1.5 text-sm leading-relaxed text-muted">{body}</p>}
    </div>
    {link && <a className="flex min-h-11 shrink-0 items-center gap-1.5 text-sm font-semibold text-vb-link no-underline hover:underline" href={href(link)}>{linkText} <ArrowRight size={16} aria-hidden="true" /></a>}
  </div>
}
export function PageIntro({ eyebrow, title, description, children }: { eyebrow?: ReactNode; title: ReactNode; description?: ReactNode; children?: ReactNode }) {
  return <div className="vb-page-intro">{eyebrow && <span className="vb-eyebrow">{eyebrow}</span>}<h1>{title}</h1>{description && <p>{description}</p>}{children}</div>
}
export function Breadcrumbs({ items }: { items: { name: string; path?: string }[] }) {
  return <nav aria-label="Breadcrumb" className="mb-4 md:mb-6">
    <ol className="m-0 flex list-none flex-wrap items-center gap-x-2 gap-y-1 p-0 text-[13px] text-muted">
      <li><a className="inline-flex min-h-6 items-center no-underline hover:text-vb-link hover:underline" href={href('/')}>Home</a></li>
      {items.map((item, i) => <li key={i} className="flex min-w-0 items-center gap-2"><span aria-hidden="true">/</span>
        {item.path ? <a className="inline-flex min-h-6 items-center no-underline hover:text-vb-link hover:underline" href={href(item.path)}>{item.name}</a> : <span aria-current="page" className="truncate text-ink">{item.name}</span>}</li>)}
    </ol>
  </nav>
}
