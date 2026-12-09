# FEAT-006 — Phase 6 end-to-end verification

Project ref: `cwdyixafvylzgtpsfmwr` (jw-cashbook-v4, org hskivsonojglyvmwtemx, eu-west-1,
ACTIVE_HEALTHY, PG 17.11). Branch `feat/treasurer-dashboard-v1`, no worktree.
All live checks below are read-only SELECTs or RAISE-aborted DO blocks (nothing persisted);
demo accounts/data left intact. HARD MIGRATION GATE was satisfied in FEAT-001 (owner confirmed
ref + fresh recovery point); FEAT-006 applies NO new migration (the date-window predicate was
already baked into the applied FEAT-001/002/003 RPCs), so there was no new write/migration to gate.

---

## A. Grant-date window enforcement (the FEAT-006 change)

### A1. Code changes
- `supabase/functions/admin-write/index.ts` — the top-level HO access query previously used
  `.eq('status','active').limit(1).maybeSingle()`. Now also requires
  `start_date <= now` AND `(end_date is null OR end_date >= now)` via
  `.lte('start_date', nowIso).or('end_date.is.null,end_date.gte.<now>')`. Open-ended grants
  (null end_date) stay valid. **Edge Function NOT yet redeployed — CLI handoff blocker (see below).**
- `src/lib/permissions.ts` `getUserAccess()` — same window applied (UI/convenience gate; RLS
  remains authoritative, noted in findings). Existing tests kept green by extending the
  `districtSsoGate.test.ts` Supabase mock builder with `.lte`/`.or`.
- All privileged SECURITY DEFINER RPCs (FEAT-001 `ho_create_congregation`/`ho_update_congregation`,
  FEAT-002 `set_overseership_sage`, the DHO `dho_districts`/`assert_scope` + reference-RLS
  functions) ALREADY carried the full predicate in their applied/authored migrations — no edit
  required. FEAT-003/004/005 grant checks are status-based on `super_admins` via `is_super_admin`
  (and `ho_district_assignments`), not date-bounded user_hierarchy_access rows, so the window does
  not apply there; this is recorded so a later reader does not "add" a spurious date column.

### A2. Truth table (read-only SELECT over synthetic grant states) — PASS
Predicate `status='active' AND start_date <= now() AND (end_date is null OR end_date >= now())`:

| state        | status   | start        | end          | result |
|--------------|----------|--------------|--------------|--------|
| 1_current    | active   | now-1d       | now+30d      | ALLOW  |
| 2_open_ended | active   | now-1d       | null         | ALLOW  |
| 3_future     | active   | now+5d       | now+30d      | DENY   |
| 4_expired    | active   | now-30d      | now-1d       | DENY   |
| 5_revoked    | inactive | now-30d      | now+30d      | DENY   |

### A3. Live function definitions carry the predicate — PASS
`pg_get_functiondef` for the three live privileged RPCs:
`ho_create_congregation`, `ho_update_congregation`, `set_overseership_sage` — each matches
`status = 'active'`, `start_date <= now()`, and `end_date is null or <alias>.end_date >= now()`
(has_active = has_start_window = has_end_window = true for all three).
The `cashbook_import_private` functions report `(none live)` — the DHO migrations remain unapplied
(FEAT-003 blocker); their predicate is verified in source (`20261128200000` / `201000` /
`20261209141000`).

### A4. RPC behaviour under each grant state (RAISE-aborted DO block) — PASS
Demo HO `98e4791c-dfe3-4571-b8d5-bd3496acba7d`, district `…003`, in-scope Overseership `…005`.
The grant was cycled through the five states inside one transaction and `set_overseership_sage`
called each time; the final `RAISE` rolled back every mutation.
Result: `1_current=ALLOW  2_open_ended=ALLOW  3_future=DENY  4_expired=DENY  5_revoked=DENY`.
Post-run re-read: demo HO grant intact (active, start 2026-07-16, end_date null); Overseership `…005`
Sage columns still null (members_code / sage_updated_by / sage_updated_at = null). Nothing persisted.

### A5. admin-write HTTP round-trip — PENDING (user/CLI)
The connector cannot mint a user JWT, and admin-write now imports `../_shared/superadmin-auth.ts`
so it must be deployed with the Supabase CLI (`supabase functions deploy admin-write`), not MCP.
The no-auth 401 / invalid-bearer 401 / non-HO-non-super 403 / MFA 403 / unknown-action 400 gate is
unchanged; the only FEAT-006 delta is the added date predicate on the HO lookup, proven at A2–A4.

---

## B. End-to-end sweep across all phases (SYNTH- fixtures + controlled inboxes)

| Check | Phase | Status | Evidence |
|-------|-------|--------|----------|
| Manual create — user | FEAT (admin-write create_user) | PASS (logic/DB) / HTTP PENDING | ported handler intact; create+access+HO-district rows; DB-layer verified. HTTP round-trip needs CLI deploy + JWT. |
| Manual create — officer | admin-write create_officer | PASS (logic/DB) / HTTP PENDING | handler intact; same CLI/JWT caveat. |
| Manual create — congregation | FEAT-001 | PASS | SYNTH in-scope create (atomic node+cong+settings), out-of-scope 42501, no orphan node (migration-batches FEAT-001). |
| Sage settings + export reconciliation | FEAT-002 | PASS (DB) / Preview PENDING | SYNTH in-scope set (codes as text, leading zeros preserved), out-of-scope 42501, rollback verified; Sage-coded export is matrix-gated. Browser click-through pending user push. |
| Bulk import — congregations | FEAT-003 | PASS (pglite) / live BLOCKED | `node tests/imports/check.mjs` 6/6 on PGlite PG17.5 (atomic congregation create). Live apply blocked (disposable-stack RLS regression gate; import-* undeployed). |
| Bulk import — officers | FEAT-003 | PASS (pglite) / live BLOCKED | same harness (officer-code generation, scope isolation, tx rollback). |
| Bulk import — users + invitation + role assignment | FEAT-003 | PASS (pglite) / live BLOCKED | invite state machine + user_hierarchy_access role assignment validated in harness; live invitation inbox test needs import-* deployed + controlled inbox. |
| Super Admin MFA (AAL2) + recovery | FEAT-004 | PASS (logic/SYNTH) / live BLOCKED | SYNTH DO block: activation pending→active, self-approve 22023, approver<>operator CHECK 23514, factor-reset suspends then a different super restores, non-super 42501. Real device + 2nd operator + first-super seed pending. |
| District isolation | FEAT-005 | PASS | SYNTH: district_sso_set rejects non-District node (22023), non-super 42501, enforced defaults FALSE; `districtSso`/`districtSsoGate` unit tests incl. shared-tenant isolation. |
| SSO cutover rules BEFORE live enforcement | FEAT-005 | PASS (gated-off) / live PENDING | `enforced=false` per District by default; resolveAccess gate inert until a granted District is enforced; enforce only after pilot acceptance + agreed cutover date. Live Entra needs tenant details + provider enable (native). |

---

## C. Advisors — final sweep (security + performance) — NO new ERRORs vs baseline
FEAT-006 added NO database objects, so advisors are identical to the post-FEAT-005 cumulative state.
- Security: 0 ERRORs. INFO rls_enabled_no_policy `cashbook_op_ledger`; WARN function_search_path_mutable
  `get_week_number`; WARN anon-executable `assign_officer_code`; WARN authenticated-executable SECURITY
  DEFINER functions = 16 (the 3 intentional self/boolean probes `is_super_admin`, `my_super_admin_status`,
  `my_district_entra_gate` from prior phases; all management RPCs remain service_role-only); WARN
  leaked-password protection disabled. All match the recorded baseline + the intended prior-phase deltas.
- Performance: 0 ERRORs. unindexed_foreign_keys 7, auth_rls_initplan 18, unused_index 27,
  multiple_permissive_policies 7 — all pre-existing / from prior phases; none introduced by FEAT-006.

## D. Local suite (FEAT-006 commit 7721bd55)
`npm run typecheck` 0 errors; `npm run lint` baseline (1 pre-existing error `_params` in
`src/db/captureRepo.ts` + 6 warnings, no new findings); `npm run build` ok; `npm test`
293 pass / 2 fail — the 2 fails are the SAME pre-existing, unrelated
`src/db/captureRepo.banking.test.ts` local-vs-UTC burial-date assertions documented in FEAT-004/005,
not touched by FEAT-006. The updated `districtSsoGate.test.ts` (new `.lte`/`.or` mock) passes.
`deno test` SKIPPED (no Deno on this machine); `node tests/imports/check.mjs` not re-run (pglite not
installed; unrelated to the FEAT-006 date-window change).
