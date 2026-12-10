# Phase 3 — backend log (offline PIN relay, reconnect sync + server verification)

Backend: Supabase project `cwdyixafvylzgtpsfmwr` (dev/demo, Free tier).

## Summary: NO migration / NO DDL / NO live write was required or performed.

Phase 3 is **client-only**. The Phase 0 gate established, and the live inspection below
confirms, that the server chokepoint needed to verify a relayed audit decision —
`cashbook_submit_period`, `cashbook_review_decision`, `cashbook_review_ready` plus their
GUC-guarded `trg_guard_submitted` / `trg_guard_audit_approved` triggers — is **already live**
on `cwdyixafvylzgtpsfmwr`. Phase 3 reuses it exactly (does not invent a parallel path) and
only adds the CLIENT relay that replays the Auditor's offline decision into
`cashbook_review_decision` under the Auditor's own authenticated session. Therefore the
HARD MIGRATION GATE was **not triggered**: nothing was applied, nothing was written.

Rollback: n/a (no change applied).

## Read-only inspection performed (permitted; a specific fact was needed)

All via the MCP `execute_sql` connector, SELECT / `pg_get_functiondef` only — no writes.

1. **Signatures of the three RPCs the relay depends on** (identity args):
   - `cashbook_review_decision(p_decision_op_id uuid, p_period_id uuid, p_capture_generation integer, p_decision text, p_reviewed_revision integer, p_payload_fingerprint text, p_acting_as_auditor boolean, p_acting_reason text, p_reason text, p_verification jsonb)`
   - `cashbook_review_ready(p_period_id uuid, p_reviewed_revision integer)`
   - `cashbook_submit_period(p_op_id uuid, p_period_id uuid, p_payload_fingerprint text, p_balanced boolean, p_outstanding_proof_count integer, p_manifest jsonb, p_submitted_at timestamptz, p_requestor_comment text, p_elder_approval_comment text)`
   The client relay (`src/utils/auditRelay.ts`) calls `cashbook_review_decision` with exactly
   these parameter names/types; `cashbook_submit_period` is already called by the Sync_Engine.

2. **Live body of `cashbook_submit_period`** returns, on success,
   `jsonb_build_object('status','Submitted','server_revision',v_new_rev,'capture_generation',v_generation,'payload_fingerprint',p_payload_fingerprint)`.
   The Sync_Engine now persists `server_revision` + `capture_generation` onto the local
   period from this result so the relay can bind the decision to the exact revision.

3. **Live body of `cashbook_review_decision`** — byte-identical to the authored migration
   `supabase/migrations/20261105120000_two_person_signoff.sql` (verified by full
   `pg_get_functiondef`). What it enforces is quoted verbatim in `phase3-final-report.md §B`.

4. **Live body of `cashbook_review_ready`** — a LATER version than the authored foundation
   migration: it adds the `congregation_settings.proof_mandatory` gate and the banked-cash
   deposit-slip coverage rule (from the banked-cash deposit work). Quoted verbatim in
   `phase3-final-report.md §C`. This is the deployed behaviour Phase 3 relies on.

## Still PENDING the user (connector limitation, not a blocker fixed here)

The MCP connector CANNOT mint user JWTs or invoke Edge Functions, so the authenticated
round-trip — an Auditor's JWT calling `cashbook_review_decision` via PostgREST and the
server actually driving the `AuditApproved` transition — cannot be exercised from here. The
client relay logic is proven by unit tests (`src/utils/auditRelay.test.ts`, 13 tests, Dexie
+ mocked RPC). The server logic is already live and was previously authenticated-UAT-verified
(PROJECT-LOG "Verified this cycle": two distinct eligible auditors → AuditApproved; submitter
cannot self-sign; direct status UPDATE denied by the trigger guards). A full authenticated
hosted run of the shared-device reconnect (both orders) remains PENDING the user.
