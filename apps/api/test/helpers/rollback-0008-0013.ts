// Reverse 0013 -> 0008 with the reviewed operator scripts in docs/database/rollback/, for DISPOSABLE clusters in the
// real-database tests only. Each script runs as vb_migrator in its own transaction under SET LOCAL ROLE vb_owner, like a
// migration; every script first checks that its migration is the latest one applied, so they cannot run out of order.
import type { SQL } from 'bun'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// 0016/0015 (Event Bazaar) and 0014 (mail outbox audit privacy, PR #93 review) are reversed first when they are applied.
export const ROLLBACK_0013_TO_0008 = ['0016_event_applications_and_booths', '0015_event_organizers_and_events', '0014_audit_log_email_privacy', '0013_staff_mfa_lock_and_row_validation', '0012_connect_account_operations',
  '0011_password_reset_cutover', '0010_revoke_direct_auth_writes', '0009_session_lineage_auth_hardening',
  '0008_staff_identity_additive']
const rollbackDir = resolve(import.meta.dir, '../../../../docs/database/rollback')

export async function rollbackOne(migrator: SQL, name: string) {
  const sql = readFileSync(resolve(rollbackDir, name + '.down.sql.draft.txt'), 'utf8')
  await migrator.begin(async tx => {
    await tx.unsafe("SET LOCAL ROLE vb_owner; SET LOCAL search_path = pg_catalog, voxbazaar, pg_temp; " +
      "SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '60s'")
    await tx.unsafe(sql)
  })
}
/** Reverses down to (and including) `last`, newest first. Returns the reversed names. */
export async function rollback0013To(migrator: SQL, last = '0008') {
  const done: string[] = []
  for (const name of ROLLBACK_0013_TO_0008) {
    if (name.slice(0, 4) < last) break
    if (name.slice(0, 4) > '0013') {   // optional: skip only when the database was not migrated that far
      const top = await migrator.begin(async tx => { await tx.unsafe('SET LOCAL ROLE vb_owner'); return (await tx`select max(id) as id from voxbazaar.schema_migrations`)[0] })
      if (top?.id !== name.slice(0, 4)) continue
    }
    await rollbackOne(migrator, name); done.push(name)
  }
  return done
}
