# Event Bazaar: database migration plan (plan only)

**Status:** plan, 2026-11-30. Nothing is written as SQL yet, nothing is applied. Design source:
`docs/proposals/EVENT_BAZAAR.md` §3, with the DB team's review comments on PR #108. Next free migration numbers are
assigned when the PR opens (`docs/database/migrations/NUMBERING.md`); written here as **E1** and **E2**.

## 1. Two migrations

| | Contents | Why separate |
| --- | --- | --- |
| **E1** `…_event_organizers_and_events` | `event_organizers` (+ history), `events` (+ history), transition and history triggers, venue rule trigger, time-zone validation, indexes, grants | Organizer applications and event pages can ship and be tested first |
| **E2** `…_event_applications_and_booths` | `event_tenant_applications` (+ history), `event_booths` (+ history), open-applications check, booth ↔ application rules, cascades from E1's event cancellation, capacity, indexes, grants | Booth logic is the riskiest part (races, cascades); reviewed on its own |

Both: additive only (no change to existing tables except a grant), one transaction each under `SET LOCAL ROLE vb_owner`,
manifest SHA-256, rollback draft in `docs/database/rollback/`, and they pass `migration-sql-policy.ts` (no backslashes,
no `IMMUTABLE`, none of the refused words in function bodies, `SECURITY DEFINER` only for the history writers, each with a
fixed `search_path`).

## 2. Owner decisions (2026-11-30) and how the drafts implement them

| # | Decision | In the drafts |
| --- | --- | --- |
| 1 | Events: draft→published (organizer); published→draft (admin only, reason); draft/published→cancelled (organizer or admin, reason); published→completed (automatic after end, or organizer); cancelled and completed terminal; cancelling releases all booths | `events_guard` (pairs checked with `vbx.actor_type`), `events_release_booths`; a terminal event refuses every change |
| 2 | Re-applying as a NEW row after rejection or withdrawal; at most one active (pending/accepted) and at most 3 applications per tenant per event | partial unique index on `(event_id, applicant_user_id) WHERE status IN ('pending','accepted')`; count check in `event_tenant_applications_guard` |
| 3 | `actor_type` adds `organizer` and `tenant` | history checks = existing values + `organizer`, `tenant`; the actor is mandatory (no `unattributed` fallback) |
| 4 | Capacity is a hard limit; NULL = unlimited | accepted applications and assigned booths each ≤ `capacity_booths`, counted under `SELECT … FOR UPDATE` on the event row |
| 5 | Organizers: any active member, approved by Marketplace Admin, no shop needed | `event_organizers_guard`: active member, `pending` on insert, staff decides |
| 6 | No accept/reject mails in v1 | no `mail_outbox` change |

**Confirmed by the owner (2026-11-30, 17:08):** organizer re-application on the same row (`rejected → pending`);
`completed` refused before `ends_at` for everyone (stopping early = `cancelled` with a reason); a tenant cancels an accepted
application without a reason, organizer and staff need one, booths released and recorded; every booth belongs to an
application in v1 (an empty booth map is later); `vbx.actor` for organizer and tenant actions, **on condition that only the
API sets it, from the authenticated session, per transaction (`set_config(..., true)`), never from request input, and the
database checks that the actor exists and holds the role**: implemented as `voxbazaar.event_actor_valid(kind, who)`
(organizer/tenant: an active member; staff: an active `admin` with a `staff_role`; system: a named job `system:<name>`),
called by every guard.

## 2a. Migrations and verification

- **0015** `0015_event_organizers_and_events.sql`, **0016** `0016_event_applications_and_booths.sql` (numbers assigned when
  the migration PR opened), manifest entries, reverse scripts `docs/database/rollback/0016…`, `0015…` (refused while event
  data exists).
- Real-database checks: `apps/api/test/event-bazaar.integration.ts`, run by `docs/database/audit/tools/verify-event-bazaar.sh`
  (disposable cluster, all migrations through `build-local-replica.sh`, checks as `vb_app`). 75 checks.
- History: the E1/E2 drafts passed 70/70 on PostgreSQL 17.11 (WSL, commit 511b8be) and 16.15 before numbering.

## 3. Privileges (`vb_app`, following 0004)

| Table | SELECT | INSERT | UPDATE (columns) | DELETE |
| --- | --- | --- | --- | --- |
| `event_organizers` | yes | yes | `public_name, contact_email, city, state, description, status, status_reason` | no |
| `events` | yes | yes | `name, description, starts_at, ends_at, time_zone, city, state, venue_name, venue_address, public_venue_confirmed_at, public_venue_confirmed_by, status, status_reason, applications_open, applications_close_at, capacity_booths, slug` (slug: trigger allows it only in `draft`) | no |
| `event_tenant_applications` | yes | yes | `sells_description, shop_id, status, status_reason` | no |
| `event_booths` | yes | yes | `booth_code, sells_description, status` | no |
| every `…_history` | yes | no | no | no |

Never updatable by `vb_app`: ids, `user_id`, `organizer_id`, `event_id`, `applicant_user_id`, `application_id`,
`created_at`, `decided_at`, `reviewed_at`, `assigned_at`, `released_at` (set by triggers). `vb_mailer` and `anon`,
`authenticated`, `service_role` get nothing. PUBLIC `EXECUTE` revoked on every new function (H9 check stays 0).

## 4. Local tests (PostgreSQL 17.11, disposable cluster, before any PR is marked ready)

Added to `apps/api/test/postgres-isolated.test.ts` style suites and `migration-policy`:

1. Every allowed transition succeeds and writes exactly one history row with the actor; every other pair fails with
   `VBX_INVALID_TRANSITION` and writes nothing. Missing actor fails.
2. `vb_app` cannot update an ownership column, cannot write any history table, cannot delete anything.
3. Venue rule: address without name, address without confirmation, confirmation without address, address change without a
   new confirmation: all refused. Admin unpublish (`published→draft`) only with `actor_type = staff` and a reason.
4. Applications: refused when the event is draft/closed/past close date; two concurrent applications by one member → one row.
5. Booths: booth for an application of another event refused (composite FK); booth for a non-accepted application refused;
   two concurrent assignments of the same code → one; released code reusable; capacity race (if hard) never exceeds.
6. Cascades: cancelling an accepted application or an event releases its booths in the same transaction.
7. Isolation queries: the organizer-scoped queries the API will use return 0 rows for another organizer's event (documented
   query shapes for the API team; the DB cannot see which organizer is calling, so the filter stays in the API, rule 8).
8. Time zone: unknown IANA name refused; DST example stored and displayed correctly.
9. Hosted-compatibility, rollback (E2 then E1, then 0014 state verified), privilege baseline diff, `outbox_health` unchanged.

## 5. Rollout

Detailed plan with steps, checks, rollback and the approvals list: `docs/database/migrations/SUPABASE_DEV_ROLLOUT_0015_0016.md`.

Same staged process as 2026-11-25: digest review, `apply-hosted.ts --to <E1>`, checks, then `--to <E2>`, each with the
owner's written approval; `vb_migrator` re-enabled only for the session and set back to `NOLOGIN` afterwards. No operator
steps needed (no data prerequisites). The ADMIN/TEMP trust policy must be valid at that time (expires 2026-12-06 unless
renewed).

## 6. Timeline (target mid/late January 2027)

| When | What |
| --- | --- |
| After the owner answers §2 | Draft SQL E1 + tests on a local PG17 cluster, draft PR |
| +1 week | E2 + race/cascade tests, draft PR |
| API/web build starts | Migrations merged (owner approval) so the API team can develop against a local replica |
| Before launch | Development rollout E1 → E2, then production when it exists |
