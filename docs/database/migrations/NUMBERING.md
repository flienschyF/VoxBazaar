# Migration numbering register

**Rule (owner-approved 2026-11-30):** a proposal or plan never reserves a migration number. The DB team assigns the **next free number when the
migration PR is opened**, writes it here in the same PR, and renumbers (file name, `manifest.json`, rollback draft, tests)
if another migration merges first. `apps/api/db/migrations/manifest.json` on `main` is the source of truth for what is taken.

## Taken (on `main`)

| Number | Migration | Applied to the development project |
| --- | --- | --- |
| 0001–0007 | baseline, payment safety, indexes, runtime privileges, status integrity, order items, financial integrity | 2026-11-25 (H6) |
| 0008–0013 | staff identity, session lineage + auth hardening, direct auth writes, password-reset cutover, Connect operations, staff MFA lock | 0008–0009 H6, 0010–0013 H9 |
| 0014 | `0014_audit_log_email_privacy` | 2026-11-25 (H9) |
| 0015–0016 | `0015_event_organizers_and_events`, `0016_event_applications_and_booths` (Event Bazaar; assigned when the migration PR opened, 2026-11-30) | not applied (target mid/late January 2027) |

## Planned work that will need a number (none assigned)

Listed in the order the DB team expects them; the order changes if priorities do.

| Work | Plan | Number written in the plan | Status |
| --- | --- | --- | --- |
| Read-only backup role grants (`vb_backup`) | `docs/database/DEV_BACKUP_PLAN.md` | "0015" | waiting for the owner's decision on `vb_backup` |
| Stripe Tax | `docs/STRIPE_TAX_INTEGRATION_PLAN.md` | "0015" | plan only |
| Shippo shipping | `docs/SHIPPO_INTEGRATION_PLAN.md` | "0014" (outdated: 0014 is taken) | plan only |

The numbers written in those plans are **not** reservations. With Event Bazaar holding 0015–0016, the next free number is 0017.
