'use client'
// Shared building blocks for My Shop Dashboard pages (Overview, Products, Orders).
import { useId, type ReactNode } from 'react'
import { statusLabel } from '../components/ui'
import { config } from '../config'

// Without a Stripe key the API records payouts as active without a real account (development fallback).
export const paymentsEnabled = !!config.stripePublishableKey
/** Payout status wording that never implies a real Stripe connection where payments aren't enabled. */
export const payoutStatusLabel = (status?: string | null) => status === 'active' && !paymentsEnabled ? 'Active (test environment)' : status === 'onboarding' ? 'Setup in progress' : statusLabel(status || 'not_connected')

const TONE: Record<string, string> = {
  paid: 'bg-success-wash text-success', resolved: 'bg-success-wash text-success', requires_payment: 'bg-warn-wash text-warn', open: 'bg-warn-wash text-warn', failed: 'bg-danger-wash text-danger',
  approved: 'bg-success-wash text-success', accepted: 'bg-success-wash text-success', verified: 'bg-success-wash text-success', active: 'bg-success-wash text-success', delivered: 'bg-success-wash text-success', picked_up: 'bg-success-wash text-success', published: 'bg-success-wash text-success', in_stock: 'bg-success-wash text-success',
  pending: 'bg-warn-wash text-warn', submitted: 'bg-warn-wash text-warn', not_started: 'bg-warn-wash text-warn', not_connected: 'bg-warn-wash text-warn', partially_refunded: 'bg-warn-wash text-warn', low_stock: 'bg-warn-wash text-warn',
  awaiting_shipment: 'bg-vb-wash text-[#114BAB]', preparing_pickup: 'bg-vb-wash text-[#114BAB]', ready_for_pickup: 'bg-vb-wash text-[#114BAB]', shipped: 'bg-vb-wash text-[#114BAB]', made_to_order: 'bg-vb-wash text-[#114BAB]',
  rejected: 'bg-danger-wash text-danger', suspended: 'bg-danger-wash text-danger', cancelled: 'bg-danger-wash text-danger', refunded: 'bg-danger-wash text-danger', removed: 'bg-danger-wash text-danger', sold_out: 'bg-danger-wash text-danger',
}

export function StatusPill({ status, label }: { status?: string | null; label?: ReactNode }) {
  const s = status || 'not_started'
  return <span className={'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ' + (TONE[s] || 'bg-[#ECEFF3] text-muted')}>
    <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{label || statusLabel(s)}
  </span>
}

export function Panel({ title, action, children, className = '', id }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return <section id={id} className={'rounded-2xl border border-line bg-white p-4 md:p-5 ' + className}>
    {(title || action) && <div className="mb-3 flex min-h-11 items-center justify-between gap-3">
      {title && <h2 className="m-0 font-sans text-[16px] font-semibold tracking-normal text-ink">{title}</h2>}{action}
    </div>}
    {children}
  </section>
}

export function PageHeader({ title, description, actions, meta, overline = 'My Shop Dashboard' }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; meta?: ReactNode; overline?: ReactNode }) {
  return <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
    <div className="min-w-0">
      <p className="m-0 mb-1.5 text-[11px] font-bold uppercase tracking-[.13em] text-vb-blue">{overline}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><h1 className="m-0 font-sans text-[26px] font-bold leading-tight tracking-[-.02em] text-ink md:text-[30px]">{title}</h1>{meta}</div>
      {description && <p className="m-0 mt-1.5 max-w-[46rem] text-sm leading-relaxed text-muted">{description}</p>}
    </div>
    {actions && <div className="flex flex-wrap gap-2 md:shrink-0">{actions}</div>}
  </div>
}

export const inputClass = 'h-12 w-full rounded-xl border border-outline bg-white px-3.5 text-[16px] text-ink aria-[invalid=true]:border-danger md:text-[15px]'

/** Label, optional hint and API error message, wired to the control with ids. */
export function Field({ label, hint, error, children, className = '' }: { label: ReactNode; hint?: ReactNode; error?: string; children: (ids: { id: string; describedBy?: string; invalid: boolean }) => ReactNode; className?: string }) {
  const id = useId()
  const describedBy = [hint && id + '-hint', error && id + '-err'].filter(Boolean).join(' ') || undefined
  return <div className={'flex min-w-0 flex-col gap-1.5 ' + className}>
    <label htmlFor={id} className="text-sm font-semibold text-ink">{label}</label>
    {children({ id, describedBy, invalid: !!error })}
    {hint && <small id={id + '-hint'} className="text-xs leading-relaxed text-muted">{hint}</small>}
    {error && <small id={id + '-err'} role="alert" className="text-xs font-semibold text-danger">{error}</small>}
  </div>
}

/** Dollar input: the seller types dollars; the form converts to integer cents for the API. */
export function MoneyInput({ id, value, onChange, placeholder, describedBy, invalid }: { id: string; value: string; onChange: (v: string) => void; placeholder?: string; describedBy?: string; invalid?: boolean }) {
  return <div className={'flex h-12 items-center rounded-xl border bg-white focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-vb-blue ' + (invalid ? 'border-danger' : 'border-outline')}>
    <span aria-hidden="true" className="pl-3.5 pr-1 text-[15px] text-muted">$</span>
    <input id={id} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-describedby={describedBy} aria-invalid={invalid || undefined}
      className="h-full min-w-0 flex-1 rounded-xl border-0 bg-transparent pr-3.5 text-[16px] text-ink outline-none md:text-[15px]" />
  </div>
}

export function CheckRow({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode }) {
  return <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-line bg-white px-3.5 py-3 hover:border-outline">
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-[18px] shrink-0 accent-vb-blue" />
    <span className="min-w-0"><b className="block text-sm font-semibold text-ink">{label}</b>{hint && <small className="block text-xs leading-relaxed text-muted">{hint}</small>}</span>
  </label>
}

/** Inventory label shared by the products list and the editor preview. Threshold matches the API's low-stock rule (3 or fewer). */
export function inventoryOf(p: { stock?: number | null; variants?: any; madeToOrder?: boolean }) {
  const opts: any[] = p.variants?.options || []
  const perOption = opts.some((o) => o.stock != null && o.stock !== '')
  const total = perOption ? opts.reduce((a, o) => a + (Number(o.stock) || 0), 0) : p.stock
  if (p.madeToOrder || total == null) return { key: 'made_to_order', label: 'Made to order', total: null as number | null, perOption }
  if (total === 0) return { key: 'sold_out', label: 'Sold out', total, perOption }
  if (total <= 3) return { key: 'low_stock', label: `Low stock · ${total} left`, total, perOption }
  return { key: 'in_stock', label: perOption ? `${total} in stock across options` : `${total} in stock`, total, perOption }
}
