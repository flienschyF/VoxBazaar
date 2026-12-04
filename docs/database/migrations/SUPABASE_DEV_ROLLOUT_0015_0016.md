# Supabase development rollout: Event Bazaar migrations 0015–0016 (plan only)

**Status:** plan, reviewed by the owner on 2026-12-04 (decisions recorded below). Nothing here has been executed. Target window: January 2027, together
with the Event Bazaar API (#118).
**Same process as H1–H9** (`SUPABASE_DEV_ROLLOUT.md`, evidence in `../SUPABASE_DEV_ROLLOUT_EVIDENCE.md`):
- Every hosted step needs the owner's **written approval on the day**. The approval names the step and the commit, digest
  or script SHA-256.
- The owner is on the call.
- Any unexpected result stops the rollout until the owner has seen it.
- No project reference, host, password, key or row data appears in Git, chat or logs. Counts and booleans go to the
  operator's private evidence store, one file per step, with the reference and host masked.
- Hosted credentials are on the laptop only for the rollout session. No local test cluster, demo or other work runs at
  the same time.

## 1. Before the day (no hosted access)

| # | Prerequisite | Who | Check |
| --- | --- | --- | --- |
| P1 | #115 and #118 merged to `main` (owner approval), CI green, **only after P6a** (Railway auto-deploy paused). The executor, the manifest and the reverse scripts are taken from that `main` commit only | owner | commit SHA recorded |
| P2 | **ADMIN/TEMP trust policy renewed** (`policies/dev-admin-temp-acceptance.json`). Owner decision 2026-12-04: the current record is left to expire on 2026-12-06T13:47:30Z; a renewal PR is prepared around mid-December with a **short validity, until one week after the rollout day**. The executor refuses with `TRUST_POLICY_NOT_ACTIVE` if it is not current on the day | DB team PR, owner | `expiresAt` = rollout day + 7 days |
| P3 | Local rehearsal on a disposable PostgreSQL 17.11 cluster from the P1 commit: `verify-event-bazaar.sh` (SQL 75 + API 31), the staged executor rehearsal (`--to 0015`, then the rest), the checks in §3, and the reverse scripts 0016 → 0015 back to the 0014 state | DB team (no approval needed; recorded in the private evidence store) | all pass; after the reverse scripts the checks equal the 0014 state |
| P4 | Backup tooling ready on the operator laptop (§2): `pg_dump` 17 built **with OpenSSL** (`pg_config --configure` shows `--with-openssl`), and **`age`** (owner decision 2026-12-04) with the owner's **public** key. The private key stays with the owner, in the password manager; the operator never holds it | DB team, owner provides the public key | `age --version`; recipient key recorded |
| P5 | Review digest (H5 procedure, offline): `bun db/migrate-hosted.ts --dry-run --target-review-file <private review JSON>` at the P1 commit. It covers 16 migrations, so it differs from `6b7790df…0276` | DB team computes, **owner approves the digest** | digest recorded |
| P6 | The Event Bazaar API must **not** run against the development database before 0015–0016 are applied: its routes would answer 500 without the tables. Railway deploys `main` automatically, so: **P6a** pause Railway auto-deploy for the API service **before** #118 is merged (P1); **P6b** turn it back on only **after S8** (S9). Between P1 and S9 the running API stays on the commit before the merge | owner (Railway) | auto-deploy shown as paused; deployed commit = the one before the merge |
| P7 | Reverse scripts `0016_….down.sql.draft.txt` and `0015_….down.sql.draft.txt` at the P1 commit: SHA-256 printed and **approved in advance** as the rollback scripts, like `h1-cleanup.sql` | DB team, owner | SHA-256 recorded |

## 2. Backup before the rollout

The scheduled `vb_backup` job from `DEV_BACKUP_PLAN.md` is not set up (that decision is still open). This rollout uses
the plan's **one-off manual dump**, taken as `postgres` with the owner present:

```bash
pg_dump "host=<pooler> port=5432 dbname=postgres user=postgres.<ref> sslmode=verify-full sslrootcert=<CA file>" \
  --schema=voxbazaar --format=custom --file=<private dir>/dev-pre-0015.dump        # password typed at the prompt
pg_restore --list <private dir>/dev-pre-0015.dump | grep -c 'TABLE DATA voxbazaar'  # quick validity check: 27
age -r <owner's age public key> -o <private dir>/dev-pre-0015.dump.age <private dir>/dev-pre-0015.dump
shred -u <private dir>/dev-pre-0015.dump                                           # the plain dump never stays
sha256sum <private dir>/dev-pre-0015.dump.age
```

- **The quick validity check runs on the plain dump, before encryption,** because only the owner can decrypt. The
  listing must show 27 `TABLE DATA` entries for `voxbazaar`, including `schema_migrations`. If it does not, stop.
- **Full restore test:** after the session, with the hosted credentials removed, follow `DEV_BACKUP_PLAN.md` §4 on a
  disposable PostgreSQL 17.11 cluster. The owner decrypts with the private key, or is present while it is used. Row
  counts must equal the S1 counts.
- **Recorded:** size, SHA-256, `pg_restore --list` entry count. Never the content.

## 3. Read-only checks

`docs/database/audit/tools/event-rollout-checks.sql` runs the checks:

- as `postgres`;
- inside `BEGIN TRANSACTION READ ONLY … ROLLBACK`;
- with `statement_timeout` 30 s;
- output limited to counts and booleans.

Command: `psql -X -v ON_ERROR_STOP=1 -q -At -F ' = ' -f event-rollout-checks.sql`

**Expected values.** Verified locally on 2026-12-04 by applying 0015–0016, then the reverse scripts 0016 → 0015. A
"+n" means the count relative to the S1 baseline. Absolute function counts on Supabase are compared with S1, not with
the local cluster.

| Key | S1 before (0014) | after 0015 | after 0016 |
| --- | --- | --- | --- |
| `migrations_applied` / `migrations_last` | 14 / 0014 | 15 / 0015 | 16 / 0016 |
| `tables_voxbazaar` | 27 | 31 | 35 |
| `tables_event` | 0 | 4 | 8 |
| `functions_voxbazaar` | baseline | +5 | +11 |
| `functions_public_execute` | 0 | 0 | 0 |
| `triggers_event_tables` | 0 | 4 | 10 |
| `vb_migrator_can_login` | false | true (during S4–S6) | false after S7 |
| `sessions_vb_migrator` | 0 | — | 0 after S7 |
| `supabase_roles_with_schema_usage` | 0 | 0 | 0 |
| `active_super_admins_with_mfa` | 1 | 1 | 1 |
| `vb_app_can_delete_event_tables` | absent | false | false |
| `vb_app_can_write_event_history` | absent | false | false |
| `vb_mailer_or_supabase_roles_on_event_tables` | absent | false | false |
| `vb_app_can_change_event_owner_columns` | absent | false | false |
| `rows <existing table>` | baseline | = baseline* | = baseline* |
| `rows <event table>` | — | 0 | 0 |

\* The migrations do not touch existing rows. A difference can only come from the app writing during the session, so
the API should be idle (no demo, no `demo:populate`) during S1–S8.

**Stop in S1 if any of these is true:** migrations ≠ 14, any event table exists, `vb_migrator` can log in or has a
session, the PUBLIC count ≠ 0, or there is no active Super Admin with a second factor. The Super Admin is needed later
as the staff actor in `event_actor_valid`.

## 4. Steps on the day

| Step | What | Run as | Expected | Approval |
| --- | --- | --- | --- | --- |
| S0 | Laptop ready: no local cluster or demo running; credentials only from the password manager, for this session | operator | — | — |
| S1 | Checks (§3), baseline | `postgres`, read only | §3 column "before" | **yes** (first hosted connection) |
| S2 | Backup (§2), plus the `pg_restore --list` check | `postgres`, read only | dump listed, SHA-256 recorded | **yes** |
| S3 | `ALTER ROLE vb_migrator LOGIN;`, then one login through the pooler (`select current_user = session_user`) | `postgres`, then `vb_migrator` | true | **yes** |
| S4 | `MIGRATION_DATABASE_URL=… bun db/apply-hosted.ts --apply --confirm-reviewed-migrations --target-review-file <…> --review-digest <approved> --to 0015 --evidence-file <private path>` | `vb_migrator` | `APPLIED` 0015, `stoppedAfter` 0015, pending [0016] | **yes** (names the digest) |
| S5 | Checks (§3) | `postgres`, read only | column "after 0015" | part of S4 |
| S6 | The same command **without** `--to` | `vb_migrator` | `APPLIED` 0016, history through 0016 | **yes** |
| S7 | `ALTER ROLE vb_migrator NOLOGIN;` **always**: also after a refusal, a failure or a rollback, once nothing more needs `vb_migrator` | `postgres` | `vb_migrator_can_login` false, 0 sessions | approved together with S3 |
| S8 | Final checks (§3), evidence summary | `postgres`, read only | column "after 0016" | part of S6 |
| S9 | After S8: **P6b** owner turns Railway auto-deploy back on and the API deploys the merged `main`; hosted credentials removed from the laptop; full restore test of the S2 backup (§2); summary for `SUPABASE_DEV_ROLLOUT_EVIDENCE.md` (PR, owner approval) | owner (Railway), operator | API on the merged commit; restore counts = S1 | P6b and PR approval |

The API with the event routes is deployed against the database only after S8 (P6b in S9). The rollout writes **no** event data.
A write smoke test through the API is a separate, approved step. Event rows would also block the reverse scripts.

## 5. If something fails

Each migration runs in one transaction, so a failing migration leaves nothing behind. The executor also refuses before
connecting on any mismatch (digest, pin, trust policy, privileges).

| Situation | State | What happens | Approval |
| --- | --- | --- | --- |
| S4 refused or failed | still 0014 | Stop, S7 (`NOLOGIN`), S1 checks to confirm 14/27, report | S7 already approved |
| S6 refused or failed | 0015 applied, 0016 rolled back | Stop, report. **Option A:** leave 0015. It is additive and unused until the API ships; fix 0016 and repeat S6 with a new approval. **Option B:** reverse 0015 (R2). Then S7 | owner chooses A or B |
| Checks after S5 or S6 differ from §3 | 0015 or 0016 applied | Stop, report, owner decides on R1/R2 | each R step |
| R1: reverse 0016 | 0016 → 0015 | `psql -X -v ON_ERROR_STOP=1 -q` as `vb_migrator`, one transaction: `BEGIN; SET LOCAL ROLE vb_owner; SET LOCAL search_path = pg_catalog, voxbazaar, pg_temp; \i 0016_event_applications_and_booths.down.sql.draft.txt; COMMIT;`. The script refuses if 0016 is not the latest migration or if any tenant application exists | **yes**, names the script SHA-256 (P7) |
| R2: reverse 0015 | 0015 → 0014 | The same with `0015_event_organizers_and_events.down.sql.draft.txt`. It refuses while any organizer or event row exists, or if 0015 is not the latest migration | **yes**, names the script SHA-256 |
| After R1/R2 | 0014 | §3 checks must equal the S1 output exactly: rows, 27 tables, function count, PUBLIC 0. Then S7 | — |
| Last resort | — | Restore from the S2 backup by the separate operator procedure in `DEV_BACKUP_PLAN.md` §4 (last paragraph) | **yes** |

`vb_migrator` has to be able to log in for R1/R2, so S7 comes after the reverse scripts, never before.

## 6. Written approvals needed

| # | Approval | When |
| --- | --- | --- |
| A0 | Pause Railway auto-deploy for the API (P6a) | before A1 |
| A1 | Merge #115 and #118 (P1) | before the day, after A0 |
| A2 | Trust policy renewal PR with a short validity, review and merge (P2) | around mid-December |
| A3 | ~~Encryption tool~~: decided 2026-12-04, `age`, the owner holds the private key. Remaining: the owner sends the public key | before the day |
| A4 | Review digest for 16 migrations (P5) | before or on the day |
| A5 | Reverse script SHA-256s accepted as the rollback scripts (P7) | before the day |
| A6 | S1 checks (first hosted connection) | on the day |
| A7 | S2 backup as `postgres` | on the day |
| A8 | S3 `vb_migrator LOGIN` together with S7 `NOLOGIN` | on the day |
| A9 | S4 apply `--to 0015` (digest named) | on the day |
| A10 | S6 apply 0016 | on the day, after S5 is reported |
| A11 | R1 / R2 / restore, only if needed | on the day, separately |
| A11b | Turn Railway auto-deploy back on (P6b) | after S8 |
| A12 | Decrypting the backup with the owner's private key for the S9 restore test (`DEV_BACKUP_PLAN.md` §4) | after the day |
| A13 | Evidence summary PR (S9) | after the day |

The only step that needs **no** approval is P3. It runs on a disposable local cluster without hosted credentials and is
recorded in the private evidence store, with a short summary to the owner. The S9 restore test is local too, but it uses
the owner's private key, so it needs A12.
