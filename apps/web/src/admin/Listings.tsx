'use client'
// Marketplace Admin › Listings. Reads GET /api/admin/products (products:moderate, newest 500) and moderates with
// PATCH /api/admin/products/:id { status: 'removed' | 'published', reason }, as before. The API requires a reason
// for removal and emails the seller; restoring publishes the listing again.
import { useRef, useState } from 'react'
import { ExternalLink, Package, Search } from 'lucide-react'
import { api } from '../api'
import { useResource, fieldErrors } from '../lib/useResource'
import { Async, EmptyState, FormAlert, statusLabel } from '../components/ui'
import { Media } from '../components/Cards'
import { formatCents, formatDate } from '../lib/format'
import { href, useRoute } from '../lib/router'
import { PageHeader, Panel, StatusPill, inputClass } from '../seller/ui'
import { ConfirmDialog } from './ui'

const TABS: [string, string][] = [['published', 'Published'], ['removed', 'Removed'], ['draft', 'Drafts'], ['all', 'All']]
const REASONS = ['Prohibited item', 'Intellectual property complaint', 'Food product (not accepted at launch)', 'Misleading description', 'Not handmade, vintage or independent']

export function AdminProducts() {
  const { params } = useRoute()
  const res = useResource<any[]>(() => api.admin.products({}), [])
  const cats = useResource<any[]>(() => api.catalog.categories(), [])
  const [tab, setTab] = useState(params.get('status') || 'published')
  const [q, setQ] = useState(''), [category, setCategory] = useState('')
  const [target, setTarget] = useState<{ p: any; status: 'removed' | 'published' } | null>(null)
  const [notice, setNotice] = useState('')
  // The row that opened the dialog may move to another tab, so focus lands on the result message.
  const noticeRef = useRef<HTMLParagraphElement>(null)
  const announce = (msg: string) => { setNotice(msg); setTimeout(() => noticeRef.current?.focus(), 60) }
  const catName = (slug: string) => cats.data?.find((c) => c.slug === slug)?.name || slug
  return <div className="flex flex-col gap-5">
    <PageHeader overline="Marketplace Admin" title="Listings" description="Remove listings that break the Prohibited Items Policy, or restore them after review. Sellers are emailed the reason." />
    <p ref={noticeRef} tabIndex={-1} role="status" className={'m-0 rounded-xl bg-success-wash px-4 py-3 text-sm font-semibold text-success outline-offset-2 ' + (notice ? '' : 'sr-only')}>{notice}</p>
    <Async resource={res} skeleton="list">{(list) => {
      const counts = Object.fromEntries(TABS.map(([k]) => [k, k === 'all' ? list.length : list.filter((p) => p.status === k).length]))
      const needle = q.trim().toLowerCase()
      const shown = list.filter((p) => tab === 'all' || p.status === tab).filter((p) => !category || p.category === category)
        .filter((p) => !needle || `${p.title} ${p.shop?.name} ${p.id}`.toLowerCase().includes(needle))
      const action = (p: any) => p.status === 'published' ? <button type="button" className="vbx-btn-outline min-h-10 text-danger hover:border-danger hover:text-danger" onClick={() => setTarget({ p, status: 'removed' })}>Remove<span className="sr-only"> {p.title}</span></button>
        : p.status === 'removed' ? <button type="button" className="vbx-btn-outline min-h-10" onClick={() => setTarget({ p, status: 'published' })}>Restore<span className="sr-only"> {p.title}</span></button>
        : <span className="text-xs text-muted">Seller’s draft</span>
      return <>
        <Panel>
          <div className="flex flex-col gap-3">
            <div role="group" aria-label="Filter listings by status" className="scroll-row -mx-4 flex gap-2 px-4 md:mx-0 md:px-0">
              {TABS.map(([k, l]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} className="vbx-chip shrink-0">{l}<span className="text-xs font-medium opacity-75">{counts[k]}</span></button>)}
            </div>
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,220px)]">
              <label className="flex h-11 items-center gap-2 rounded-xl border border-outline bg-white px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-vb-blue">
                <Search size={17} aria-hidden="true" className="shrink-0 text-muted" /><span className="sr-only">Search listings</span>
                <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, shop or listing ID" className="h-full min-w-0 flex-1 border-0 bg-transparent text-[15px] outline-none" />
              </label>
              <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category" className={inputClass.replace('h-12', 'h-11')}>
                <option value="">All categories</option>{(cats.data || []).map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
              </select>
            </div>
          </div>
          <p aria-live="polite" className="m-0 mt-3 text-sm text-muted">{shown.length} of {list.length} listings{list.length >= 500 ? ' (newest 500 shown)' : ''}</p>
          {!list.length ? <EmptyState compact className="mt-3" icon={Package} title="No listings yet" body="Products appear here as soon as sellers add them in My Shop Dashboard." /> : shown.length === 0 ? <p className="m-0 mt-3 rounded-xl bg-canvas px-4 py-6 text-center text-sm text-muted">No listings match this view.</p> : <>
            <div className="mt-2 hidden overflow-x-auto lg:block">
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">Listings</caption>
                <thead><tr className="border-b border-line text-xs uppercase tracking-[.06em] text-muted">
                  <th scope="col" className="py-2 pr-3 font-semibold">Listing</th><th scope="col" className="py-2 pr-3 font-semibold">Shop</th><th scope="col" className="py-2 pr-3 font-semibold">Price</th>
                  <th scope="col" className="py-2 pr-3 font-semibold">Status</th><th scope="col" className="py-2 pr-3 font-semibold">Updated</th><th scope="col" className="py-2"><span className="sr-only">Actions</span></th>
                </tr></thead>
                <tbody>{shown.map((p, i) => <tr key={p.id} className="border-b border-line align-top last:border-0">
                  <td className="py-3 pr-3"><div className="flex gap-3"><Media className="size-14 shrink-0 overflow-hidden rounded-lg bg-photo" src={p.images?.[0]} alt="" eager={i < 3} />
                    <span className="min-w-0"><b className="block text-ink">{p.title}</b><small className="block text-xs text-muted">{catName(p.category)} · {p.id}</small>
                      {p.status === 'published' && <a className="inline-flex min-h-6 items-center gap-1 text-xs font-semibold text-vb-link underline" href={href('/product/' + p.slug)} target="_blank" rel="noopener">View listing <ExternalLink size={12} aria-hidden="true" /></a>}</span></div></td>
                  <td className="py-3 pr-3"><span className="block text-ink">{p.shop?.name}</span><small className="text-xs text-muted">{p.shop?.city}, {p.shop?.state}</small></td>
                  <td className="whitespace-nowrap py-3 pr-3 tabular-nums">{formatCents(p.salePriceCents ?? p.priceCents)}</td>
                  <td className="py-3 pr-3"><StatusPill status={p.status} label={statusLabel(p.status)} />{p.moderationReason && p.status === 'removed' && <small className="mt-1 block max-w-[14rem] text-xs text-danger">{p.moderationReason}</small>}</td>
                  <td className="whitespace-nowrap py-3 pr-3 text-muted">{formatDate(p.updatedAt || p.createdAt)}</td>
                  <td className="py-3 text-right">{action(p)}</td>
                </tr>)}</tbody>
              </table>
            </div>
            <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0 lg:hidden">
              {shown.map((p, i) => <li key={p.id} className="rounded-xl border border-line p-3.5">
                <div className="flex gap-3"><Media className="size-16 shrink-0 overflow-hidden rounded-lg bg-photo" src={p.images?.[0]} alt="" eager={i < 3} />
                  <div className="min-w-0 flex-1"><b className="block text-ink">{p.title}</b><small className="block text-xs text-muted">{p.shop?.name} · {p.shop?.city}, {p.shop?.state}</small>
                    <p className="m-0 mt-1 text-sm tabular-nums">{formatCents(p.salePriceCents ?? p.priceCents)} · <span className="text-muted">{catName(p.category)}</span></p></div></div>
                <div className="mt-2.5 flex flex-wrap items-center gap-2"><StatusPill status={p.status} label={statusLabel(p.status)} />{p.moderationReason && p.status === 'removed' && <small className="text-xs text-danger">{p.moderationReason}</small>}</div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  {p.status === 'published' ? <a className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-vb-link underline" href={href('/product/' + p.slug)} target="_blank" rel="noopener">View listing <ExternalLink size={13} aria-hidden="true" /></a> : <span />}
                  {action(p)}
                </div>
              </li>)}
            </ul>
          </>}
        </Panel>
        {target && <ModerateDialog {...target} onClose={() => setTarget(null)} onDone={(msg) => { setTarget(null); announce(msg); res.reload() }} />}
      </>
    }}</Async>
  </div>
}

export function ModerateDialog({ p, status, onClose, onDone }: { p: any; status: 'removed' | 'published'; onClose: () => void; onDone: (msg: string) => void }) {
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<any>(null)
  const removing = status === 'removed'
  const errs = fieldErrors(error)
  const confirm = async () => {
    if (removing && !reason) return setError({ message: 'Choose a reason the seller will see.', details: [{ field: 'reason', message: 'Choose a reason the seller will see' }] })
    setBusy(true); setError(null)
    try { await api.admin.moderateProduct(p.id, { status, reason }); onDone(removing ? `“${p.title}” was removed and the seller was emailed.` : `“${p.title}” is published again.`) }
    catch (e) { setError(e); setBusy(false) }
  }
  return <ConfirmDialog title={removing ? `Remove “${p.title}”?` : `Restore “${p.title}”?`} onClose={onClose}
    actions={<><button type="button" className="vbx-btn-outline min-h-12" onClick={onClose} data-autofocus>Cancel</button>
      <button type="button" disabled={busy} onClick={confirm} className={removing ? 'vbx-btn border-danger bg-danger hover:border-danger hover:bg-[#951c2c]' : 'vbx-btn'}>{busy ? 'Saving…' : removing ? 'Remove listing' : 'Restore listing'}</button></>}>
    <div className="flex gap-3 rounded-xl border border-line p-2.5">
      <Media className="size-20 shrink-0 overflow-hidden rounded-lg bg-photo" src={p.images?.[0]} alt={p.title} />
      <span className="min-w-0 text-sm"><b className="block text-ink">{p.title}</b><span className="block text-muted">{p.shop?.name}</span><span className="block tabular-nums text-muted">{formatCents(p.salePriceCents ?? p.priceCents)}</span></span>
    </div>
    <p className="m-0 mt-3">{removing ? 'The listing is hidden from buyers right away and the seller is emailed the reason.' : 'The listing becomes visible in the marketplace again.'}</p>
    {removing && <>
      <label htmlFor="moderate-reason" className="mt-3 block text-sm font-semibold text-ink">Reason (required)</label>
      <select id="moderate-reason" value={reason} onChange={(e) => { setReason(e.target.value); setError(null) }} aria-invalid={!!errs.reason || undefined} aria-describedby={errs.reason ? 'moderate-reason-err' : undefined} className={inputClass + ' mt-1.5'}>
        <option value="">Choose a reason</option>{REASONS.map((r) => <option key={r}>{r}</option>)}
      </select>
      {errs.reason && <small id="moderate-reason-err" role="alert" className="mt-1 block text-xs font-semibold text-danger">{errs.reason}</small>}
    </>}
    {error && !errs.reason && <div className="mt-3"><FormAlert error={error} /></div>}
  </ConfirmDialog>
}
