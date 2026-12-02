'use client'
import { useState } from 'react'
import { Bookmark, MessageCircle, Package, Store } from 'lucide-react'
import { api } from '../api'
import { useResource } from '../lib/useResource'
import { PageIntro } from '../components/Layout'
import { ProductCard } from '../components/Cards'
import { Async, EMPTY_CTA, EmptyState, ErrorState, FormAlert, LoadingGrid, statusLabel } from '../components/ui'
import { useSaved } from '../state/saved'
import { useSession } from '../state/session'
import { formatCents, formatDate } from '../lib/format'
import { href } from '../lib/router'

function AccountTabs({ current }: { current: string }) {
  const tabs = [['/account', 'Orders'], ['/account/saved', 'Saved'], ['/account/messages', 'Messages']]
  return <div className="vb-switcher">{tabs.map(([p, l]) => <a key={p} href={href(p)} className={current === p ? 'chosen' : ''} aria-current={current === p ? 'page' : undefined}>{l}</a>)}</div>
}

export function AccountOrders() {
  const { user } = useSession()
  const res = useResource<any[]>(() => api.orders.list(), [])
  return <div className="vb-container vb-page vb-commerce-page">
    <PageIntro eyebrow="Your account" title={`Hi, ${user!.fullName.split(' ')[0]}`} description={user!.email} />
    <AccountTabs current="/account" />
    {user!.role === 'buyer' && <div className="vb-commerce-banner"><Store size={18} /><span>Make something special? <a href={href('/sell')}>Open your own shop on VoxBazaar.</a></span></div>}
    <Async resource={res} skeleton={{ variant: 'list', count: 3 }}>{(orders) => orders.length ? <div className="vb-commerce-order-list">{orders.map((o: any) => <article className="vb-commerce-card" key={o.id}>
      <div className="vb-commerce-row between"><div><span className="vb-eyebrow">{o.id}</span><h2>{formatDate(o.createdAt)} · {o.vendorOrders.length} {o.vendorOrders.length === 1 ? 'shop' : 'shops'}</h2></div><strong>{formatCents(o.totalCents)}</strong></div>
      <div className="vb-commerce-tags">{o.vendorOrders.map((v: any) => <span key={v.id}>{v.shop.name}: {statusLabel(v.status)}{v.tracking ? ` · ${v.tracking}` : ''}</span>)}</div>
      <a className="vb-text-link" href={href('/orders/' + o.id)}>Order details</a>
    </article>)}</div> : <EmptyState icon={Package} title="No orders yet" body="When you buy something, you can track every shop’s shipment here." cta={EMPTY_CTA.shopAll} />}</Async>
  </div>
}

function SavedItem({ slug }: { slug: string }) {
  const res = useResource<any>(() => api.catalog.product(slug), [slug])
  if (res.loading) return <LoadingGrid count={1} />
  if (res.error) return <ErrorState error={res.error} onRetry={res.reload} />
  return <ProductCard product={res.data.product} />
}
export function AccountSaved() {
  const saved = useSaved()
  return <div className="vb-container vb-page">
    <PageIntro eyebrow="Your account" title="Saved items" description="Items you’ve saved for later." />
    <AccountTabs current="/account/saved" />
    {saved.ids.length ? <div className="vb-product-grid">{saved.ids.map((s: string) => <SavedItem key={s} slug={s} />)}</div>
      : <EmptyState icon={Bookmark} title="Nothing saved yet" body="Tap the bookmark on any item to keep it here." cta={EMPTY_CTA.shopAll} />}
  </div>
}

export function Threads({ seller = false }: { seller?: boolean }) {
  const res = useResource<any[]>(() => api.messages.threads(), [])
  const [open, setOpen] = useState<string | null>(null)
  const [reply, setReply] = useState('')
  const [error, setError] = useState<any>(null)
  const send = async (t: any) => {
    setError(null)
    try { const updated = await api.messages.reply(t.id, reply); res.setData((list) => (list || []).map((x: any) => (x.id === t.id ? updated : x))); setReply('') } catch (e) { setError(e) }
  }
  if (res.loading) return <LoadingGrid count={2} />
  if (res.error) return <ErrorState error={res.error} onRetry={res.reload} />
  if (!res.data?.length) return <EmptyState icon={MessageCircle} title="No messages yet" body={seller ? 'Questions from buyers will appear here.' : 'Questions you send to makers will appear here.'} />
  return <div className="vb-threads">{res.data.map((t: any) => <article key={t.id} className="vb-commerce-card vb-thread">
    <button type="button" className="vb-thread-head" onClick={() => setOpen(open === t.id ? null : t.id)} aria-expanded={open === t.id}>
      <b>{seller ? t.buyerName : t.shopName}</b><span>{t.productTitle || 'General question'}</span><small>{formatDate(t.updatedAt)}{t.messages.at(-1).from === (seller ? 'buyer' : 'seller') ? ' · New reply' : ''}</small>
    </button>
    {open === t.id && <div className="vb-thread-body">
      {t.messages.map((m: any, i: number) => <p key={i} className={'vb-msg ' + (m.from === (seller ? 'seller' : 'buyer') ? 'mine' : '')}>{m.body}<small>{formatDate(m.at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</small></p>)}
      <form onSubmit={(e) => { e.preventDefault(); send(t) }} className="vb-thread-reply"><label className="vb-sr-only" htmlFor={'r-' + t.id}>Reply</label><textarea id={'r-' + t.id} rows={2} value={reply} onChange={(e) => setReply(e.target.value)} /><button className="vb-button" type="submit">Send</button></form>
      {error && <FormAlert error={error} />}
    </div>}
  </article>)}</div>
}

export function AccountMessages() {
  return <div className="vb-container vb-page">
    <PageIntro eyebrow="Your account" title="Messages" description="Conversations with makers." />
    <AccountTabs current="/account/messages" />
    <Threads />
  </div>
}
