// Negative controls for the SQL-proposal guard. Each case runs the real guard script inside a
// disposable fixture repository, so a regression that stops the guard failing is caught in CI.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const guard = fileURLToPath(new URL('./check-sql-proposals.mjs', import.meta.url))
const repoRoot = path.resolve(path.dirname(guard), '../..')
const ARCHIVE = 'docs/database/proposals/example.sql.proposal.txt'
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex')

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-sql-guard-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const write = (rel, text) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p }
  write('scripts/security/check-sql-proposals.mjs', fs.readFileSync(guard))
  const archive = '-- documentation only\nCREATE TABLE example (id int);\n'
  write(ARCHIVE, archive)
  write('docs/database/proposals/archive-manifest.json', JSON.stringify({ Archives: [{ archivePath: ARCHIVE, sha256: sha256(archive) }] }))
  write('package.json', JSON.stringify({ scripts: { test: 'turbo run test' } }))
  write('apps/api/db/migrate.ts', "const dir = new URL('./migrations/', import.meta.url)\n")
  write('.github/workflows/ci.yml', 'jobs:\n  verify:\n    steps:\n      - run: node scripts/security/check-sql-proposals.mjs\n')
  const run = () => spawnSync(process.execPath, [path.join(root, 'scripts/security/check-sql-proposals.mjs')], { cwd: root, encoding: 'utf8' })
  return { root, write, run }
}
const expectPass = (r) => assert.equal(r.status, 0, r.stderr)
const expectFail = (r, message) => { assert.notEqual(r.status, 0, 'guard unexpectedly passed'); assert.match(r.stderr, message) }

test('clean fixture passes', (t) => {
  const r = fixture(t).run()
  expectPass(r)
  assert.match(r.stdout, /SQL proposal guard passed: 1 unchanged/)
})

for (const name of ['0099_new.sql', 'nested/seed.ts', 'tools/apply.sh', 'run.PS1', 'helper.mjs', 'x.py']) {
  test(`rejects executable draft ${name}`, (t) => {
    const f = fixture(t)
    f.write('docs/database/proposals/' + name, 'select 1;\n')
    expectFail(f.run(), /Executable drafts found/)
  })
}

test('allows non-executable draft text beside archives', (t) => {
  const f = fixture(t)
  f.write('docs/database/proposals/r9/0001_init.sql.draft.txt', 'select 1;\n')
  f.write('docs/database/proposals/r9/PLAN.md', '# plan\n')
  expectPass(f.run())
})

test('rejects a changed archive', (t) => {
  const f = fixture(t)
  fs.appendFileSync(path.join(f.root, ARCHIVE), '-- edited\n')
  expectFail(f.run(), /Proposal archive changed/)
})

test('rejects an archive path outside the proposals directory', (t) => {
  const f = fixture(t)
  f.write('apps/api/db/migrations/0099.sql.proposal.txt', 'x')
  f.write('docs/database/proposals/archive-manifest.json', JSON.stringify({ Archives: [{ archivePath: 'apps/api/db/migrations/0099.sql.proposal.txt', sha256: sha256('x') }] }))
  expectFail(f.run(), /Invalid proposal archive path/)
})

test('rejects a manifest entry without the archive suffix', (t) => {
  const f = fixture(t)
  f.write('docs/database/proposals/notes.txt', 'x')
  f.write('docs/database/proposals/archive-manifest.json', JSON.stringify({ Archives: [{ archivePath: 'docs/database/proposals/notes.txt', sha256: sha256('x') }] }))
  expectFail(f.run(), /Invalid proposal archive path/)
})

test('rejects a workflow that references a proposal', (t) => {
  const f = fixture(t)
  f.write('.github/workflows/deploy.yml', 'steps:\n  - run: psql -f docs/database/proposals/example.sql.proposal.txt\n')
  expectFail(f.run(), /referenced by an execution entry point; review \.github/)
})

test('rejects a package script that references a proposal', (t) => {
  const f = fixture(t)
  f.write('package.json', JSON.stringify({ scripts: { 'db:try': 'psql -f docs\\database\\proposals\\r2\\x.sql' } }))
  expectFail(f.run(), /review package\.json/)
})

test('rejects a workspace package script that references an archive', (t) => {
  const f = fixture(t)
  f.write('apps/api/package.json', JSON.stringify({ scripts: { migrate: 'bun run apply example.sql.proposal.txt' } }))
  expectFail(f.run(), /review apps\/api\/package\.json/)
})

test('ignores proposal mentions outside package scripts', (t) => {
  const f = fixture(t)
  f.write('package.json', JSON.stringify({ description: 'see docs/database/proposals', scripts: { test: 'turbo run test' } }))
  expectPass(f.run())
})

test('rejects the migration runner referencing proposals', (t) => {
  const f = fixture(t)
  f.write('apps/api/db/migrate.ts', "const dir = '../../docs/database/proposals/r2'\n")
  expectFail(f.run(), /review apps\/api\/db\/migrate\.ts/)
})

test('the repository itself passes the guard', () => {
  expectPass(spawnSync(process.execPath, [guard], { cwd: repoRoot, encoding: 'utf8' }))
})

test('CI runs the guard and these negative controls', () => {
  const ci = fs.readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8')
  assert.match(ci, /run: node scripts\/security\/check-sql-proposals\.mjs\s*$/m)
  assert.match(ci, /run: node --test scripts\/security\/check-sql-proposals\.test\.mjs\s*$/m)
})
