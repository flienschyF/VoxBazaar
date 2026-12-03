# Event Bazaar: real-database test evidence

Test runs for migrations 0015-0016 (PR #115) and the Event Bazaar API (PR #118), recorded by the DB team (Maxwel).
Every run used a **disposable local PostgreSQL cluster** created and deleted by the script itself. The cluster listens on
a Unix socket and on 127.0.0.1 only, on a random high port with scram and a random throwaway password. No hosted
database, credentials or production data were involved, and Supabase was not touched.

Each `.txt` file is the unedited output of the command below, byte for byte. Check it with `sha256sum <file>`.

## Command

From the repository root, at the commit under test:

```
bash docs/database/audit/tools/verify-event-bazaar.sh
```

The script:

1. Builds the schema with `build-local-replica.sh`, applying every migration with its manifest SHA-256.
2. Runs the SQL checks `apps/api/test/event-bazaar.integration.ts` as `vb_app`.
3. From commit 5c2f4fa onward, runs the API checks `apps/api/test/event-bazaar-api.integration.ts`. These drive the
   routes of `src/routes/events.ts` with the real event store and driver.

## Official evidence (PostgreSQL 17.11, WSL Ubuntu)

| File | Commit | SQL | API | Result | sha256 |
| --- | --- | --- | --- | --- | --- |
| `event-0015-0016-20261130-1727.txt` | 604f6f8 (#115) | 75/75 | not part of the script yet | PASS | `7bb6aaa4195e06766fb4ebe17d1ff96b2139c4cb94ff01385c1364a5a493bbfc` |
| `event-api-118-20261203-1604.txt` | 5fa01b2 (#118 before the API checks) | 75/75 | not part of the script yet | PASS | `3437375087dfecc1ba39e848ad17a20dee22a52b93e09b3969cfb0430ccef140` |
| `event-api-118-before-fix-20261203-1628.txt` | 5c2f4fa (API checks added, fix not yet) | 75/75 | 0 passed, 1 failed | **FAIL, as intended** | `c51869b498634e6b7425b4280a03b2a340a16e580c97491590ac7a91600672fb` |
| `event-api-118-after-fix-20261203-1628.txt` | 699f512 (fix) | 75/75 | 31/31 | PASS | `8ad1ce6d22633092afc37c4349ccf0743b8591e83e9d9b08b814520f3d75e4f6` |

**The bug found with the API checks.** At 5c2f4fa, `POST /api/organizer/events` returned 500 with
`missing FROM-clause entry for table "e"`. The cause was in `insertEvent`: it returned the `e.`-prefixed column list from
`insert into events` without an alias. Commit 699f512 changes it to `insert into events as e`, and the same checks then
pass. The other RETURNING clauses in `event-store.ts` were checked:

- the event updates already use the alias `events e`;
- the application and booth inserts return plain column lists, and each now has its own check.

**What the 31 API checks cover:**

- **Inserts:** every insert of the store, through its route.
- **Concurrent accept for the last booth:** 3 rounds. In each round, both requests are shown waiting on the held lock of
  the event row in `pg_stat_activity` before the lock is released. Exactly one gets 200, the other gets 409
  `CAPACITY_REACHED`, and the database holds exactly 1 accepted application.
- **Concurrent assignment of one booth code:** one 201, and one 409 `BOOTH_TAKEN`.
- **Isolation between organizers:**
  - 404 on all 8 organizer routes of another organizer's event;
  - no cross-event application or booth;
  - a database snapshot shows that nothing changed.
- **Mismatched actors are refused by the database, even with the API layer bypassed:** wrong kind, another organizer,
  unknown member, unnamed system job, and the stale session of a disabled member.
- **No leaking actor:** no pooled connection keeps `vbx.actor` after its transaction.

## Supplementary (PostgreSQL 16.15, cloud workspace, trial runs)

The same two commits, run first as a trial. The runner was a local copy of the script that runs PostgreSQL as an
unprivileged user and adds an `EXIT 1` line when a suite fails. These are not the official evidence.

| File | Commit | SQL | API | sha256 |
| --- | --- | --- | --- | --- |
| `supplementary-pg16/event-api-118-before-fix-pg16-20261203.txt` | 5c2f4fa | 75/75 | 0/1 (same 500) | `ef3b0d2d1505a619f52f0bad44f5756204e81e097e87575f68c0be183d599da9` |
| `supplementary-pg16/event-api-118-after-fix-pg16-20261203.txt` | 699f512 | 75/75 | 31/31 | `bae363d9576f1539c34c8ff3ae37e1d93defb0080b0ba73f0a673822131ebfa9` |

## Runs that are not evidence (kept privately, not committed)

| Run | Why | sha256 |
| --- | --- | --- |
| 2026-12-03 16:02, labelled "rerun 604f6f8" | The checkout of #118 failed, so this run tested 604f6f8 again. Its output is byte-identical to the file of 2026-11-30. | `7bb6aaa4195e06766fb4ebe17d1ff96b2139c4cb94ff01385c1364a5a493bbfc` |
| 2026-12-03 16:22, before-fix | **NOT VALID, environment not ready.** The API suite could not start: `Cannot find module '@voxbazaar/shared'`, because the workspace link was missing. SQL 75/75. | `32124e505ff5ce175e4ac8da23fdaba2ac5c67cc44b0dfd003df509fcd5b4ce9` |
| 2026-12-03 16:22, after-fix | **NOT VALID, environment not ready.** Same cause. | `f77605c32c62a57f167fb3ae22ac1030b063a6c4eace2e0b696a7ea9d42c05ef` |

The environment fix was approved by the owner on 2026-12-03. No packages were installed. The local checkout got the one
link that pnpm would create: `apps/api/node_modules/@voxbazaar/shared → packages/shared`. It is outside Git, and
`git status` stayed clean.

## Test count history (70 → 75)

The E1/E2 drafts passed 70/70. The numbered migrations add `event_actor_valid` to every guard, and with it 5 actor/role
checks; none were removed. See the comment on PR #115.
