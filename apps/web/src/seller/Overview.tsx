'use client'
// My Shop Dashboard › Overview. Every figure comes from GET /api/seller/dashboard; nothing is estimated here.
import { useState, type ComponentType, type ReactNode } from 'react'
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronRight, Circle, ClipboardList, CreditCard, DollarSign, ExternalLink, Link2, MessageCircle, Package, Plus, Store, Truck } from 'lucide-react'
import { api } from '../api'
import { useResource } from '../lib/useResource'
import { Async, EMPTY_CTA, EmptyState, statusLabel } from '../components/ui'
import { Stars } from '../components/Reviews'
import { config } from '../config'
import { formatCents, formatDate } from '../lib/format'
import { href } from '../lib/router'
import { Panel, StatusPill, payoutStatusLabel } from './ui'

const SHOP_STATUS: Record<string, string> = { approved: 'Live', pending: 'Under review', rejected: 'Not approved', suspended: 'Suspended' }

const PanelLink = ({ to, children }: { to: string; children: ReactNode }) => <a href={href(to)} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-vb-link no-underline hover:underline">{children} <ArrowRight size={15} aria-hidden="true" /></a>

function Stat({ label, value, detail, icon: Icon }: { label: string; value: ReactNode; detail: string; icon: ComponentType<any> }) {
  return <div className="rounded-2xl border border-line bg-white p-4 md:p-5">
    <div className="flex items-center justify-between gap-2 text-[13px] font-medium text-muted"><span>{label}</span><Icon size={17} aria-hidden="true" className="text-vb-blue" /></div>
    <strong className="mt-2 block text-[22px] font-bold tabular-nums tracking-[-.01em] text-ink md:text-[26px]">{value}</strong>
    <small className="mt-0.5 block text-xs text-muted">{detail}</small>
  </div>
}

const itemsSummary = (items: any[] = []) => {
  const first = items[0]
  if (!first) return '—'
  const label = `${first.title}${first.variant ? ` (${first.variant})` : ''} × ${first.quantity}`
  return items.length > 1 ? `${label} + ${items.length - 1} more` : label
}

export function SellerOverview({ params }: { params: URLSearchParams }) {
  const res = useResource<any>(() => api.seller.dashboard(), [])
  return <Async resource={res} skeleton="list">{(d: any) => <OverviewView d={d} welcome={!!params.get('welcome')} />}</Async>
}

function OverviewView({ d, welcome }: { d: any; welcome: boolean }) {
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle')
  const shop = d.shop, stats = d.stats
  const boothPath = '/shop/' + shop.slug
  const boothUrl = `${config.siteUrl.replace(/^https?:\/\//, '')}${boothPath}`
  const steps = [
    { done: !!shop.story && !!shop.logo, label: 'Personalize your booth', detail: 'Add your logo, cover photo and story.', url: '/studio/booth' },
    { done: ['verified', 'submitted'].includes(d.verification?.status), label: 'Verify your identity', detail: 'Our team reviews your details.', url: '/studio/verification' },
    { done: d.payouts?.status === 'active', label: 'Connect payouts', detail: 'Stripe sends your earnings to your bank.', url: '/studio/payouts' },
    { done: stats.published > 0, label: 'Publish your first product', detail: 'Photos, price and shipping details.', url: '/studio/products/new' },
  ]
  const doneCount = steps.filter((s) => s.done).length
  const drafts = stats.products - stats.published
  const copy = async () => {
    try { await navigator.clipboard.writeText(`${config.siteUrl}${boothPath}`); setCopied('done') } catch { setCopied('failed') }
    setTimeout(() => setCopied('idle'), 2500)
  }
  const notice = 'flex items-start gap-2.5 rounded-xl px-4 py-3 text-sm leading-relaxed'

  return <div className="flex flex-col gap-5 md:gap-6">
    {/* Heading */}
    <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0">
        <p className="m-0 mb-1.5 text-[11px] font-bold uppercase tracking-[.13em] text-vb-blue">My Shop Dashboard</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="m-0 font-sans text-[26px] font-bold leading-tight tracking-[-.02em] text-ink md:text-[30px]">{shop.name}</h1>
          <StatusPill status={shop.status} label={SHOP_STATUS[shop.status] || statusLabel(shop.status)} />
        </div>
        <p className="m-0 mt-1.5 truncate text-sm text-muted">{boothUrl} · {shop.city}, {shop.state}</p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
        <a className="vbx-btn-outline min-h-12" href={href(boothPath)}><ExternalLink size={16} aria-hidden="true" /> View booth</a>
        <a className="vbx-btn" href={href('/studio/products/new')}><Plus size={17} aria-hidden="true" /> Add product</a>
      </div>
    </div>

    {welcome && <div role="status" className={notice + ' bg-success-wash text-success'}><CheckCircle2 size={18} aria-hidden="true" className="mt-0.5 shrink-0" />Welcome to VoxBazaar! Finish the steps below and your booth will go live after review.</div>}
    {shop.status === 'pending' && <div className={notice + ' bg-warn-wash text-warn'}><AlertTriangle size={18} aria-hidden="true" className="mt-0.5 shrink-0" />Your shop is under review. You can set everything up now; buyers will see it once it’s approved.</div>}
    {['rejected', 'suspended'].includes(shop.status) && <div role="alert" className={notice + ' bg-danger-wash text-danger'}><AlertTriangle size={18} aria-hidden="true" className="mt-0.5 shrink-0" /><span>Your shop is {shop.status}.{shop.statusReason ? ` ${shop.statusReason}` : ''}</span></div>}

    {/* Setup checklist, until every step is done */}
    {doneCount < steps.length && <Panel title="Get your booth ready" action={<span className="text-sm font-medium text-muted">{doneCount} of {steps.length} done</span>}>
      <div className="mb-4 h-2 overflow-hidden rounded-full bg-[#E6EBF2]" role="progressbar" aria-label="Booth setup progress" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneCount}>
        <div className="h-full rounded-full bg-vb-blue" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
      </div>
      <ol className="m-0 grid list-none gap-2 p-0 md:grid-cols-2">
        {steps.map((s) => <li key={s.label}>
          <a href={href(s.url)} className="flex min-h-14 items-center gap-3 rounded-xl border border-line px-3.5 py-2.5 no-underline hover:border-vb-blue">
            {s.done ? <CheckCircle2 size={20} aria-hidden="true" className="shrink-0 text-success" /> : <Circle size={20} aria-hidden="true" className="shrink-0 text-outline" />}
            <span className="min-w-0 flex-1"><b className={'block text-sm ' + (s.done ? 'text-muted line-through decoration-1' : 'text-ink')}>{s.label}</b><small className="block text-xs text-muted">{s.done ? 'Done' : s.detail}</small></span>
            <ChevronRight size={17} aria-hidden="true" className="shrink-0 text-muted" />
          </a>
        </li>)}
      </ol>
    </Panel>}

    {/* Summary */}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
      <Stat label="Sales" value={formatCents(stats.salesCents)} detail="Items sold, before fees" icon={DollarSign} />
      <Stat label="Your earnings" value={formatCents(stats.payoutCents)} detail="After the platform fee" icon={CreditCard} />
      <Stat label="Open orders" value={stats.openOrders} detail="Need shipping or pickup" icon={ClipboardList} />
      <Stat label="Live products" value={`${stats.published} / ${stats.products}`} detail="Published / total" icon={Package} />
    </div>

    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] lg:gap-6">
      <div className="flex min-w-0 flex-col gap-5 lg:gap-6">
        <Panel title="Recent orders" action={<PanelLink to="/studio/orders">Manage orders</PanelLink>}>
          {d.recentOrders.length ? <>
            {/* Tablet and desktop: table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">Your five most recent paid orders</caption>
                <thead><tr className="border-b border-line text-xs uppercase tracking-[.06em] text-muted">
                  <th scope="col" className="py-2 pr-3 font-semibold">Order</th><th scope="col" className="py-2 pr-3 font-semibold">Items</th><th scope="col" className="py-2 pr-3 font-semibold">Delivery</th>
                  <th scope="col" className="py-2 pr-3 font-semibold">Status</th><th scope="col" className="whitespace-nowrap py-2 text-right font-semibold">You earn</th>
                </tr></thead>
                <tbody>{d.recentOrders.map((o: any) => <tr key={o.id} className="border-b border-line last:border-0">
                  <td className="py-3 pr-3 align-top"><b className="block whitespace-nowrap text-ink">{o.id}</b><small className="text-xs text-muted">{formatDate(o.createdAt)}</small></td>
                  <td className="max-w-[16rem] py-3 pr-3 align-top text-[#33465F]">{itemsSummary(o.items)}</td>
                  <td className="py-3 pr-3 align-top">{o.delivery === 'pickup' ? 'Local pickup' : 'Ship'}</td>
                  <td className="py-3 pr-3 align-top"><StatusPill status={o.status} /></td>
                  <td className="py-3 text-right align-top font-semibold tabular-nums">{formatCents(o.payoutCents)}</td>
                </tr>)}</tbody>
              </table>
            </div>
            {/* Phones: cards */}
            <ul className="m-0 flex list-none flex-col gap-2 p-0 md:hidden">
              {d.recentOrders.map((o: any) => <li key={o.id} className="rounded-xl border border-line p-3.5">
                <div className="flex items-start justify-between gap-2"><span><b className="block text-sm text-ink">{o.id}</b><small className="text-xs text-muted">{formatDate(o.createdAt)} · {o.delivery === 'pickup' ? 'Local pickup' : 'Ship'}</small></span><StatusPill status={o.status} /></div>
                <p className="m-0 mt-2 text-sm text-[#33465F]">{itemsSummary(o.items)}</p>
                <p className="m-0 mt-1 text-sm">You earn <b className="tabular-nums">{formatCents(o.payoutCents)}</b></p>
              </li>)}
            </ul>
          </> : <EmptyState compact icon={Package} title="No orders yet" body="Add more products or share Your Booth to get your first sale." cta={EMPTY_CTA.dashboardProducts}
            action={<button type="button" onClick={copy} className="vbx-btn-outline"><Link2 size={16} aria-hidden="true" /> Copy booth link</button>}>
            <p className="m-0 mt-2 min-h-5 text-xs text-muted" role="status">{copied === 'done' ? 'Booth link copied.' : copied === 'failed' ? `Couldn’t copy. Your link is ${boothUrl}` : ''}</p>
          </EmptyState>}
        </Panel>

        <Panel title="Products & inventory" action={<PanelLink to="/studio/products">Manage products</PanelLink>}>
          <dl className="m-0 grid grid-cols-3 gap-3 text-center">
            {[['Published', stats.published], ['Drafts', drafts], ['Low stock', d.lowStock.length]].map(([k, v]) => <div key={k} className="rounded-xl bg-canvas px-2 py-3"><dt className="text-xs font-medium text-muted">{k}</dt><dd className="m-0 mt-1 text-xl font-bold tabular-nums text-ink">{v}</dd></div>)}
          </dl>
          {d.lowStock.length > 0 ? <ul className="m-0 mt-3 flex list-none flex-col p-0">
            {d.lowStock.map((p: any) => <li key={p.id + p.title}><a href={href('/studio/products/' + p.id)} className="flex min-h-11 items-center justify-between gap-3 border-b border-line text-sm no-underline last:border-0 hover:text-vb-link">
              <span className="flex min-w-0 items-center gap-2 text-ink"><AlertTriangle size={15} aria-hidden="true" className="shrink-0 text-warn" /><span className="truncate">{p.title}</span></span>
              <span className={'shrink-0 font-semibold ' + (p.stock === 0 ? 'text-danger' : 'text-warn')}>{p.stock === 0 ? 'Sold out' : `${p.stock} left`}</span>
            </a></li>)}
          </ul> : <p className="m-0 mt-3 text-sm text-muted">Stock is healthy. Items with 3 or fewer left will show here.</p>}
        </Panel>
      </div>

      <div className="flex min-w-0 flex-col gap-5 lg:gap-6">
        <Panel title="Needs attention">
          <ul className="m-0 flex list-none flex-col p-0">
            {doneCount < steps.length && <li><a href={href(steps.find((x) => !x.done)!.url)} className="flex min-h-12 items-center gap-3 border-b border-line text-sm no-underline hover:text-vb-link"><Circle size={17} aria-hidden="true" className="text-vb-blue" /><span className="flex-1"><b className="block text-ink">Finish setting up your booth</b><small className="text-xs text-muted">{steps.length - doneCount} of {steps.length} steps left</small></span><ChevronRight size={16} aria-hidden="true" /></a></li>}
            {stats.openOrders > 0 && <li><a href={href('/studio/orders')} className="flex min-h-12 items-center gap-3 border-b border-line text-sm no-underline hover:text-vb-link"><Truck size={17} aria-hidden="true" className="text-vb-blue" /><span className="flex-1 font-semibold text-ink">{stats.openOrders} {stats.openOrders === 1 ? 'order' : 'orders'} to ship or hand over</span><ChevronRight size={16} aria-hidden="true" /></a></li>}
            {d.unreadThreads > 0 && <li><a href={href('/studio/messages')} className="flex min-h-12 items-center gap-3 border-b border-line text-sm no-underline hover:text-vb-link"><MessageCircle size={17} aria-hidden="true" className="text-vb-blue" /><span className="flex-1"><b className="block text-ink">{d.unreadThreads} buyer {d.unreadThreads === 1 ? 'question' : 'questions'}</b><small className="text-xs text-muted">Reply within 2 business days</small></span><ChevronRight size={16} aria-hidden="true" /></a></li>}
            {d.lowStock.length > 0 && <li><a href={href('/studio/products')} className="flex min-h-12 items-center gap-3 border-b border-line text-sm no-underline hover:text-vb-link"><AlertTriangle size={17} aria-hidden="true" className="text-warn" /><span className="flex-1 font-semibold text-ink">{d.lowStock.length} low-stock {d.lowStock.length === 1 ? 'item' : 'items'}</span><ChevronRight size={16} aria-hidden="true" /></a></li>}
          </ul>
          {doneCount === steps.length && !stats.openOrders && !d.unreadThreads && !d.lowStock.length && <p className="m-0 flex items-center gap-2 text-sm text-muted"><CheckCircle2 size={17} aria-hidden="true" className="text-success" /> You’re all caught up.</p>}
        </Panel>

        <Panel title="Shop status">
          <dl className="m-0 flex flex-col">
            {[
              ['Booth', <StatusPill key="b" status={shop.status} label={SHOP_STATUS[shop.status] || statusLabel(shop.status)} />, '/studio/booth'],
              ['Verification', <StatusPill key="v" status={d.verification?.status} />, '/studio/verification'],
              ['Payouts', <StatusPill key="p" status={d.payouts?.status} label={payoutStatusLabel(d.payouts?.status)} />, '/studio/payouts'],
              ['Rating', stats.ratingCount > 0 ? <span key="r" className="[&_.vb-stars]:m-0"><Stars value={stats.ratingAvg} count={stats.ratingCount} size={13} /></span> : <span key="r" className="text-sm text-muted">No reviews yet</span>, '/studio/reviews'],
            ].map(([label, value, to]: any) => <div key={label} className="flex min-h-12 items-center justify-between gap-3 border-b border-line last:border-0">
              <dt className="text-sm font-medium text-[#33465F]"><a href={href(to)} className="inline-flex min-h-11 items-center no-underline hover:text-vb-link hover:underline">{label}</a></dt><dd className="m-0">{value}</dd>
            </div>)}
          </dl>
        </Panel>

        <Panel title="Quick actions">
          <div className="grid grid-cols-2 gap-2">
            {[[Plus, 'Add product', '/studio/products/new'], [ClipboardList, 'Manage orders', '/studio/orders'], [Store, 'Edit Your Booth', '/studio/booth'], [ExternalLink, 'View booth', boothPath]].map(([Icon, label, to]: any) =>
              <a key={label} href={href(to)} className="flex min-h-14 items-center gap-2 rounded-xl border border-line px-3 text-sm font-semibold text-ink no-underline hover:border-vb-blue hover:text-vb-link"><Icon size={17} aria-hidden="true" className="shrink-0 text-vb-blue" />{label}</a>)}
          </div>
        </Panel>
      </div>
    </div>
  </div>
}
