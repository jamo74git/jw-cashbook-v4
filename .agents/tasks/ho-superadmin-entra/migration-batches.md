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

