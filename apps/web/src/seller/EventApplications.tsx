'use client'
// My Shop Dashboard › My Applications. The seller's own booth applications (GET /api/events/my-applications) and
// withdrawing one while it is still pending (PATCH /api/events/my-applications/:id).
import { useState } from 'react'
import { ClipboardList, Tent } from 'lucide-react'
import { api } from '../api'
import { useResource } from '../lib/useResource'
import { Async, EmptyState, FormAlert } from '../components/ui'
import { ConfirmModal } from '../dashboard/DashboardShell'
import { href, useRoute } from '../lib/router'
import { APPLICATION_STATUS_LABEL, WITHDRAW_CONFLICTS, canWithdraw, conflictMessage, type MyApplication } from '../lib/eventBazaar'
import { PageHeader, Panel, StatusPill } from './ui'

export function SellerEventApplications() {
  const { params } = useRoute()
  const res = useResource<MyApplication[]>(() => api.events.myApplications(), [])
  const [withdrawing, setWithdrawing] = useState<MyApplication | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<any>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const withdraw = async () => {
    if (!withdrawing || busy) return
    setBusy(true); setError(null); setNotice(null)
    try {
      await api.events.withdrawApplication(withdrawing.id)
      setWithdrawing(null); setNotice('Your application was withdrawn.')
      await res.reload()
    } catch (err: any) {
      const message = conflictMessage(err, WITHDRAW_CONFLICTS)
      setWithdrawing(null)
      if (message) { setNotice(message); await res.reload() } else setError(err)
    } finally { setBusy(false) }
  }

  return <div className="flex flex-col gap-5">
    <PageHeader title="My Applications" description="Every booth application you have sent, and what the organizer decided."
      actions={<a className="vbx-btn-outline" href={href('/studio/events')}>Apply for a Booth</a>} />
    {params.get('applied') === '1' && <div role="status" className="rounded-xl bg-vb-wash px-4 py-3 text-sm text-[#114BAB]">Your application was sent. The organizer will decide and you will see the result here.</div>}
    {notice && <div role="status" className="rounded-xl bg-warn-wash px-4 py-3 text-sm text-warn">{notice}</div>}
    {error && <FormAlert error={error} />}
    <Async resource={res} skeleton={{ variant: 'list', count: 3 }}>{(list) => list.length
      ? <Panel title={`${list.length} ${list.length === 1 ? 'application' : 'applications'}`}>
        <ul className="m-0 list-none p-0">{list.map((a) => <ApplicationRow key={a.id} application={a} onWithdraw={() => { setNotice(null); setError(null); setWithdrawing(a) }} />)}</ul>
      </Panel>
      : <EmptyState compact icon={ClipboardList} title="No applications yet"
        body="Find an Event Bazaar event and tell the organizer what you would bring." cta={{ label: 'Apply for a Booth', href: '/studio/events' }} />}
    </Async>
    {withdrawing && <ConfirmModal title="Withdraw this application?"
      detail={`The organizer will see that you withdrew from ${withdrawing.eventName || 'this event'}. You can apply again while applications are open.`}
      confirmLabel={busy ? 'Withdrawing…' : 'Withdraw application'} danger confirmDisabled={busy} cancelDisabled={busy}
      onConfirm={withdraw} onClose={() => !busy && setWithdrawing(null)} />}
  </div>
}

function ApplicationRow({ application, onWithdraw }: { application: MyApplication; onWithdraw: () => void }) {
  const status = String(application.status)
  return <li className="flex flex-col gap-2 border-b border-line py-3.5 last:border-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
    <div className="min-w-0">
      {application.eventSlug
        ? <a className="font-semibold text-ink no-underline hover:underline" href={href('/studio/events/' + application.eventSlug)}>{application.eventName || 'Event'}</a>
        : <span className="font-semibold text-ink">{application.eventName || 'Event'}</span>}
      {/* No date here: GET /api/events/my-applications carries eventStartsAt but not the event's timeZone, and an
          evening event shown in another zone lands on the wrong day. The event page has the dates. */}
      <p className="m-0 mt-1 text-sm text-muted">{application.sellsDescription}</p>
      {status === 'accepted' && application.boothCode && <p className="m-0 mt-1.5 inline-flex items-center gap-1.5 text-sm font-semibold text-success"><Tent size={14} aria-hidden="true" />Your booth: {application.boothCode}</p>}
      {application.statusReason && <p className="m-0 mt-1.5 text-sm text-muted">Organizer’s note: {application.statusReason}</p>}
    </div>
    <div className="flex shrink-0 items-center gap-2.5">
      <StatusPill status={status} label={APPLICATION_STATUS_LABEL[status] || status} />
      {canWithdraw(application) && <button type="button" className="vbx-btn-outline" onClick={onWithdraw}>Withdraw</button>}
    </div>
  </li>
}
