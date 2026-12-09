# FINAL REPORT — ho-superadmin-entra (FEAT-001 … FEAT-006)

Branch `feat/treasurer-dashboard-v1` (no worktree). Backend `cwdyixafvylzgtpsfmwr`
(jw-cashbook-v4, org hskivsonojglyvmwtemx, eu-west-1, ACTIVE_HEALTHY, PG 17.11) — pre-production
dev/demo project. All migrations applied in small batches with `get_advisors` after each; SYNTH-
fixtures via read-only SELECTs or RAISE-aborted DO blocks (nothing persisted); demo accounts/data
left intact. **No push, no merge to main, no production deploy** — integration/release is the
caller's. The pre-existing whitespace change in `src/audit/ProofLink.tsx` was left untouched.

Legend: **APPLIED** (live on backend) · **PASS** (verified) · **BLOCKED** (needs disposable stack /
native action we cannot perform) · **PENDING** (needs the user: push, JWT, device, approver, tenant).

---

## Per-phase status

### FEAT-001 — HO server-side congregation create/reopen — APPLIED + PASS
- Migration **`20261209120000_ho_create_congregation`** APPLIED (success). SECURITY DEFINER
  `ho_create_congregation` / `ho_update_congregation`, service_role-only, in-RPC District authority
  (active HO + ho_district_assignments) with the full grant-date window.
- admin-write **v2** (create_congregation / update_congregation).
- Advisors after batch: no new ERRORs/WARNs vs baseline.
- SYNTH: in-scope create (atomic node+cong+settings) PASS; out-of-scope 42501 PASS; in/out update PASS;
  orphan-node rollback PASS. Nothing persisted.
- Rollback: `drop function ho_create_congregation(uuid,text,text,uuid,text,text,text,text);`
  `drop function ho_update_congregation(uuid,uuid,text,text,text,uuid,text,text,text);` (SQL editor).
- Commits: `84b425c5`.

### FEAT-002 — Overseership Sage settings + Sage-coded export — APPLIED + PASS
- Migrations **`20261209130000_overseership_sage_meta`** (adds sage_updated_by/at only) and
  **`20261209131000_set_overseership_sage`** (service_role-only writer RPC, in-RPC District authority
  + grant-date window) APPLIED (success).
- admin-write **v3** (update_overseership_sage).
- Advisors: no new ERRORs; one INFO unindexed FK `overseerships_sage_updated_by_fkey` (not warranted).
- SYNTH: in-scope set PASS (10 codes written as text, leading zeros preserved; stamps set),
  out-of-scope 42501 PASS, rollback verified (demo columns null). Nothing persisted.
- Rollback: `drop function set_overseership_sage(uuid,uuid,text,text,text,text,text,text,text,text,text,text);`
  then `alter table public.overseerships drop column sage_updated_by, drop column sage_updated_at;`
- Commits: `9c80df1b`, `8c6b766b`, `c5168d1e`. **PENDING:** admin-write HTTP round-trip + Preview
  click-through of `/ho/sage` (user push + JWT).

### FEAT-003 — Morriscom Super Admin tier + super-admin-only DHO imports + View-as — PARTIAL
- Migrations **`super_admin_grant`** + **`super_admins_policy_initplan`** APPLIED (success):
  `super_admins` table + `is_super_admin()` + super-admin-only RLS + service_role-only
  list/grant/revoke RPCs (each re-checks is_super_admin; revoke blocks self-revoke).
- admin-write **v4** (gate = active HO OR is_super_admin; + list/grant/revoke_super_admin).
- Advisors: no new ERRORs; one intended WARN (is_super_admin authenticated-executable).
- SYNTH: grant/revoke/list positive + non-super 42501 + self-revoke 22023 PASS. Nothing persisted.
- `node tests/imports/check.mjs` 6/6 PASS on PGlite PG17.5 (DHO base migration mechanics).
- **BLOCKED:** the two DHO patch migrations **`20261128200000_dho_imports`** /
  **`20261128201000_dho_import_reference_rls`** and the FEAT-003 **`20261209141000_dho_import_super_admin_reauth`**
  are authored/reviewed/committed but NOT applied live (high blast radius; environment gate requires a
  disposable-stack effective-RLS + capture/offline/login/audit regression that cannot run here — no
  Docker/pglite-as-live, connector cannot mint user JWTs). Consequently import-* Edge functions are NOT
  deployed and their secrets are NOT set. The first Super Admin must be seeded by the project owner in
  the SQL editor (controlled process). `deno test …/dho-import.test.ts` SKIPPED (no Deno here).
- Rollback: reverse-order drops in each migration header.
- Commits: `f8a57562`, `1392a6aa`, `0847a9ac`.

### FEAT-004 — Super Admin MFA (AAL2) + independent approval + factor recovery — APPLIED + PASS, deploy PENDING
- Migration **`20261209142000_super_admin_mfa_approval`** APPLIED (success): super_admins lifecycle
  widened to pending|active|suspended|revoked (is_super_admin stays active-only = fail-closed);
  `super_admin_approvals` ledger with DB CHECK approver<>operator + super-admin-only RLS; 7
  service_role-only workflow RPCs (re-check is_super_admin, forbid self-approval); `my_super_admin_status()`
  self-only probe.
- Advisors: no new ERRORs; one intended WARN (my_super_admin_status authenticated-executable).
- SYNTH DO block (RAISE-aborted): activation pending→active; self-approve 22023; approver<>operator
  CHECK 23514; factor-reset suspends then a *different* super restores; non-super direct calls 42501.
  Nothing persisted.
- Client: TOTP enrolment, pending-approvals UI, sign-in lock for pending/suspended operators, audited
  approve/reset/revoke. Server AAL2 gate added to admin-write + import-* (shared helper; deno test updated).
- **PENDING:** admin-write + import-* now import `_shared/superadmin-auth.ts` → **deploy via Supabase CLI**
  (not MCP). Live MFA needs a real device + a 2nd human approver + the first super admin seeded.
- Rollback: drop the 7 RPCs + my_super_admin_status + approvals policy/table, then narrow the
  super_admins status CHECK back to (active,revoked) (full block in migration-batches.md).
- Commits: `2b7f0290`, `f1a31f53`, `ea5c75c3`, `f7fe3fee`, `a08a9f6b`.

### FEAT-005 — Per-District Microsoft Entra "District Setup" scaffolding — APPLIED + PASS, deploy/live PENDING
- Migration **`20261209150000_district_sso_scaffolding`** APPLIED (success): `sso_connections` +
  `district_sso_connections` (both RLS + super-admin-only SELECT, no mutation policy),
  `my_district_entra_gate()` self-scoped probe, 4 service_role-only management RPCs (re-check
  is_super_admin; district_sso_set enforces a District-node structural check). `enforced=false` default.
- admin-write gained 4 super-admin-only actions (list/upsert sso_connection, list/set district_sso).
- Advisors: no new ERRORs; one intended WARN (my_district_entra_gate authenticated-executable); 3 INFO
  unindexed FKs on the new config tables.
- SYNTH (RAISE-aborted): connection create; district list; enforced defaults FALSE; non-District node
  rejected 22023; non-super 42501. 13 new unit tests (districtSso + districtSsoGate incl. shared-tenant
  isolation + resolveAccess-inert-when-nothing-enforced) pass. Nothing persisted.
- **PENDING:** admin-write CLI redeploy (to expose the 4 actions); client Entra tenant details
  (tenant/directory ID, app client ID + secret / SAML metadata, redirect URLs); Supabase plan +
  provider-routing confirmation; native auth-provider enable. Live SSO stays `enforced=false` per
  District until pilot acceptance + an agreed cutover date. Full checklist: `FEAT-005-entra-native-config.md`.
- Rollback: reverse-order drops of the 4 RPCs + my_district_entra_gate + 2 policies + 2 tables
  (full block in migration-batches.md).
- Commits: `9bfd38f7`, `d7daa0de`, `42fa5555`, `4200154b`.

### FEAT-006 — Consistent grant-date window everywhere privileged + release verification — PASS, deploy PENDING
- **No new migration.** The active+start+expiry predicate was already present in the applied
  FEAT-001/002 RPCs and the FEAT-003/DHO reference functions (verified live via `pg_get_functiondef`).
  Edits: admin-write HO lookup + `getUserAccess()` now enforce the window (open-ended grants preserved);
  `districtSsoGate.test.ts` mock extended for the new `.lte`/`.or` chain.
- Live verification (read-only + RAISE-aborted): truth table current/open-ended ALLOW, future/expired/
  revoked DENY; 3 live RPC definitions carry the predicate; RPC behaviour under all 5 states matches
  (`1_current=ALLOW 2_open_ended=ALLOW 3_future=DENY 4_expired=DENY 5_revoked=DENY`); demo data intact.
  Full detail: `phase6-e2e.md`.
- Advisors final sweep: 0 ERRORs (security + performance); identical to post-FEAT-005 (no new DB objects).
- Local suite: typecheck 0; lint baseline (1 pre-existing error + 6 warnings); build ok; test 293 pass /
  2 pre-existing-unrelated fails (banking local-vs-UTC).
- Rollback: `git revert 7721bd55` (no DDL). The live Edge Function only changes once redeployed (CLI).
- **PENDING:** deploy admin-write via the Supabase CLI so the live function enforces the window;
  HTTP round-trip + Preview click-through need the user's push + a minted JWT.
- Commits: `7721bd55` (code) + the docs commit recorded in the git log for this phase.

---

## What still needs the USER (consolidated)
1. **Push `feat/treasurer-dashboard-v1`** to refresh the Vercel Preview, then click-through UAT
   (congregation create/edit, `/ho/sage` edit+save+export, District Setup screen).
   Preview: https://jw-cashbook-v4-git-feat-treasurer-dashboard-v1-mcom1.vercel.app/
2. **Deploy via the Supabase CLI:** `supabase functions deploy admin-write` (now imports `_shared`;
   carries FEAT-002/003/004/005 actions + the FEAT-006 date window + AAL2 gate). import-* stay
   undeployed until the DHO migrations clear their gate.
3. **First Super Admin** seeded by the project owner in the SQL editor (controlled process); then a
   **real MFA device** + a **second human Super Admin approver** for subsequent operators.
4. **Client Entra tenant details** (tenant/directory ID, app client ID + secret / SAML metadata,
   redirect URLs) + confirm Supabase plan/provider routing + **enable the auth provider** (native
   dashboard). Enforce live SSO per District only after pilot acceptance + an agreed cutover date.
5. **DHO imports live apply** remains BLOCKED pending a disposable-stack effective-RLS + capture/
   offline-sync/login/audit regression (no Docker/pglite-as-live here); then apply
   `20261128200000` → `20261128201000` → `20261209141000` and deploy import-* with their secrets.
6. **Live-release sign-off / full functional retest** (per environment steering) remains with the user;
   this task is pre-production hardening, not the final functional sign-off.

## DROP/DELETE note
The IDE auto-cancels destructive MCP statements, so every rollback above must be run by the user in the
Supabase SQL editor. No SYNTH rows were persisted (all begin/rollback or RAISE-aborted), so no cleanup
DELETE is outstanding.
