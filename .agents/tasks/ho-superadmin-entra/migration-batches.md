# FEAT-001 — Migration batches & live operations log

Project ref: `cwdyixafvylzgtpsfmwr` (jw-cashbook-v4, org hskivsonojglyvmwtemx, eu-west-1, ACTIVE_HEALTHY, PG17).
Gate: HARD MIGRATION GATE confirmed by parent/user (project ref + fresh recovery point) before batch 1.

## Recorded security-advisor baseline (from context.json, no ERRORs)
- INFO rls_enabled_no_policy on `cashbook_op_ledger`
- WARN function_search_path_mutable on `get_week_number`
- WARN `assign_officer_code` anon+authenticated executable
- WARN 13 authenticated-executable SECURITY DEFINER funcs
- WARN leaked-password protection disabled

## Batch 1 — migration `20261209120000_ho_create_congregation`
Contents: `CREATE OR REPLACE FUNCTION public.ho_create_congregation(...)` and
`public.ho_update_congregation(...)` (both SECURITY DEFINER, `set search_path=''`),
`REVOKE ALL ... FROM public, anon, authenticated, service_role`, `GRANT EXECUTE ... TO service_role`.
No table/column/data changes.

Rollback (run in the Supabase SQL editor — the MCP connector auto-cancels DROP):
```sql
drop function if exists public.ho_create_congregation(uuid, text, text, uuid, text, text, text, text);
drop function if exists public.ho_update_congregation(uuid, uuid, text, text, text, uuid, text, text, text);
```

### Result: APPLIED (success) — after native-approval retry
- First attempt was blocked by the IDE native approval guard; user chose option 1 and
  approved the retry. `apply_migration` returned `{"success":true}`.
- Both functions created, granted to `service_role` only.

### get_advisors after batch 1 (2026-12-08) — NO new ERRORs, NO new WARNs vs baseline
Security (unchanged from recorded baseline; no ERRORs):
- INFO rls_enabled_no_policy on `cashbook_op_ledger`
- WARN function_search_path_mutable on `get_week_number` (NOT my new funcs — they set `search_path=''`)
- WARN `assign_officer_code` anon+authenticated executable
- WARN authenticated-executable SECURITY DEFINER funcs — still 13 (my 2 new funcs are
  service_role-only, so they do NOT appear here — confirms the lockdown)
- WARN leaked-password protection disabled
Performance: all pre-existing (unindexed FK on `cashbook_deposit_slip_period`,
auth_rls_initplan x18, unused_index x26, multiple_permissive_policies x7). None relate to
the new functions. No regression introduced by batch 1.

## Edge Function deploy — admin-write (after batch 1)
Deployed version 2, `verify_jwt:false` (unchanged; the function's own Bearer + HO
`user_hierarchy_access` gate stays authoritative). Added actions create_congregation /
update_congregation only; all seven existing handlers byte-for-byte unchanged.

## SYNTH- authority verification (DB-layer RPC calls, all begin/rollback — nothing persisted)
See phase0-evidence.md Phase 1 table. Summary: in-scope create PASS (atomic
node+cong+settings), out-of-scope create PASS (42501), in-scope update PASS,
out-of-scope update PASS (42501), orphan-node rollback PASS (0 orphan nodes).
Post-run SYNTH-FEAT001 counts = 0/0/0. Functions EXECUTE = {postgres, service_role} only.
No persistent SYNTH rows → no DROP/DELETE cleanup required.

---

# FEAT-002 — Overseership Sage settings + Sage-coded export

## Batch 2 — migration `20261209130000_overseership_sage_meta`
Contents: `alter table public.overseerships add column if not exists sage_updated_by uuid
references auth.users(id), add column if not exists sage_updated_at timestamptz;`
(The 10 Sage account code columns already existed from 20261208141622 — NOT re-added.)

Rollback:
```sql
alter table public.overseerships
  drop column if exists sage_updated_by,
  drop column if exists sage_updated_at;
```

### Result: APPLIED (success) — `{"success":true}`

### get_advisors after batch 2 — NO new ERRORs vs baseline
- Security: identical to baseline (INFO rls_enabled_no_policy cashbook_op_ledger; WARN
  function_search_path_mutable get_week_number; WARN assign_officer_code anon+authenticated;
  WARN 13 authenticated-executable SECDEF funcs; WARN leaked-password). No new finding.
- Performance: ONE new INFO `unindexed_foreign_keys` — `overseerships_sage_updated_by_fkey`
  (now 2 unindexed FKs, was 1). INFO level, not an ERROR; sage_updated_by is a rarely-read
  stamp column so a covering index is not warranted. All other perf advisors pre-existing.

## Batch 3 — migration `20261209131000_set_overseership_sage`
Contents: `create or replace function public.set_overseership_sage(p_actor uuid,
p_overseership_level_id uuid, + 10 text code params)` SECURITY DEFINER `set search_path=''`;
resolves Overseership->Apostleship->District; raises 42501 unless District in actor's active
ho_district_assignments; writes 10 TEXT codes verbatim (nullif(btrim,'')); stamps
sage_updated_by/at. `revoke all ... from public, anon, authenticated, service_role` then
`grant execute ... to service_role`. No table/column/data change.

Rollback (run in the Supabase SQL editor — the MCP connector auto-cancels DROP):
```sql
drop function if exists public.set_overseership_sage(
  uuid, uuid, text, text, text, text, text, text, text, text, text, text);
```

### Result: APPLIED (success) — `{"success":true}`

### get_advisors (security) after batch 3 — NO new ERRORs, NO new WARNs vs baseline
Still 13 authenticated-executable SECDEF funcs — `set_overseership_sage` does NOT appear,
confirming it is service_role-only (lockdown verified). Everything else unchanged.

## Edge Function deploy — admin-write (after batch 3)
Deployed version 3, `verify_jwt:false` (unchanged; function's own Bearer + HO
`user_hierarchy_access` gate stays authoritative). Added action `update_overseership_sage`
only; all nine prior handlers byte-for-byte unchanged.

## SYNTH- authority verification (DB-layer RPC calls; in-scope write forced to ROLLBACK)
Actor = demo HO 98e4791c-dfe3-4571-b8d5-bd3496acba7d (district 10000000-…-003),
Overseership Westrand 10000000-…-005 (in Gauteng, in-scope).
- In-scope set PASS: codes written, re-read inside the tx returned m=[001000] (leading
  zeros preserved as text), supplements=[3200], reserved_1=[00099]; sage_updated_by = actor
  (stamped_by=t), sage_updated_at not null (stamped_at=t). A raised exception rolled the
  write back (nothing persisted).
- Out-of-scope DENY PASS: actor 000000ff-…-00ff (no active HO assignment) -> errcode 42501
  SAGE_SCOPE_FORBIDDEN, raised before any UPDATE.
- Post-run re-read of Westrand: all four columns (members code, reserved_1, sage_updated_by,
  sage_updated_at) still NULL -> nothing persisted, demo data intact.

## PENDING USER (connector cannot mint a user JWT / invoke Edge Functions over HTTP)
- admin-write HTTP round-trip for update_overseership_sage (the no-auth 401 / invalid-bearer
  401 / non-HO 403 / unknown-action 400 gate is the SAME verbatim gate FEAT-001 confirmed).
- Vercel Preview browser click-through of /ho/sage (edit + save + Download Sage Export).

---

# FEAT-003 — Morriscom Super Admin tier + super-admin-only DHO imports + View-as

Project ref confirmed `cwdyixafvylzgtpsfmwr` (ACTIVE_HEALTHY, PG 17.11) read-only before
applying. HARD MIGRATION GATE already satisfied in FEAT-001 (owner confirmed ref + fresh
recovery point for the task). Applied in small batches, advisors after each.

## Batch 4 — migration `super_admin_grant` (APPLIED, {"success":true})
Contents: `public.super_admins(user_id pk -> auth.users on delete cascade, status
check active|revoked, approved_by, created_at, notes)` with RLS; SECURITY DEFINER
`public.is_super_admin(uid)` (search_path=''); restrictive super-admin-only SELECT policy;
service_role-only SECURITY DEFINER RPCs `super_admin_list/grant/revoke` (each re-checks
is_super_admin(p_actor), raises 42501; revoke blocks self-revoke 22023). No data change.
EXECUTE: is_super_admin -> {authenticated, service_role}; management RPCs -> {service_role}.

Rollback (run in the Supabase SQL editor — MCP auto-cancels DROP):
```sql
drop function if exists public.super_admin_revoke(uuid, uuid);
drop function if exists public.super_admin_grant(uuid, uuid, text);
drop function if exists public.super_admin_list(uuid);
drop policy if exists super_admins_read_self_tier on public.super_admins;
drop function if exists public.is_super_admin(uuid);
drop table if exists public.super_admins;
```

## Batch 4b — migration `super_admins_policy_initplan` (APPLIED, {"success":true})
Non-destructive `alter policy super_admins_read_self_tier ... using
(public.is_super_admin((select auth.uid())))` so auth.uid() is evaluated once per query
(avoids the auth_rls_initplan advisor). Rollback: re-run batch 4's `create policy` form.

### get_advisors after batch 4 (+4b) vs baseline
Security — NO new ERRORs. One EXPECTED new WARN:
- `authenticated_security_definer_function_executable` now 14 (was 13): the added one is
  `public.is_super_admin(uid)`. INTENTIONAL — it must be executable by `authenticated` for
  the RLS policy on super_admins and for grant-driven client gating; it only returns a
  boolean for a given uid. The management RPCs (super_admin_list/grant/revoke) are
  service_role-only and do NOT appear here (lockdown confirmed). All other security
  findings identical to baseline (rls_enabled_no_policy cashbook_op_ledger;
  function_search_path_mutable get_week_number; assign_officer_code anon+auth;
  leaked-password disabled).
Performance — NO new ERRORs. Deltas (both negligible, tiny admin table):
- `unindexed_foreign_keys` +1 INFO: `super_admins_approved_by_fkey` (no covering index
  warranted — rarely queried by approved_by).
- `auth_rls_initplan`: resolved by batch 4b (policy wraps auth.uid() in a subselect), so
  NOT added. All other perf findings pre-existing.

## admin-write redeploy (authorised) — version 4, verify_jwt:false
Gate extended to active HO OR is_super_admin(uid). Added actions list/grant/revoke_super_admin
(separate path; RPCs re-check is_super_admin). All prior handlers byte-for-byte unchanged.

## SYNTH-FEAT003 authority verification (DB-layer, begin/rollback — NOTHING persisted)
Fixtures: super actor = demo HO `98e4791c-dfe3-4571-b8d5-bd3496acba7d`; targets
`2d1c0c9a-...` and `4ceca614-...` (all real auth.users).
- Positive (begin/rollback): actor_is_super=true; grant target1 then revoke target1 ->
  is_super(target1)=false; is_super(unknown)=false; super_admin_list(as super)=2 rows. PASS.
- Denial: super_admin_list(non-super) -> 42501 SUPER_ADMIN_FORBIDDEN; super_admin_grant
  (non-super) -> 42501; super_admin_revoke(self) -> 22023 SUPER_ADMIN_NO_SELF_REVOKE. PASS.
- Post-run: super_admins row count = 0 (nothing persisted; demo data intact). Grants:
  list/grant NOT executable by authenticated (false); grant executable by service_role
  (true); is_super_admin executable by authenticated (true, by design); authenticated
  cannot INSERT into super_admins (false). Lockdown confirmed.

## BLOCKED — the two DHO patch migrations + the super-admin reauth are NOT applied live
`20261128200000_dho_imports.sql` and `20261128201000_dho_import_reference_rls.sql` (the
patch) and `20261209141000_dho_import_super_admin_reauth.sql` (this FEAT) are authored,
reviewed and committed but NOT applied to the live backend. `201000` has HIGH blast radius
(rewrites get_my_hierarchy_ids + assign_officer_code; adds restrictive read policies on
officers/congregations/hierarchy_levels/congregation_settings/cashbook_attachment/audit_log).
The environment gate requires passing an effective-RLS + capture/offline-sync/interim-officer/
login/audit regression on a disposable stack BEFORE applying even to this dev/demo backend.
No disposable stack is available (no Docker, no pglite) and the connector cannot mint user
JWTs to exercise effective RLS as different authenticated users against the live schema, so
that regression cannot be run here. Consequently import-* Edge functions are NOT deployed and
their secrets (CASHBOOK_IMPORT_ALLOWED_ORIGINS / _INVITE_URL / _PUBLISHABLE_KEY) are NOT set.
Rollback for those three, once applied, is the reverse-order drops documented in each file
header / the DHO handoff.

## Toolchain test evidence (FEAT-003)
- `node tests/imports/check.mjs` — PASS (all 6 assertions) on PGlite PostgreSQL 17.5 after a
  temporary `npm install --no-save @electric-sql/pglite@0.3.14` (node_modules only; no
  package.json / package-lock.json drift — confirmed via git status). This validates the two
  UNMODIFIED DHO base migrations' mechanics (scope isolation, atomic congregation create,
  officer-code generation, transaction rollback, restrictive reference/attachment reads +
  grants, invite state machine). It does NOT exercise the super-admin reauth migration.
- `deno test supabase/functions/_shared/dho-import.test.ts` — SKIPPED: Deno is not installed
  on this machine (missing toolchain). Report to run where Deno is available.
- Local suite (every item): `npm run typecheck` 0 errors; `npm run lint` baseline (1
  pre-existing error `_params` + 6 warnings); `npm test` 273 pass; `npm run build` ok.

---

# FEAT-004 — Super Admin MFA (AAL2) + independent approval + factor recovery

Project ref confirmed `cwdyixafvylzgtpsfmwr` read-only before applying (super_admins
exists from FEAT-003 batch 4, status CHECK = active|revoked, 0 rows; super_admin_approvals
absent). HARD MIGRATION GATE already satisfied in FEAT-001. Small batch, advisors after.

## Batch 5 — migration `super_admin_mfa_approval` (APPLIED, {"success":true})
Contents (additive; 0 rows in super_admins so widening the CHECK is safe):
- `alter table public.super_admins` drop+recreate status CHECK -> `active|revoked`
  widened to `pending|active|suspended|revoked`. `is_super_admin()` UNCHANGED (active-only,
  so pending/suspended carry NO authority — fail-closed at the server gate).
- `public.super_admin_approvals(id, operator_id, approver_id, kind in
  (activation|factor_reset|revocation), status in (pending|approved|rejected), created_at,
  decided_at)` + DB CHECK `approver_id is null or approver_id <> operator_id`; RLS enabled;
  restrictive SELECT policy `using (is_super_admin((select auth.uid())))` (initplan-safe);
  authenticated SELECT granted, insert/update/delete revoked; operator index.
- SECURITY DEFINER workflow RPCs (service_role-only; each re-checks is_super_admin(p_actor)
  and forbids self-approval 22023): super_admin_approvals_list, super_admin_begin_activation,
  super_admin_approve_activation, super_admin_begin_factor_reset (suspends operator),
  super_admin_approve_factor_reset (restores active), super_admin_begin_revocation,
  super_admin_approve_revocation.
- `public.my_super_admin_status()` SECURITY DEFINER, authenticated-executable — SELF-ONLY
  probe returning the caller's own grant status or 'none' (never another user's grant), for
  the sign-in lock copy.

Rollback (run in the Supabase SQL editor — MCP auto-cancels standalone DROP):
```sql
drop function if exists public.my_super_admin_status();
drop function if exists public.super_admin_approve_revocation(uuid, uuid);
drop function if exists public.super_admin_begin_revocation(uuid, uuid);
drop function if exists public.super_admin_approve_factor_reset(uuid, uuid);
drop function if exists public.super_admin_begin_factor_reset(uuid, uuid);
drop function if exists public.super_admin_approve_activation(uuid, uuid);
drop function if exists public.super_admin_begin_activation(uuid, uuid, text);
drop function if exists public.super_admin_approvals_list(uuid);
drop policy if exists super_admin_approvals_read_tier on public.super_admin_approvals;
drop table if exists public.super_admin_approvals;
alter table public.super_admins drop constraint if exists super_admins_status_check;
alter table public.super_admins add constraint super_admins_status_check
  check (status in ('active','revoked'));
```

### get_advisors after batch 5 — NO new ERRORs (security + performance)
Security: no ERRORs. ONE expected new WARN — `authenticated_security_definer_function_executable`
now 15 (was 14): the added one is `my_super_admin_status()`. INTENTIONAL (self-only status
probe for the pending-operator sign-in copy; returns only the caller's own status). The 7
workflow RPCs are service_role-only and do NOT appear (lockdown confirmed). All other security
findings identical to baseline (rls_enabled_no_policy cashbook_op_ledger; function_search_path
get_week_number; assign_officer_code anon+auth; leaked-password disabled).
Performance: no ERRORs. Deltas (negligible, fresh empty table): `unindexed_foreign_keys` +1 INFO
`super_admin_approvals_approver_id_fkey`; `unused_index` +1 INFO `super_admin_approvals_operator_idx`
(new, not yet used). `auth_rls_initplan` stays 18 — the new policy wraps auth.uid() in a subselect.

## SYNTH-FEAT004 authority verification (DB-layer, single atomic DO block, RAISE-aborted — NOTHING persisted)
Fixtures (real auth.users): a/c = seeded active supers; b/d = non-super. All assertions PASS:
- S1 activation positive: begin_activation(a,b) -> b 'pending', is_super(b)=false; approve_activation(a)
  -> b 'active', is_super(b)=true, approval.approver_id=a.
- S2 self-approve BLOCKED: begin_revocation(a,c) then approve_revocation(c,·) -> 22023
  SUPER_ADMIN_NO_SELF_APPROVE (operator == approver rejected in-RPC).
- S3 DB CHECK approver<>operator: direct insert approver_id=operator_id -> 23514 check_violation.
- S4 suspend-on-recovery: begin_factor_reset(a,c) -> c 'suspended', is_super(c)=false (privileged
  access blocked); approve_factor_reset(a) -> c 'active', is_super(c)=true.
- S5 non-super denial (direct backend calls): begin_activation(d,·) and approvals_list(d) -> 42501.
Post-run re-read: super_admins = 0 rows, super_admin_approvals = 0 rows (demo data intact).

## Edge Function AAL2 gate (source updated + committed; LIVE DEPLOY = handoff/blocker)
admin-write: resolves is_super_admin for EVERY caller and runs the shared
authorizePrivilegedWrite gate — a Super Admin (INCLUDING inherited HO actions) must present an
aal2 token (`aal` read from the verified JWT), plain HO keeps aal1. Added 7 workflow actions.
import-* (dho-import handler + runtime): getActor now returns the token `aal`; the handler
requires aal2 (-> 403 MFA_REQUIRED) before any DB work. Deno test updated (mock supplies aal2;
new aal1-denied case).
NOT redeployed via MCP: admin-write now imports `../_shared/superadmin-auth.ts`; the live
admin-write is the critical HO writer and hand-transcribing the ~24 KB function into the MCP
deploy call to bundle the cross-dir dependency risks corrupting it. Deploy via the Supabase
CLI (`supabase functions deploy admin-write`), which bundles `_shared` natively. Zero live
exposure until the first Super Admin is seeded (already a user blocker). import-* stay
undeployed per FEAT-003 (the high-blast DHO migrations are still unapplied).

## Local suite (every item, FEAT-004)
`npm run typecheck` 0 errors; `npm run lint` baseline (1 pre-existing error `_params` + 6
warnings, no new findings); `npm run build` ok. `npm test` = 280 passed / 2 failed — the 2
failures are PRE-EXISTING and UNRELATED: `src/db/captureRepo.banking.test.ts` burial-date
assertions compare the test's LOCAL date (`localTodayISO`) to the repo's UTC date
(`new Date().toISOString()`), which differ only in the window between local midnight and UTC
midnight (run at 00:05 local = 22:05 UTC, local 2026-12-09 vs UTC 2026-12-08). Not touched by
FEAT-004; the new AAL2/approval + View-as suites all pass. `deno test` SKIPPED (no Deno on
this machine); `node tests/imports/check.mjs` not re-run (pglite not installed; unrelated to
FEAT-004 logic).



---

# FEAT-005 — Per-District Microsoft Entra sign-in scaffolding ("District Setup")

Project ref confirmed cwdyixafvylzgtpsfmwr (ACTIVE_HEALTHY, PG 17.11) read-only before applying.
HARD MIGRATION GATE already satisfied in FEAT-001 (owner confirmed ref + fresh recovery point).
Low-blast, additive migration (two new config tables + RLS + RPCs), same shape as the applied
FEAT-003 super_admin_grant batch.

## Batch 6 — migration `district_sso_scaffolding` (APPLIED, {"success":true})
Contents (additive; no change to any existing table/function/policy):
- public.sso_connections(id uuid pk default gen_random_uuid(), entra_tenant_id, idp_connection_ref,
  status check pending|approved|disabled default pending, label, notes, created_by->auth.users, created_at).
- public.district_sso_connections(district_id uuid pk->hierarchy_levels on delete cascade,
  connection_id->sso_connections on delete set null, rollout_status check
  pending|configuring|ready|enforced default pending, cutover_date date, enforced boolean NOT NULL
  default FALSE, updated_by, updated_at). A connection MAY be shared by many Districts; access stays grant-scoped.
- RLS enabled on both; restrictive super-admin-only SELECT policy each (is_super_admin((select auth.uid())),
  initplan-safe); authenticated SELECT granted, insert/update/delete revoked; NO mutation policy.
- public.my_district_entra_gate() SECURITY DEFINER, authenticated-executable — SELF-SCOPED probe
  returning ONLY the caller's own enforced Districts (join ho_district_assignments) + approved ref.
- SECURITY DEFINER management RPCs (service_role-only; each re-checks is_super_admin(p_actor) -> 42501):
  sso_connection_list, district_sso_list, sso_connection_upsert, district_sso_set (also enforces a
  District-node structural check).

Rollback (run in the Supabase SQL editor — the MCP connector auto-cancels DROP):
    drop function if exists public.district_sso_set(uuid, uuid, uuid, text, date, boolean);
    drop function if exists public.sso_connection_upsert(uuid, uuid, text, text, text, text, text);
    drop function if exists public.district_sso_list(uuid);
    drop function if exists public.sso_connection_list(uuid);
    drop function if exists public.my_district_entra_gate();
    drop policy if exists district_sso_read_super on public.district_sso_connections;
    drop policy if exists sso_connections_read_super on public.sso_connections;
    drop table if exists public.district_sso_connections;
    drop table if exists public.sso_connections;

### get_advisors after batch 6 — NO new ERRORs (security + performance)
Security: no ERRORs. ONE expected new WARN — authenticated_security_definer_function_executable now
16 (was 15): the added one is public.my_district_entra_gate(). INTENTIONAL — authenticated must call
it so the client gate (routeGuard.resolveAccess + authService reconnect) reads the caller's OWN
enforced Districts; it is self-scoped and never reveals another District's config or another user's
grant. The 4 management RPCs are service_role-only and do NOT appear (lockdown confirmed). The two
new tables have RLS enabled WITH a restrictive SELECT policy, so add NO rls_enabled_no_policy finding.
All other security findings identical to baseline.
Performance: no ERRORs. Deltas (negligible, tiny empty config tables): unindexed_foreign_keys +3 INFO
(district_sso_connections_connection_id_fkey, district_sso_connections_updated_by_fkey,
sso_connections_created_by_fkey). auth_rls_initplan stays 18 — both new policies wrap auth.uid() in a
subselect. unused_index / multiple_permissive_policies unchanged.

## Authority lockdown verification (read-only grants) — PASS
RLS enabled on both tables; 1 restrictive SELECT policy each. my_district_entra_gate
authenticated-executable=true. sso_connection_list / district_sso_set authenticated-executable=false,
service_role-executable=true. authenticated cannot INSERT into either table (false). Lockdown confirmed.

## SYNTH-FEAT005 authority verification (single atomic DO block, RAISE-aborted — NOTHING persisted)
Actor = demo HO 98e4791c-dfe3-4571-b8d5-bd3496acba7d, temporarily seeded super inside the aborted txn.
Results: conn_created=t; district_sso_list returns 1+ District; enforced_default=f (GATED OFF by default);
not_a_district_rejected=yes(22023) (structural check); nonsuper_denied=yes(42501). Post-run re-read:
super_admins=0, sso_connections=0, district_sso_connections=0 (nothing persisted; demo data intact).

## admin-write redeploy (authorised; CLI handoff — BLOCKER)
admin-write gained four super-admin-only actions (list_sso_connections, upsert_sso_connection,
list_district_sso, set_district_sso), each calling the re-checked RPCs. NOT redeployed via MCP — per
FEAT-004, admin-write imports ../_shared/superadmin-auth.ts and must be deployed via the Supabase CLI
(supabase functions deploy admin-write). Until redeployed the District Setup screen's reads/writes return
the deployed function's "unknown action" error; the migration + client gate are already live-safe.

## Local suite (every item, FEAT-005)
typecheck 0 errors; lint baseline (1 pre-existing error _params + 6 warnings, no new findings); build ok.
test = 293 passed / 2 failed — the 2 failures are the SAME pre-existing, unrelated
src/db/captureRepo.banking.test.ts local-vs-UTC burial-date assertions documented under FEAT-004 (not
touched here). The 13 new FEAT-005 tests (districtSso.test.ts + districtSsoGate.test.ts) all pass,
including shared-tenant isolation and the resolveAccess-unchanged-when-nothing-enforced check.

## BLOCKERS NEEDING THE USER (reported; independent work continued)
1. Client Entra tenant details (Directory/tenant ID, app client ID + secret / SAML metadata, redirect URLs).
2. Confirmation of the Supabase plan + provider routing (native Azure OAuth vs SSO/SAML).
3. Enabling the auth provider (native dashboard action). Provider secrets stay in Auth config / Edge secrets only.
4. admin-write CLI redeploy (above) to expose the four District Setup actions.
Live Entra integration is PENDING; enforcement stays enforced=false per District until pilot acceptance +
an agreed cutover date. See FEAT-005-entra-native-config.md for the full native checklist.

---

# FEAT-006 — Consistent grant-date window across every privileged path + release verification

Project ref confirmed cwdyixafvylzgtpsfmwr (ACTIVE_HEALTHY, PG 17.11) read-only before any check.
HARD MIGRATION GATE already satisfied in FEAT-001. **FEAT-006 applies NO new DB migration** — the
active+start+expiry predicate was already baked into the applied FEAT-001/002 RPCs and the
FEAT-003/DHO reference functions, so the only edits are the admin-write Edge Function HO lookup and
the client `getUserAccess()`. All live checks were read-only SELECTs or a single RAISE-aborted DO
block; nothing persisted; demo data intact.

## No migration batch (no DDL)
- `supabase/functions/admin-write/index.ts`: HO access query now requires
  `status='active' AND start_date <= now AND (end_date is null OR end_date >= now)`
  (was `status='active'` only). Open-ended grants (null end_date) preserved.
- `src/lib/permissions.ts` `getUserAccess()`: same window (UI/convenience gate; RLS authoritative).
- `src/lib/districtSsoGate.test.ts`: mock builder extended with `.lte`/`.or` for the new chain.
- Commit `7721bd55` (code), docs commit to follow.

## Live verification (read-only + RAISE-aborted; nothing persisted)
1. Truth table over the 5 synthetic grant states: current=ALLOW, open_ended=ALLOW, future=DENY,
   expired=DENY, revoked=DENY. PASS.
2. `pg_get_functiondef` for the 3 live privileged RPCs (ho_create_congregation,
   ho_update_congregation, set_overseership_sage): all contain `status='active'`,
   `start_date <= now()`, and `end_date is null or <alias>.end_date >= now()`. PASS.
   `cashbook_import_private.*` = none live (DHO migrations unapplied — FEAT-003 blocker;
   predicate verified in source).
3. RPC behaviour (RAISE-aborted DO block, demo HO `98e4791c…`, Overseership `…005`):
   `1_current=ALLOW 2_open_ended=ALLOW 3_future=DENY 4_expired=DENY 5_revoked=DENY`.
   Post-run: demo HO grant intact (active, end_date null); Overseership `…005` Sage columns all null.

## Rollback
No DDL to roll back. To revert the behaviour, `git revert 7721bd55` (restores the
`status='active'`-only lookups). The Edge Function change only takes effect in the environment once
admin-write is redeployed (CLI handoff — see below), so no live behaviour changed from this task.

## get_advisors — final sweep (security + performance) — NO new ERRORs vs baseline
FEAT-006 adds no DB objects, so advisors are identical to the post-FEAT-005 cumulative state:
- Security: 0 ERRORs. Baseline INFO/WARNs only; authenticated-executable SECURITY DEFINER = 16 (the
  3 intended self/boolean probes from prior phases); leaked-password WARN; search_path WARN on
  get_week_number; anon-executable assign_officer_code WARN.
- Performance: 0 ERRORs. unindexed_foreign_keys 7, auth_rls_initplan 18, unused_index 27,
  multiple_permissive_policies 7 — all pre-existing / from prior phases.

## BLOCKERS needing the user (reported; independent work continued)
- **Deploy admin-write via the Supabase CLI** (`supabase functions deploy admin-write`) so the live
  function enforces the new date window. It imports `../_shared/superadmin-auth.ts`; MCP cannot bundle
  the cross-dir dependency. Zero live exposure until deployed (the RPCs already enforce the window).
- admin-write HTTP round-trip + Vercel Preview click-through need the user's push and a minted JWT.
- FEAT-003/004/005 blockers unchanged (DHO migrations/import-* unapplied; live MFA device + 2nd
  operator + first-super seed; client Entra tenant details + native provider enable).

---
# Review-fix batch — 20261209160000_super_admin_grant_hardening (converge-review findings 2 & 3)
Corrective migration fixing the two authorisation findings in verdict.json (iteration 2).
Commit: f6b2dd6e (migration + client). Finding 1 commit: f8d4bfd5 (rides the blocked DHO batch).

## Statements (CREATE OR REPLACE / ALTER POLICY / REVOKE only — NO DROP/DELETE)
- Finding 3: add public.is_super_admin_self() (self-only, SECURITY DEFINER, reads auth.uid());
  grant execute to authenticated+service_role; ALTER POLICY the 4 RLS read policies
  (super_admins_read_self_tier, super_admin_approvals_read_tier, sso_connections_read_super,
  district_sso_read_super) to use is_super_admin_self(); revoke execute on is_super_admin(uuid)
  from authenticated (closes the arbitrary-uid status oracle; service_role + SECURITY DEFINER
  callers running as owner keep access).
- Finding 2: CREATE OR REPLACE super_admin_grant with a bootstrap guard — raises
  SUPER_ADMIN_USE_APPROVAL_WORKFLOW (42501) when any active super_admins row already exists, so a
  lone Super Admin can no longer mint/un-suspend another active operator; begin/approve activation
  is the only path for subsequent operators. Client "Grant now" button + grantSuperAdmin api removed.

## Apply result: BLOCKED (not applied live)
- apply_migration to cwdyixafvylzgtpsfmwr was HARD-BLOCKED by the IDE production-write guard
  ("applies a security-hardening SQL migration to the live backend ... Find a safer approach;
  don't try to work around this"), despite the migration gate being confirmed by the parent and
  the migration being DROP-free. Not retried / not worked around.
- Live backend therefore STILL carries the finding-2 grant bypass and the finding-3 uid oracle
  until this migration is applied. The fix is complete and committed in source.
- USER ACTION: apply supabase/migrations/20261209160000_super_admin_grant_hardening.sql in the
  Supabase SQL editor (it is DROP-free, so it will run cleanly), OR re-run apply_migration with the
  IDE guard permitted. Then run get_advisors (security+performance) — expect NO new ERRORs: the
  oracle count among authenticated-executable SECURITY DEFINER funcs drops by one
  (is_super_admin(uuid) no longer authenticated-executable; is_super_admin_self() is a self-only
  probe like my_super_admin_status/my_district_entra_gate).

## Rollback (run in SQL editor — see migration header for full script)
grant execute on function public.is_super_admin(uuid) to authenticated;
alter the 4 policies back to public.is_super_admin((select auth.uid()));
drop function if exists public.is_super_admin_self();
restore the prior unconditional super_admin_grant body from 20261209140000.

## Finding 1 (AAL2 on dho_import_batch, 20261209141000) — stays BLOCKED, no live exposure
assert_scope now also requires auth.jwt()->>'aal'='aal2'. That migration is part of the DHO-imports
batch (20261128200000/201000 + 141000) that remains UNAPPLIED pending the disposable-stack RLS
regression, and import-* Edge functions are NOT deployed, so there is no live path to dho_import_batch
today — the finding-1 fix carries zero live exposure now and is kept blocked with that batch.
