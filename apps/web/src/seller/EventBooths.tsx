'use client'
// My Shop Dashboard › Apply for a Booth. Lists published Event Bazaar events (GET /api/events) and shows one event
// with its application form (GET /api/events/:slug, POST /api/events/:slug/applications).
// Events in v1 are free, so nothing on this page is a price or a fee, and every count comes from the API.
import { useState } from 'react'
import { CalendarDays, MapPin, Store, Tent } from 'lucide-react'
import { api } from '../api'
import { useResource, fieldErrors } from '../lib/useResource'
import { Async, EmptyState, FormAlert } from '../components/ui'
import { href, navigate, useRoute } from '../lib/router'
import {
  APPLY_CONFLICTS, MAX_SELLS_DESCRIPTION, boothSpotsLabel, boothSpotsLeft, canApply, conflictMessage,
  eventDateRange, eventPlace, type EventListItem,
} from '../lib/eventBazaar'
import { useSession } from '../state/session'
import { Field, PageHeader, Panel, StatusPill, inputClass } from './ui'

const WHEN_TABS = [
  { key: 'all', label: 'All events' },
  { key: 'now', label: 'Happening now' },
  { key: 'soon', label: 'Coming soon' },
] as const

const spotsTone = (event: EventListItem) => {
  const left = boothSpotsLeft(event)
  return left === 0 ? 'sold_out' : left != null && left <= 3 ? 'low_stock' : 'in_stock'
}

export function SellerEventBooths() {
  const { params } = useRoute()
  const when = WHEN_TABS.some((t) => t.key === params.get('when')) ? params.get('when')! : 'all'
  const res = useResource<{ items: EventListItem[]; total: number }>(() => api.events.list({ when }), [when])
  return <div className="flex flex-col gap-5">
    <PageHeader title="Apply for a Booth"
      description="Event Bazaar brings makers together in person. Pick an event, tell the organizer what you would bring, and they decide who gets a booth. Taking part is free." />
    <div className="flex flex-wrap gap-2" role="group" aria-label="Which events to show">
      {WHEN_TABS.map((t) => <button key={t.key} type="button" className="vbx-chip" aria-pressed={when === t.key}
        onClick={() => navigate(t.key === 'all' ? '/studio/events' : `/studio/events?when=${t.key}`)}>{t.label}</button>)}
    </div>
    <Async resource={res} skeleton={{ variant: 'list', count: 4 }}>{(data) => data.items.length
      ? <Panel title={`${data.total} ${data.total === 1 ? 'event' : 'events'}`}>
        <ul className="m-0 list-none p-0">{data.items.map((event) => <li key={event.id} className="flex min-h-16 flex-col gap-2 border-b border-line py-3.5 last:border-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <a className="font-semibold text-ink no-underline hover:underline" href={href('/studio/events/' + event.slug)}>{event.name}</a>
            <p className="m-0 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              <span className="inline-flex items-center gap-1.5"><CalendarDays size={14} aria-hidden="true" />{eventDateRange(event.startsAt, event.endsAt, event.timeZone)}</span>
              <span className="inline-flex items-center gap-1.5"><MapPin size={14} aria-hidden="true" />{eventPlace(event)}</span>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            <StatusPill status={spotsTone(event)} label={boothSpotsLabel(event)} />
            <a className="vbx-btn-outline" href={href('/studio/events/' + event.slug)}>View</a>
          </div>
        </li>)}</ul>
      </Panel>
      : <EmptyState compact icon={Tent} title="No events to apply for yet"
        body={when === 'all' ? 'When an organizer publishes an Event Bazaar event, it appears here.' : 'Nothing in this view right now. Try All events.'} />}
    </Async>
  </div>
}

export function SellerEventDetail({ slug }: { slug: string }) {
  const res = useResource<{ event: EventListItem; tenants: any[] }>(() => api.events.event(slug), [slug])
  return <div className="flex flex-col gap-5">
    <PageHeader title={res.data?.event?.name || 'Event'} description={<a className="text-sm font-semibold text-vb-link no-underline hover:underline" href={href('/studio/events')}>← All events</a>} />
    <Async resource={res} skeleton={{ variant: 'list', count: 3 }} errorTitle="This event isn’t available">
      {(data) => <EventView slug={slug} event={data.event} tenants={data.tenants || []} onChanged={res.reload} />}
    </Async>
  </div>
}

function EventView({ slug, event, tenants, onChanged }: { slug: string; event: EventListItem; tenants: any[]; onChanged: () => void }) {
  const open = canApply(event)
  return <>
    <Panel title="The event">
      <dl className="m-0 grid gap-3 sm:grid-cols-2">
        <Detail label="Dates" value={eventDateRange(event.startsAt, event.endsAt, event.timeZone)} icon={CalendarDays} />
        <Detail label="Where" value={[event.venueName, eventPlace(event)].filter(Boolean).join(' · ')} icon={MapPin} />
        <Detail label="Booths" value={boothSpotsLabel(event)} icon={Tent} />
        {event.organizer?.publicName && <Detail label="Organizer" value={event.organizer.publicName} icon={Store} />}
      </dl>
      {event.description && <p className="m-0 mt-4 whitespace-pre-line text-[15px] leading-relaxed text-ink">{event.description}</p>}
      {event.venueAddress && <p className="m-0 mt-3 text-sm text-muted">{event.venueAddress}</p>}
    </Panel>

    {open
      ? <ApplyForm slug={slug} onConflict={onChanged} />
      : <Panel title="Applications"><p className="m-0 text-[15px] text-muted">
        {boothSpotsLeft(event) === 0 ? 'Every booth at this event has been taken.' : 'This event is not taking applications right now.'}
        {' '}You can still see your own applications under <a className="font-semibold text-vb-link no-underline hover:underline" href={href('/studio/applications')}>My Applications</a>.
      </p></Panel>}

    {tenants.length > 0 && <Panel title="Makers at this event">
      <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2">{tenants.map((t: any) => <li key={t.boothCode} className="rounded-xl bg-canvas px-3.5 py-3">
        <p className="m-0 text-sm font-semibold text-ink">Booth {t.boothCode}{t.shopName ? ' · ' : ''}
          {t.shopName && (t.shopSlug ? <a className="font-semibold text-vb-link no-underline hover:underline" href={href('/shop/' + t.shopSlug)}>{t.shopName}</a> : t.shopName)}</p>
        {t.sellsDescription && <p className="m-0 mt-1 text-sm text-muted">{t.sellsDescription}</p>}
      </li>)}</ul>
    </Panel>}
  </>
}

function Detail({ label, value, icon: Icon }: { label: string; value: string; icon: any }) {
  return <div className="min-w-0">
    <dt className="m-0 text-xs font-semibold uppercase tracking-[.06em] text-muted">{label}</dt>
    <dd className="m-0 mt-1 flex items-start gap-2 text-[15px] text-ink"><Icon size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-vb-blue" /><span>{value}</span></dd>
  </div>
}

function ApplyForm({ slug, onConflict }: { slug: string; onConflict: () => void }) {
  const { user } = useSession()
  const [sells, setSells] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<any>(null)
  const [conflict, setConflict] = useState<string | null>(null)
  const errs: Record<string, string> = error?.status === 422 ? fieldErrors(error) : {}

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true); setError(null); setConflict(null)
    try {
      await api.events.apply(slug, { sellsDescription: sells.trim(), ...(user?.shopId ? { shopId: user.shopId } : {}) })
      navigate('/studio/applications?applied=1')
    } catch (err: any) {
      const message = conflictMessage(err, APPLY_CONFLICTS)
      if (message) { setConflict(message); onConflict() } else setError(err)
    } finally { setBusy(false) }
  }

  return <Panel title="Apply for a booth" id="apply">
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <div id="apply-alert">
        {conflict && <div role="alert" className="rounded-xl bg-warn-wash px-4 py-3 text-sm leading-relaxed text-warn">{conflict}</div>}
        {/* 422 messages that belong to no visible field (for example shopId) still have to be readable. */}
        {error && (error.status !== 422 || !errs.sellsDescription) && <FormAlert error={error} />}
      </div>
      <Field label="What would you bring to this event?" error={errs.sellsDescription}
        hint={`The organizer reads this when they decide. Up to ${MAX_SELLS_DESCRIPTION} characters.`}>
        {({ id, describedBy, invalid }) => <textarea id={id} aria-describedby={describedBy} aria-invalid={invalid}
          className={inputClass + ' min-h-28 resize-y py-3 leading-relaxed'} rows={4} maxLength={MAX_SELLS_DESCRIPTION}
          value={sells} onChange={(e) => setSells(e.target.value)} placeholder="Hand-thrown mugs and small planters, plus a make-your-own glaze demo." />}
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="vb-button" disabled={busy}>{busy ? 'Sending…' : 'Send application'}</button>
        <span className="text-sm text-muted">Taking part is free. The organizer decides who gets a booth.</span>
      </div>
    </form>
  </Panel>
}
