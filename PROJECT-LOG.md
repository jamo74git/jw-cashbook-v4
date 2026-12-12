# OAC Cashbook — PROJECT LOG

> Authoritative cross-device handoff. Read this FIRST every session (see
> `.kiro/steering/project-continuity.md`). CURRENT STATE is the live snapshot;
> SESSION JOURNAL below is dated history, newest first. **No secrets in this file.**

---

## CURRENT STATE  (as of 2026-12-11)

> **tender-financial-readiness — FINAL READINESS REPORT delivered (Phase A→B→C→D complete).**
> Consolidated report at `.agents/tasks/tender-financial-readiness/final-report.md`. Demo on
> **Thursday 17 Dec 2026** is READY: no hard blocker. Environment confirmed = dev/demo backend
> `cwdyixafvylzgtpsfmwr` (both env files + MCP `get_project`). Phase A (read-only, no code
> change): monthly-submit + mgmt-visibility checks 1/2/3/5 PASS; check 4 PASS for
> Elder/Overseer/HO, **GAP for Apostle** (empty `/review` — deferred feature, not auto-fixed).
> Phase C data supplement (INSERT-only, idempotent, SYNTH-tagged) already applied: periods
> 60→92 (+32 Nov-2026), lines 415→539 (+124), attachments 22→88 (+66), + 66 proof PNGs in
> `cashbook-proofs` (0 orphans either way). Scenarios: burial-only = Pine Vale PM W3 (Nov 15,
> AuditApproved, Burial via NORMAL capture); 2× explicit R0 = Alder Creek + Elm Terrace PM W4
> (Nov 22, AuditApproved, 0 lines, count toward completeness). Completeness: **Sept 2026
> all-approved = complete/submittable demo; Nov 2026 none all-approved = realistic
> in-progress**. Phase D R0 regression PASS (submit/sync/audit/completeness; vitest 338 pass);
> burial-only definitively MUST use normal capture (R0 path loses burial). **Proof bytes
> outstanding: NONE.** Commits `078914f5..HEAD`: 3d7b3568, 494928e9, d98254bc, df4fd4e6,
> e699ad28, 0c766af3 (all docs/chore) + this report commit; only code-tree change is the
> pre-existing untouched whitespace in `src/audit/ProofLink.tsx`. **NO push / merge / deploy.**
> **DECISIONS/PENDING before Thu:** (1) optional narrow Nov UPDATE to show a fully-complete
> November (needs separate sign-off); (2) Apostle landing — route fix vs build deferred
> rollup; (3) strict AM/PM expected-grid vs current on-demand model; (4) authenticated
> hosted/browser round-trip (R0 submit→AuditApproved; shared-device reconnect both orders) is
> **PENDING the user's branch push + Vercel Preview UAT** (connector can't mint JWTs); no
> Preview alias exists yet for `feat/tender-financial-readiness`.
>
> **tender-financial-readiness — Nov-2026 DEMO DATA SUPPLEMENT APPLIED (Phase B→C→D).**
> Read-only Phase B inventory + a user-approved, INSERT-only/idempotent/SYNTH-tagged seed
> PLAN were produced and passed the DATA-WRITE GATE (go-ahead received). Phase C then wrote
> to the dev/demo backend `cwdyixafvylzgtpsfmwr` in ONE atomic statement: **+32 Nov-2026
> periods (16 AM + 16 PM), +124 line items, +66 `cashbook_attachment` rows**, plus **66
> synthetic proof PNGs uploaded to `cashbook-proofs`** (Option A; file_url = bare key so
> `ProofLink` signs + opens them). Totals 60→92 periods, 415→539 lines, 22→88 attachments.
> NO existing row updated/deleted; everything tagged (`requestor_comment`/`manual_reference`/
> `receipt_number` LIKE 'SYNTH%', `bank_reference='SYNTH-PROOF'`, keys under `…/SYNTH/…`).
> Scenarios verified in-DB: burial-only = Pine Vale PM W3 (2026-11-15, AuditApproved, Burial
> only via NORMAL capture — R0 workflow can't carry burial); 2 explicit R0 = Alder Creek +
> Elm Terrace PM W4 (2026-11-22, AuditApproved, 0 lines, count toward completeness). Realism:
> high W1/W5, low W2/W3 (several no-expense), medium W4, PM<AM, Westrand leaner. Completeness
> (`v_congregation_month_status`, `all_approved=bool_and(status='AuditApproved')`): **Sept
> 2026 fully approved for all congregations = the "complete/submittable to Overseer" demo**;
> **Nov 2026 no congregation fully approved** (realistic in-progress; drafts block submit).
> The "seed a complete Nov via insert-only" conditional did NOT fire — every congregation
> already had a pre-existing non-AuditApproved Nov period, and a narrow Nov UPDATE was NOT
> authorised in this run. Phase D regression: NO app code changed → `npx vitest run` **338
> pass / 44 files** (R0 no-tithing freeze, zero-line Submitted sync, status-flow all green).
> Reports: `.agents/tasks/tender-financial-readiness/phaseB-inventory.md`,
> `phaseB-seed-plan.md`, `phaseCD-report.md`. NO push, NO merge, NO deploy. **NEXT:** user
> decides on Preview UAT / branch push; optional separate sign-off to UPDATE chosen existing
> Nov periods to AuditApproved if a fully-complete November is wanted for the demo.
>
> **tender-financial-readiness STARTED — new branch `feat/tender-financial-readiness`
> created from the approved `feat/treasurer-dashboard-v1` tip. Recorded baseline commit =
> `078914f5`.** Environment confirmed before any data change: both `.env.production` and
> `.env.local` `NEXT_PUBLIC_SUPABASE_URL` resolve to project ref **`cwdyixafvylzgtpsfmwr`**,
> and Supabase MCP `get_project` confirms it is the pre-production dev/demo backend
> (`jw-cashbook-v4`, org `hskivsonojglyvmwtemx`, `eu-west-1`, `ACTIVE_HEALTHY`, PG17).
> Baselines captured with NO code change: tsc 0; eslint 1 pre-existing error
> (`_params` in captureRepo.ts) + 6 warnings; vitest 338 pass (44 files); vite build ok.
> Artifacts: `.agents/tasks/tender-financial-readiness/environment.md`. Pre-existing
> whitespace change in `src/audit/ProofLink.tsx` left untouched. NO push, NO merge, NO deploy.
>
> **offline-pin-relay TASK COMPLETE — FINAL REPORT delivered on `feat/treasurer-dashboard-v1`.**
> All phases (1, 1b, 2, 3) implemented CLIENT-ONLY; both review gates APPROVED
> (`phase12-review.json`, `phase3-review.json`). NO backend migration, NO Edge deploy, NO live
> write, NO push, NO merge. Branch tip before this docs commit = `f6e18631`. The migration gate
> was NOT triggered: Phase 3 reuses the ALREADY-LIVE server chokepoint
> (`cashbook_submit_period`, `cashbook_review_decision`, `cashbook_review_ready` + GUC-guarded
> triggers), confirmed by read-only `pg_get_functiondef`. **PENDING the user (connector cannot
> mint JWTs / invoke Edge Functions):** authenticated hosted run of the full shared-device
> reconnect in BOTH orders (Treasurer-first and Auditor-first) driving a real `AuditApproved`
> via an independent second sign-off — Preview/CLI-pending, no server change needed.
> **Leaked-password protection: NOT available on Free tier (requires Pro).** Supabase docs:
> "Leaked password protection is available on the Pro Plan and above." Read-only status only —
> nothing toggled, connector cannot change Auth config; enable from the dashboard after Pro
> upgrade before launch. **Point 6 (phone responsiveness / capture redesign) OUT OF SCOPE,
> untouched.** Local suite on `f6e18631`: tsc 0; vitest 338 pass (+13 relay); eslint baseline
> (1 pre-existing error + 6 warnings); vite build ok. Full write-up:
> `.agents/tasks/offline-pin-relay/FINAL-REPORT.md` (+ `phase3-final-report.md`,
> `phase3-backend-log.md`). **NEXT:** user pushes this branch → Preview UAT of the offline PIN
> relay; then the pending authenticated shared-device reconnect round-trip; address the 5
> non-blocking phase3-review findings before pilot. A pre-existing unstaged whitespace change in
> `src/audit/ProofLink.tsx` is left untouched/uncommitted.
>
> **offline-pin-relay PHASE 3 IMPLEMENTED (reconnect sync relay + server verification) on
> `feat/treasurer-dashboard-v1`.** CLIENT-ONLY; NO backend migration, NO live write, NO push,
> NO deploy. Phase 3 reuses the ALREADY-LIVE server chokepoint (`cashbook_submit_period`,
> `cashbook_review_decision`, `cashbook_review_ready` + the GUC-guarded triggers) — verified
> live via read-only `pg_get_functiondef` — so the HARD MIGRATION GATE was NOT triggered.
> The offline Auditor decision is a DRAFT INTENT finalised ONLY in the Auditor's own
> authenticated session: a new `src/utils/auditRelay.ts` (actor-isolated dispatch, state
> machine, content-match guard, idempotent op-id, error→flag classification) replays the
> confirmed decision into `cashbook_review_decision`; `syncEngine` persists the submit RPC's
> `server_revision`/`capture_generation` and, at the end of an actor-scoped run, dispatches
> that actor's confirmed intents (ordered: capture/proofs first, then approval). New
> `confirmOfflineAuditForSync` is the in-session WYSIWYS confirmation; `OfflineAuditRelayPanel`
> is the online surface with distinct states (saved-on-device / waiting-for-sync /
> recorded-1-of-2 / approved-on-server / needs-attention). A changed submission → `content_changed`
> flag (RPC never called); a server refusal → `rejected_stale`/`not_review_ready`/… flag; never
> silently approved. Two-person rules UNCHANGED (a lone sign-off stays "1 of 2"). Additive Dexie
> fields only (no schema-version bump). Verified: tsc 0; vitest 338 pass (+13 auditRelay); eslint
> baseline (1 pre-existing error + 6 warnings); vite build ok. See
> `.agents/tasks/offline-pin-relay/phase3-final-report.md` (quotes the live RPC bodies) +
> `phase3-backend-log.md`. PENDING (connector can't mint JWTs): authenticated hosted run of the
> full shared-device reconnect, both orders. Loop ends when `phase3-review.json` = APPROVED.
>
> **offline-pin-relay phase12-review FIX ITERATION #2 (verdict CHANGES_REQUESTED, findings 1-4).**
> Fixed on `feat/treasurer-dashboard-v1`, commit `b21d8d0d`, client-only, no backend change.
> Findings 1-2 fixed; LOW findings 3-4 accepted as-is per `USER-DECISION-finding1.md` (deferred to
> Phase 3 server verification). (1, MED — Auditor-only per user decision) `recordOfflineAuditApproval`
> + the OfflineAuditReview approve button now gate on a new matrix-routed
> `canRecordOfflineAuditApproval()` = `audit.approve` `A` (Auditor); Elder/Chairperson `O` override
> holders are refused offline (an unlogged override would break invariant #6) and approve online as
> before — no role strings. (2, MED — per-assignment) new `pickOfflineEligibleAccess()` resolves
> offline eligibility over ALL active assignments (deterministic, fail-closed) instead of one
> non-deterministic primary row; `activateOffline`, `revalidateOnReconnect`, `LoginForm`
> (new `ctx.offlineAccess`) and `LoginPage` bind the offline profile/credential to the user's
> ELIGIBLE assignment, so a mixed-role user's offline access stays within that congregation.
> Verified: tsc 0; vitest 325 pass (+4); eslint baseline (1 pre-existing error + 6 warnings);
> vite build ok. NO push, NO deploy. Loop ends when `phase12-review.json` = APPROVED.
>
> **offline-pin-relay phase12-review FIX ITERATION (verdict was CHANGES_REQUESTED).** All 4
> findings fixed on `feat/treasurer-dashboard-v1`, commit `a1c653d6`, no backend change:
> (1+2, HIGH) AppHeader's offline-PIN menu (Enable/Change/Remove) is now gated by
> `isOfflinePinEligible(identity.role)` — online-only roles (HO/Apostle/Overseer/Secretary)
> no longer see offline-PIN setup, which also removes the ineligible-role path through
> `activateOffline` that force-signed-out the live Supabase session; (3, MED) a deterministic
> line-item content fingerprint is frozen at submit (`submittedContentHash` on `LocalPeriod`,
> set in `submitPeriod` + `confirmR0NoTithing`, financial content only — proof-upload fields
> excluded), and `recordOfflineAuditApproval` fails closed with reason `content_changed` if the
> local content drifted after handoff, so the Auditor approves the EXACT submitted version
> (also the client-side anchor for Phase 3 server verification); (4, LOW) documented the
> single-cached-congregation offline audit scope limit in `OfflineAuditReview`. Verified:
> tsc 0; vitest 321 pass (+3 content-anchor tests); eslint baseline (1 pre-existing error + 6
> warnings); vite build ok. NO push, NO deploy. Loop ends when `phase12-review.json` = APPROVED.
>
> **offline-pin-relay Phases 1 + 1b + 2 IMPLEMENTED (client-only; NO backend change) on
> `feat/treasurer-dashboard-v1`.** Commits: `7482aff2` (Phase 1b — Burial dates by local
> device date via localTodayISO, not UTC, scoped to Burial, + deterministic SAST
> midnight/month-end regression), `803bf22f` (Phase 1 — one `offline.pin_eligible` matrix
> capability + `isOfflinePinEligible()`; sign-in, profile, picker, PIN unlock + offline
> caching all route through it; Treasurer/Chairperson/Auditor eligible, Elder only with
> capture authority, HO/Apostle/Overseer/Secretary online-only, Super Admin MFA untouched;
> fail-closed activate/unlock/getOfflineUsers), `6e7d42b6` (Phase 2 — shared-device offline
> audit handoff: getLocalAuditQueue + recordOfflineAuditApproval record the Auditor's
> decision under the Auditor's identity as "Approval pending sync" without touching the
> Treasurer's capturedByUserId / sync queue / proofs; OfflineAuditReview UI on the audit
> offline branch). Verified: tsc 0; vitest 318 pass (+23); eslint baseline (1 pre-existing
> error + 6 warnings); vite build ok. NO push, NO deploy. **Phase 3 (reconnect sync relay +
> server-side origin/authority verification) is NOT built — gated on separate user sign-off.**
> The loop stops when `.agents/tasks/offline-pin-relay/phase12-review.json` = APPROVED.
>
> **REVIEW-FIX ITERATION (converge-review verdict CHANGES_REQUESTED).** Three findings fixed in
> source, verified (typecheck 0, lint baseline, test 295/295, build ok), committed on
> `feat/treasurer-dashboard-v1`: f8d4bfd5 (finding 1 — AAL2 enforced in-DB in `assert_scope` on the
> direct DHO import RPC path), f6b2dd6e (finding 2 — `super_admin_grant` bootstrap-gated so no lone
> Super Admin can mint/un-suspend another active operator, client "Grant now" button + grantSuperAdmin
> api removed; finding 3 — self-only `is_super_admin_self()` wrapper, 4 RLS read policies repointed at
> it, `is_super_admin(uuid)` execute revoked from authenticated → status oracle closed). New corrective
> migration `20261209160000_super_admin_grant_hardening.sql` (CREATE OR REPLACE / ALTER POLICY / REVOKE
> — DROP-free). **APPLIED LIVE** on `cwdyixafvylzgtpsfmwr` (MCP apply was hard-blocked by the IDE
> production-write guard; the user ran it in the Supabase SQL editor instead — success). get_advisors
> (security) post-apply: 0 ERRORs; finding 3 confirmed closed live — `is_super_admin(uuid)` no longer
> authenticated-executable (only self-only `is_super_admin_self()` remains). Findings 2 & 3 now LIVE.
> Finding 1's migration rides the still-BLOCKED DHO-imports batch (unapplied; import-* undeployed) so it
> carries NO live exposure. See `.agents/tasks/ho-superadmin-entra/migration-batches.md` (review-fix batch).
>
> **ho-superadmin-entra task COMPLETE (FEAT-001…006) on `feat/treasurer-dashboard-v1`.**
> FEAT-005 (per-District Entra "District Setup" scaffolding) landed: migration
> `20261209150000_district_sso_scaffolding` APPLIED (sso_connections + district_sso_connections,
> both RLS super-admin-only; my_district_entra_gate() self-scoped probe; 4 service_role-only
> management RPCs; enforced=false by default). FEAT-006 (grant-date window) landed: admin-write HO
> lookup and `getUserAccess()` now require active AND start_date<=now AND (end_date is null OR
> end_date>=now) — open-ended grants preserved; the privileged RPCs already carried this predicate
> (verified live via pg_get_functiondef). NO new migration in FEAT-006. Live-verified (read-only +
> RAISE-aborted, nothing persisted): current/open-ended ALLOW; future/expired/revoked DENY at both
> the predicate and the live RPC. Advisors clean (0 ERRORs; no new findings — FEAT-006 adds no DB
> objects). Local suite: typecheck 0, lint baseline, build ok, test 293 pass / 2 pre-existing
> unrelated banking local-vs-UTC fails. **Open user/CLI actions:** push for Preview UAT; deploy
> admin-write via the Supabase CLI (imports _shared; not redeployed via MCP) so the live function
> carries the FEAT-002/003/004/005 actions + the FEAT-006 window + AAL2 gate; first Super Admin seed
> + real MFA device + 2nd approver; client Entra tenant details + native provider enable (SSO stays
> enforced=false per District until pilot acceptance + cutover); DHO migrations/import-* still BLOCKED
> on a disposable-stack RLS regression. See `.agents/tasks/ho-superadmin-entra/FINAL-REPORT.md`,
> `phase6-e2e.md`, `migration-batches.md`.
>
> **FEAT-004 (prior):** Super Admin MFA
> (server AAL2) + independent approval + factor recovery. LIVE on `cwdyixafvylzgtpsfmwr`:
> migration `super_admin_mfa_approval` applied (super_admins lifecycle pending|active|suspended|
> revoked; super_admin_approvals ledger with DB CHECK approver<>operator + super-admin-only RLS;
> 7 service_role-only workflow RPCs that re-check is_super_admin and forbid self-approval;
> my_super_admin_status() self-only probe). Advisors clean (one intended my_super_admin_status
> WARN; no new ERRORs). SYNTH DO-block (RAISE-aborted, nothing persisted) verified all invariants:
> activation pending->active, self-approve blocked 22023, approver<>operator CHECK 23514, factor
> recovery suspends then a different super restores, non-super direct calls 42501. Server AAL2 gate
> added to admin-write + import-* (source + committed). Client: TOTP enrolment, pending-approvals
> UI, sign-in lock notice for pending/suspended operators, audited approve/reset/revoke.
> BLOCKERS (user/toolchain): live MFA enrolment needs a real device + 2nd human approver + the
> first super admin seeded; **deploy admin-write via the Supabase CLI** (now imports _shared, not
> redeployed via MCP — zero live exposure until a super admin exists). FEAT-003 blockers unchanged
> (the two DHO migrations + reauth still unapplied; import-* undeployed).
>
> **FEAT-003 (prior):** Morriscom Super Admin tier (above HO), super-admin-only DHO imports
> (re-authored from the patch), read-only View-as lens. LIVE: `super_admin_grant`
> (+ `super_admins_policy_initplan`), `admin-write` **v4** (gate = HO OR is_super_admin;
> + list/grant/revoke_super_admin). See `.agents/tasks/ho-superadmin-entra/` (FEAT-00x.json +
> migration-batches.md).

**Repo / branch**
- Repo: `github.com/jamo74git/jw-cashbook-v4` (also OneDrive-synced).
- Working branch: `feat/treasurer-dashboard-v1`. Pushed tip = `8615ea15` (origin). Local tip is
  `dd3c5ebb` (admin-write HO User Management fix) — **NOT pushed**; user must push to deploy the
  Vercel Preview for UI UAT. Use `git log` to confirm.
- `main` = `d34a3f51` (older Node build; it is the Vercel **Production** branch).
- Pre-production. App has NOT launched. First demo: **November 2026**. A full
  functional retest follows the current hardening work.

**Vercel Preview URL** (stable branch alias, redeploys on each push):
https://jw-cashbook-v4-git-feat-treasurer-dashboard-v1-mcom1.vercel.app/

**Demo invitation received (2026-11-23).** The user will NOT demo on seed data. The demo
needs tested, realistic data, and more features still need building. Scope and date to be
confirmed with the user. UAT on the Preview is in progress.

**Backend** — dev/demo project `cwdyixafvylzgtpsfmwr` (labelled "PRODUCTION" in the
dashboard, but that does NOT mean live). Preserve its objects + test data. Do not apply
schema/policy/bucket changes or deploy unless a task explicitly authorises it.

**Edge Functions deployed on `cwdyixafvylzgtpsfmwr`:** `verify-turnstile` (v1, verify_jwt=false)
and `admin-write` (**v4**, verify_jwt=false; gate = active HO **OR** is_super_admin(uid)). admin-write
actions: list_users, create_user, update_user, create_officer, update_officer, create_hierarchy,
update_hierarchy, create_congregation, update_congregation (v2), update_overseership_sage (v3),
list/grant/revoke_super_admin (v4 — separate path, RPCs re-check is_super_admin). The import-*
functions are NOT deployed (blocked; see FEAT-003 note above).

**HO congregation create/edit — FIXED (FEAT-001, authorised ho-superadmin-entra task).** No
longer blocked: `ho_create_congregation`/`ho_update_congregation` SECURITY DEFINER RPCs
(service_role-only, in-RPC District authority) called by admin-write; CongregationsScreen routes
through adminApi. Live-verified (in-scope create/reopen, out-of-scope 42501, no orphan node).

**Applied + recorded migrations** (all live on the dev/demo backend, verified):
- `20261102210349_officers_interim_fields`
- `20261105110000_signoff_foundation`
- `20261105120000_two_person_signoff`
- `20261105130000_tranche4_proof_access`
- `20261105140000_banked_cash_deposit`
- `20261105150000_fix_guard_enum`
- `20261209120000_ho_create_congregation` (FEAT-001)
- `20261209130000_overseership_sage_meta` (FEAT-002; adds sage_updated_by/at only)
- `20261209131000_set_overseership_sage` (FEAT-002; service_role-only writer RPC)
- `super_admin_grant` + `super_admins_policy_initplan` (FEAT-003; super_admins table +
  is_super_admin() + super-admin-only RLS + service_role-only management RPCs)
- `20261209142000_super_admin_mfa_approval` (FEAT-004; super_admins lifecycle pending|active|
  suspended|revoked + super_admin_approvals ledger + 7 service_role-only workflow RPCs +
  my_super_admin_status() self-only probe)
- `20261209150000_district_sso_scaffolding` (FEAT-005; sso_connections + district_sso_connections,
  both RLS super-admin-only; my_district_entra_gate() self-scoped probe; 4 service_role-only
  management RPCs; enforced=false default)
- FEAT-006: NO new migration — the active+start+expiry grant-date predicate was already present in
  the applied FEAT-001/002 RPCs + the FEAT-003/DHO reference functions (verified live). FEAT-006
  only aligned admin-write's HO lookup + client getUserAccess() to the same window.
- NOT YET APPLIED (authored/committed, blocked on disposable-stack RLS regression):
  `20261128200000_dho_imports`, `20261128201000_dho_import_reference_rls` (DHO patch),
  `20261209141000_dho_import_super_admin_reauth` (FEAT-003 super-admin re-authorisation)

**Verified this cycle (authenticated UAT via Auth REST + MCP read-only):**
- Two-person sign-off: submit RPC works; direct status UPDATE denied by trigger guards;
  ineligible signer roles denied; same signer twice denied; two distinct eligible
  auditors → AuditApproved; Chairperson-acting path works; submitter cannot self-sign.
- Tranche 4 proof scoping: treasurer can act on own-congregation proof, denied on another
  congregation's proof.
- Banked-cash deposit model live (per-service or same-week combined slip; cross-week
  spanning blocked by trigger). `review_ready` gates on `congregation_settings.proof_mandatory`.
- Guard-enum bug FIXED: guard triggers used `coalesce(old.status,'')` which coerced `''`
  to the `period_status` enum and broke every status update — rewritten to
  `old.status is distinct from '<Status>'::public.period_status`.
- `get_advisors` security: no ERRORs (standing WARN/INFO items noted under Open items).
- Test-period cleanup verified: 3 throwaway periods deleted, cascades clean.

**Demo-mode setting:** both seeded congregations have `proof_mandatory = false` (proof
optional) — matches client default + demo intent. The production default is an OPEN
launch decision (see Open items).

**Pending / next**
1. User runs client-UI UAT on Vercel (Preview). Await the testing report.
2. After a good report, merge `feat/treasurer-dashboard-v1` → `main` (Production cutover).
3. `PROGRESSIVE_DISPATCH_ENABLED=false` stays until reconnect/shared-device sync verified.

**New-device setup dependencies (NOT in git — must be re-provided locally):**
- `.env.local` — Supabase URL + anon key for local dev, and `SUPABASE_ACCESS_TOKEN`
  (project-scoped) used by the Supabase MCP tooling. Values live only in local
  `.env.local` (gitignored). `.env.production` (public URL + anon key) IS committed.
- Applying DDL with DROP/DELETE: the IDE auto-cancels destructive MCP statements, so the
  USER runs drop-containing migrations in the Supabase **SQL Editor**; the agent applies
  non-destructive parts via MCP and then records/verifies.
- Shared test-user passwords are being ROTATED — do not rely on any password in old notes.

**Local working-tree notes:** `src/audit/ProofLink.tsx` has a pre-existing whitespace-only
uncommitted change — leave it untouched. Baselines: vitest 338 pass (Phase 3 added 13 auditRelay
tests on top of the 325 below) (phase12-review fix #2 added
4: offlinePinEligibility pickOfflineEligibleAccess 2 + activateOffline per-assignment 2; the
offlineAuditHandoff finding-1 test was extended, not added); lint = 1 pre-existing error
(`_params` unused in `captureRepo.ts`) + 6 warnings; typecheck 0.

**Specs authored, NOT built, migrations NOT applied (revised 2026-11-27; awaiting user decisions)**
- `.kiro/specs/expense-payment-source` (revision 6) — exactly two expense sources (cash from collections, pre-paid by a
  named officer; no third option, no per-line Notes; Burial carries no officer), Invoice No., forced expense proof, cash
  balance rule, and NEW: expense categories (about 6, HO/DHO-managed at District or Apostleship scope, built-in "Other" with a
  short description, six synthetic defaults). Open decisions D1-D21 (design.md section 21); D8 first (decides whether
  `20261124095000_payment_type_cashbanked.sql` stands alone). New: D18 replace vs merge of category lists (build default replace,
  answer together with O1), D19 digit-run guard on the Other text, D20 category required, D21 category reports.
- `.kiro/specs/burial-notice-and-trend` (revision 3) — now ONE generalised notice mechanism with a notice type key (Burial,
  Expenses): one table `scope_notice`, one edit screen `/ho/notices`, one Edge action pair, one Dexie store; also Burial proof
  exemption, 12-month Burial trend vs prior year, Chairperson/Elder faithfulness page. Open decisions O1-O18 (design.md section 17);
  O13 partly resolved; new O17 (extra notice surfaces) and O18 (Default Expenses wording).
- **Resolved by the user 2026-11-27:** all roles read notices, Secretary included (read-only Notices panel on the Secretary
  reports screen, RD1); the Elder also sees the Burial trend, totals only (RD2); the Expenses notice follows the Burial
  notice process exactly (RD3); no per-line Notes column on expenses (RD4).
- Still open, to answer together: notice precedence O1 ("most specific overrides broader" vs show all, build default show all,
  cap 3) and category replace-vs-merge D18.
- Read-only backend facts used (SELECT only, no writes): `level_type` values are title case; `user_hierarchy_access.start_date` is
  `timestamptz`; the Elder access row is `scope_level='Eldership'`, `congregation_id` NULL, `hierarchy_id` = congregation
  `eldership_id`; congregation-scope rows use `hierarchy_id` = `congregations.hierarchy_id`; no Secretary access row exists in the
  test data (Secretary read path proven only on a stack).
- Authored migrations (unapplied; disposable stack / RLS gate first), in apply order: `20261124095000_payment_type_cashbanked`,
  `20261124100000_expense_payment_source`, `20261124110000_scope_notice` (renamed from `..._burial_notice`; adds shared scope
  helpers), `20261124115000_expense_category` (new), `20261124120000_burial_proof_exempt`, `20261124130000_burial_monthly_totals`
  (Elder branch, output columns `yr`/`mo`). None has been parsed by Postgres.
- Implementation order is interleaved across the two specs (see the "Cross-spec order" note in both tasks.md files).
**Open items to carry forward**
- Answer the spec open decisions above (expense-payment-source D1-D21; burial-notice-and-trend O1-O18; D18 and O1 together).
- Production `proof_mandatory` default decision (currently demo = false).
- Enable Supabase leaked-password protection before launch (currently off).
- `get_week_number` function has mutable search_path (pre-existing WARN).
- Rotate the shared test-user passwords; optional `cashbook_op_ledger` cleanup.
- User-access provisioning pilot (Elder → Overseer → DHO) dependency.
- Officers Fund — separate workstream, not yet started.

---

## SESSION JOURNAL  (newest first)

### 2026-12-11 — tender-financial-readiness FINAL readiness report (no code/data/deploy change)
- Compiled `.agents/tasks/tender-financial-readiness/final-report.md` from the phase
  hand-offs (environment, Phase A, Phase B inventory + seed plan, Phase C, Phase D). Pure
  consolidation — no app code, no data, no schema change; no push/merge/deploy.
- Headlines: env = dev/demo `cwdyixafvylzgtpsfmwr` (confirmed 3 ways); Phase A checks
  1/2/3/5 PASS, check 4 GAP only for Apostle (deferred, not auto-fixed); Nov-2026 data
  present-vs-added tabulated (60→92 periods, +124 lines, +66 attachments, +66 proof PNGs,
  0 orphans); burial-only Pine Vale PM W3 (Nov 15) + 2× R0 Alder Creek/Elm Terrace PM W4
  (Nov 22), all AuditApproved; Sept = complete-month demo, Nov = realistic in-progress;
  R0 regression PASS (vitest 338); proof bytes outstanding = NONE.
- Outstanding decisions before Thu 17 Dec: optional narrow Nov UPDATE for a fully-complete
  November; Apostle landing; strict AM/PM grid vs on-demand; authenticated hosted/browser
  round-trip PENDING the user's push + Preview (no `feat/tender-financial-readiness` alias
  yet). Committed in a small docs commit.

### 2026-12-11 — tender demo data: Phase B inventory + Phase C/D Nov-2026 supplement (DATA WRITTEN)
- Phase B (read-only): inventoried the 9 congregations / 3 Overseerships and the 60
  existing periods; wrote `phaseB-inventory.md` + an INSERT-only/idempotent/SYNTH-tagged
  `phaseB-seed-plan.md`; paused at the DATA-WRITE GATE. User gave go-ahead (approve grid,
  Option A proofs, Sept = complete-month narrative, no Nov UPDATE).
- Phase C (authorised write to `cwdyixafvylzgtpsfmwr`): one atomic statement added **32
  Nov-2026 periods (16 AM + 16 PM), 124 line items, 66 attachment rows**; a PowerShell step
  uploaded **66 synthetic proof PNGs** to `cashbook-proofs` via the Storage API (service-role
  key read from `.env.local` at runtime, never logged). Totals: periods 60→92, lines
  415→539, attachments 22→88 (the 22 pre-existing are all July 2026, untouched). All
  synthetic rows SYNTH-tagged. No existing row changed; no purge/duplicate.
- Scenarios (verified in-DB): burial-only Pine Vale PM W3 (Nov 15, AuditApproved, Burial-only
  via normal capture); explicit R0 ×2 Alder Creek + Elm Terrace PM W4 (Nov 22, AuditApproved,
  0 lines). Realism: high W1/W5, low W2/W3 (several no-expense), medium W4, PM<AM, Westrand
  leaner. Completeness view: Sept 2026 all-approved (complete-month demo); Nov 2026 none
  all-approved (realistic in-progress). The insert-only "complete November" conditional did
  not fire (all congregations had a pre-existing non-approved Nov period; Nov UPDATE not
  authorised).
- Phase D: no app code changed → `npx vitest run` = **338 pass / 44 files** (R0, zero-line
  sync, status-flow all green). Burial-only confirmed to require the normal capture workflow,
  not the zero-line R0 path. Report: `phaseCD-report.md`. NO push / merge / deploy.

### 2026-12-11 — tender-financial-readiness setup (branch + baselines; no code change)
- Confirmed on branch `feat/tender-financial-readiness` with HEAD == baseline commit
  `078914f5` (approved tip of `feat/treasurer-dashboard-v1`). Recorded as the baseline.
- Environment confirmation (required before any data change): `.env.production` and
  `.env.local` both point `NEXT_PUBLIC_SUPABASE_URL` at `cwdyixafvylzgtpsfmwr.supabase.co`;
  MCP `get_project(cwdyixafvylzgtpsfmwr)` → `jw-cashbook-v4`, `ACTIVE_HEALTHY`, the
  designated pre-production dev/demo backend. Target = demonstration environment.
- Baselines (no code touched): tsc 0; eslint 1 pre-existing error + 6 warnings; vitest 338
  pass; vite build ok — all match expectations. Recorded in
  `.agents/tasks/tender-financial-readiness/environment.md`.
- Left the pre-existing `src/audit/ProofLink.tsx` whitespace change untouched. No push,
  no merge, no deploy. Committed PROJECT-LOG.md + environment.md only.

### 2026-12-11 — offline-pin-relay FINAL REPORT (task close-out; no feature code change)
- Produced `.agents/tasks/offline-pin-relay/FINAL-REPORT.md`: Phase 0 verdict (relay by
  "whoever reconnects" is NOT server-verifiable; finalisation requires the Auditor's own
  authenticated session calling `cashbook_review_decision`); files-changed + commit SHAs
  (`7482aff2`…`f6e18631`); migration/Edge = NONE applied (gate not triggered, server
  chokepoint already live); per-test PASS/BLOCKED/UNVERIFIED (end-to-end reconnect is
  Preview/CLI-pending — connector can't mint JWTs); verbatim quotes of the live
  `cashbook_review_decision` / `cashbook_review_ready` bodies; the 5 non-blocking
  phase3-review findings.
- Leaked-password protection: confirmed read-only against Supabase docs — available on Pro
  Plan and above only; org is Free tier so the dashboard does not expose an enable-able
  toggle. Reported as status, not a change (connector cannot alter Auth config).
- Both review gates APPROVED. No push, no merge, no deploy. Committed FINAL-REPORT.md +
  PROJECT-LOG.md only; left the pre-existing `src/audit/ProofLink.tsx` whitespace change
  untouched.

### 2026-12-10 — offline-pin-relay PHASE 3 (reconnect sync relay + server verification; client-only)
- No `phase3-review.json` present → implemented the approved Phase 3 task (loop ends at
  verdict APPROVED). One commit on `feat/treasurer-dashboard-v1`; CLIENT-ONLY, no backend
  migration, no live write, no push, no deploy.
- Read-only live inspection of `cwdyixafvylzgtpsfmwr` (`pg_get_functiondef`, permitted):
  confirmed `cashbook_submit_period` / `cashbook_review_decision` / `cashbook_review_ready`
  are deployed. `review_decision` is byte-identical to migration 20261105120000; `review_ready`
  is the newer proof-mandatory + banked-cash-slip version; submit returns server_revision +
  capture_generation. Reused exactly → HARD MIGRATION GATE not triggered.
- Build: `src/utils/auditRelay.ts` (actor-isolated dispatch mirroring syncActor; intent state
  machine; content-match guard; stable op-id idempotency; error→flag classification; ordered —
  capture/proofs first, then approval). `captureRepo`: `recordOfflineAuditApproval` freezes the
  intent op-id/reviewed-revision/content-hash; new `confirmOfflineAuditForSync` (in-session
  WYSIWYS confirmation, fail-closed). `syncEngine`: persists submit's server_revision/
  capture_generation; dispatches the actor's confirmed intents at the end of an actor-scoped
  run. UI: `OfflineAuditRelayPanel` on the online AuditDashboard with distinct visible states.
  Additive Dexie fields only (no schema-version bump).
- Offline Auditor decision = DRAFT INTENT; finalised only in the Auditor's own authenticated
  session via `cashbook_review_decision` (origin from `auth.uid()`, never Dexie PIN/user-id).
  Changed submission → `content_changed` flag (RPC never called); server refusal → mapped flag;
  never silently approved. Both reconnect orders handled idempotently (Auditor-first holds as
  `waitingForSync` until the capture syncs). Two-person rules unchanged.
- Tests (+13, `src/utils/auditRelay.test.ts`): ordering (decision before upload → held, then
  finalises), unconfirmed held, completing approval, idempotent no-op + stable op-id, changed
  submission flagged, verification failure flagged + recoverable, actor isolation + fail-closed.
  Checks: tsc 0; vitest 338 pass; eslint baseline (1 pre-existing error + 6 warnings); vite build ok.
- PENDING (connector can't mint user JWTs / invoke Edge Functions): authenticated hosted run of
  the full shared-device reconnect (both orders). Server logic live + prior authenticated-UAT'd;
  client relay logic proven by unit tests. See `phase3-final-report.md` + `phase3-backend-log.md`.

### 2026-12-10 — offline-pin-relay phase12-review fix iteration #2 (findings 1–2; 3–4 accepted)
- `phase12-review.json` verdict CHANGES_REQUESTED again → fixed findings 1 & 2; LOW findings 3 & 4
  accepted as-is per `USER-DECISION-finding1.md` (local anchor is a non-authoritative marker; the
  required-proofs/pre-anchor enforcement is Phase 3 server verification, out of scope this loop).
  One commit `b21d8d0d` on `feat/treasurer-dashboard-v1`; client-only, no backend/migration/deploy.
- Finding 1 (MED, Auditor-only per user decision): new matrix helper `canRecordOfflineAuditApproval()`
  (`audit.approve` `A` only) gates `recordOfflineAuditApproval` + the OfflineAuditReview approve button.
  Elder/Chairperson `O` override holders refused offline (invariant #6 — no unlogged override); they
  approve online under the existing workflow. No role strings (steering #1).
- Finding 2 (MED, per-assignment): new `pickOfflineEligibleAccess()` picks the first offline-eligible
  assignment across ALL active rows (deterministic, fail-closed). `activateOffline` +
  `revalidateOnReconnect` fetch all active rows and bind the credential to the eligible assignment;
  `LoginForm` resolves it into new `ctx.offlineAccess` and `LoginPage` caches the offline profile for
  that assignment. A mixed-role user (e.g. Treasurer in A, Secretary in B) now resolves to their
  eligible congregation instead of whichever non-deterministic primary row won.
- Tests +4 (pickOfflineEligibleAccess ×2, activateOffline per-assignment ×2); offlineAuditHandoff
  finding-1 test extended to assert Elder/Chairperson refused + Auditor admitted; two auth test mocks
  made thenable for the multi-row access query. Checks: tsc 0; vitest 325 pass; eslint baseline
  (1 pre-existing error + 6 warnings); vite build ok. Phase 3 still NOT built. Loop ends at APPROVED.

### 2026-12-10 — offline-pin-relay phase12-review fix iteration (findings 1–4)
- `phase12-review.json` verdict was CHANGES_REQUESTED → fixed all 4 findings. One commit
  `a1c653d6` on `feat/treasurer-dashboard-v1`; client-only, no backend/migration/deploy.
- Finding 1+2 (HIGH): AppHeader offline-PIN menu now gated by `isOfflinePinEligible(identity.role)`
  (same matrix question as sign-in/picker/unlock, steering #1). HO/Apostle/Overseer/Secretary no
  longer see offline-PIN setup; removes the ineligible-role `activateOffline` path that dropped the
  live Supabase session via signOut behind an error toast.
- Finding 3 (MED): froze a deterministic content fingerprint at submit (`submittedContentHash`,
  set in `submitPeriod` + `confirmR0NoTithing`; financial content only, proof-upload fields excluded).
  `recordOfflineAuditApproval` re-checks it and fails closed (`content_changed`) on local drift, so
  the Auditor approves the EXACT submitted version; also the client-side anchor for Phase 3. The
  capture UI already locks a Submitted period (`isPeriodEditable` → Draft/Rejected only).
- Finding 4 (LOW): documented the single-cached-congregation offline audit scope limit in
  `OfflineAuditReview` (not full multi-scope; reconnect resolves the rest).
- Checks (this commit): tsc 0; vitest 321 pass (+3 content-anchor tests); eslint baseline (1
  pre-existing error + 6 warnings); vite build ok. Phase 3 still NOT built. Loop ends at APPROVED.

### 2026-12-10 — offline-pin-relay Phases 1 + 1b + 2 (client-only; no backend change)
- No `phase12-review.json` present yet → implemented the approved tasks (loop ends at
  verdict APPROVED). All on `feat/treasurer-dashboard-v1`; no push, no deploy, no migration.
- **Phase 1b** (`7482aff2`): Burial capture date now uses `localTodayISO()` (device-local)
  instead of the UTC `TODAY()`, matching the future-date guard; prevents a wrong calendar
  day in the local-midnight..UTC-midnight window. Deterministic, TZ-independent SAST (UTC+2)
  regression tests (local midnight + month-end) + an addLineItem Burial assertion. Burial-only.
- **Phase 1** (`803bf22f`): one matrix row `offline.pin_eligible` + `isOfflinePinEligible()`.
  Code encodes the rule: "V" = Treasurer/Chairperson/Auditor; "O" = Elder gated on
  capture.create (matrix-routed, no role strings); "-" = HO/Apostle/Overseer/Secretary online
  -only. Sign-in, the account picker, PIN unlock and offline reference/financial caching all
  consult it; fail-closed (activateOffline refuses + signs out, unlockOffline re-checks,
  getOfflineUsers filters). Secretary excluded from setup/picker/caching. Super Admin MFA
  (AAL2) untouched. Tests: per-role eligibility, Elder-with/Auditor-without capture, mixed-
  role/multi-assignment picker, Secretary excluded.
- **Phase 2** (`6e7d42b6`): shared-device offline audit handoff (LOCAL only, no upload).
  Additive `LocalPeriod.offlineAudit*` fields (no schema version bump). `getLocalAuditQueue`
  (submitted-only, in-scope, fail-closed) + `recordOfflineAuditApproval` (decision under the
  AUDITOR's identity; leaves capturedByUserId + localStatus/syncAttempts + line items/proofs
  untouched; guards: audit.approve role, in-scope, Submitted, no self-review). `OfflineAuditReview`
  UI on the AuditDashboard offline branch; proofs rendered from local blobs. Tests (10) cover
  Treasurer→Auditor switch preserving both queues + identities, mixed roles, multi-congregation,
  and every fail-closed guard.
- **Phase 3 NOT built** (reconnect relay + server-side origin/authority verification) — gated
  on separate user sign-off per the brief.
- Checks: tsc 0; vitest 318 pass; eslint baseline (1 pre-existing error + 6 warnings); vite build ok.

### 2026-12-09 — ho-superadmin-entra converge-review fix iteration (findings 1–3)
- Verdict CHANGES_REQUESTED → fixed all 3 findings. Commits f8d4bfd5 (finding 1) + f6b2dd6e (findings 2,3).
- Finding 1: `assert_scope` now also requires `auth.jwt()->>'aal'='aal2'`, so AAL2 holds on the direct
  PostgREST import path, not just the Edge handler (migration 20261209141000, still in the BLOCKED DHO batch).
- Finding 2: `super_admin_grant` fails closed (SUPER_ADMIN_USE_APPROVAL_WORKFLOW) once any active Super
  Admin exists; removed client "Grant now" button + `grantSuperAdmin`. Subsequent operators use begin/approve only.
- Finding 3: added self-only `is_super_admin_self()`, repointed the 4 super-admin/SSO RLS read policies at
  it via ALTER POLICY, revoked `is_super_admin(uuid)` execute from authenticated → closes the status oracle.
- New migration `20261209160000_super_admin_grant_hardening.sql` (DROP-free). Local: typecheck 0, lint
  baseline, test 295/295, build ok. MCP apply was hard-blocked by the IDE production-write guard (not
  worked around); the user applied it in the Supabase SQL editor — success. get_advisors (security)
  post-apply: 0 ERRORs, finding 3 confirmed closed live (is_super_admin(uuid) no longer authenticated-
  executable). Findings 2 & 3 LIVE; finding 1 stays with the blocked DHO batch (no live exposure).

### 2026-12-09 — ho-superadmin-entra FEAT-005 + FEAT-006 (District Entra scaffolding; grant-date window; task complete)
- **FEAT-005** APPLIED migration `20261209150000_district_sso_scaffolding` (sso_connections +
  district_sso_connections, RLS super-admin-only; my_district_entra_gate() self-scoped probe; 4
  service_role-only management RPCs with District-node structural check; enforced=false default).
  admin-write gained 4 super-admin-only District Setup actions (source + committed). 13 new unit
  tests (shared-tenant isolation + resolveAccess-inert-when-nothing-enforced). SYNTH RAISE-aborted:
  non-District 22023, non-super 42501, enforced defaults FALSE. Advisors: 0 ERRORs (one intended
  my_district_entra_gate WARN; 3 INFO FKs on the new tables).
- **FEAT-006** — consistent grant-date window across every privileged path. admin-write HO lookup +
  `getUserAccess()` now require active AND start_date<=now AND (end_date is null OR end_date>=now);
  open-ended grants preserved. NO new migration — the predicate was already live in the FEAT-001/002
  RPCs + FEAT-003/DHO functions (confirmed via pg_get_functiondef). Live-verified read-only + RAISE-
  aborted DO block (nothing persisted; demo data intact): current/open-ended ALLOW, future/expired/
  revoked DENY at both the predicate and the live `set_overseership_sage` RPC. Advisors final sweep:
  0 ERRORs, no new findings. Local suite: typecheck 0, lint baseline (1 pre-existing error + 6
  warnings), build ok, test 293 pass / 2 pre-existing unrelated banking local-vs-UTC fails.
  Commit `7721bd55` (code). FINAL-REPORT.md + phase6-e2e.md written.
- **Open user/CLI actions:** push for Preview UAT; **deploy admin-write via the Supabase CLI**
  (imports _shared — not redeployed via MCP) to make the live function enforce the new window and
  expose the FEAT-002/003/004/005 actions; seed the first Super Admin + real MFA device + 2nd
  approver; provide client Entra tenant details + enable the native provider (SSO stays enforced=false
  per District until pilot acceptance + cutover); DHO migrations/import-* remain BLOCKED on a
  disposable-stack RLS regression. Live-release/full functional retest remains with the user.

### 2026-12-09 — ho-superadmin-entra FEAT-004 (Super Admin MFA/AAL2 + independent approval + recovery)
- Migration `20261209142000_super_admin_mfa_approval` APPLIED live: super_admins lifecycle widened
  to pending|active|suspended|revoked (is_super_admin unchanged = active-only); super_admin_approvals
  ledger (DB CHECK approver<>operator, super-admin-only RLS, no client mutation); 7 SECURITY DEFINER
  service_role-only workflow RPCs (list/begin/approve activation|factor_reset|revocation; each
  re-checks is_super_admin + forbids self-approval); my_super_admin_status() self-only status probe.
- Advisors clean: no new ERRORs; +1 intended WARN (my_super_admin_status authenticated-exec, self-only);
  perf +1 INFO FK + 1 INFO unused index (fresh table); auth_rls_initplan stays 18. Rollback recorded.
- SYNTH-FEAT004 (single atomic DO block, RAISE-aborted, nothing persisted): activation pending->active;
  self-approve 22023; approver<>operator CHECK 23514; factor recovery suspends->different-super restores;
  non-super direct calls 42501. super_admins/super_admin_approvals both 0 rows after (demo data intact).
- Server AAL2 gate (source + committed): shared _shared/superadmin-auth.ts (decodeJwtAal +
  authorizePrivilegedWrite, fail-closed); admin-write requires aal2 for any Super Admin incl. inherited
  HO (plain HO keeps aal1) + 7 new workflow actions; import-* read token aal and require aal2 (403).
- Client: MfaEnrollment (TOTP), SuperAdminScreen pending-approvals + factor-reset/revocation + audited
  approve/reset/revoke, SuperAdminLockNotice at sign-in for pending/suspended operators (grant-driven).
- Checks: typecheck 0; lint baseline; build ok; test 280 pass / 2 fail (PRE-EXISTING unrelated
  captureRepo.banking UTC-vs-local midnight flake). New AAL2 unit tests pass.
- BLOCKERS: live MFA device + 2nd human approver + seed first super admin; deploy admin-write via
  Supabase CLI (imports _shared — not MCP-redeployed; zero live exposure until a super admin exists).

### 2026-12-09 — ho-superadmin-entra FEAT-003 (Morriscom Super Admin, DHO imports re-auth, View-as)
- Applied DHO patch unmodified as starting point (commit f8a57562): ImportsScreen,
  AcceptInvitationPage, import-* functions + _shared, migrations 20261128200000/201000,
  tests/imports, edits to App/HOAdminLayout/client.ts/config.toml.
- Super Admin tier (commit 1392a6aa): `super_admins` + `is_super_admin()` + super-admin-only
  RLS + service_role-only `super_admin_list/grant/revoke` RPCs. admin-write gate extended to
  HO OR is_super_admin; separate list/grant/revoke_super_admin actions (HO can never reach).
  Imports moved OFF the HO cell to the Super-Admin-only `/superadmin` route; HO sidebar links
  super-admin-gated. View-as read-only lens (ViewAsProvider + banner + SuperAdminScreen entry;
  VIEW_AS_ENTER/EXIT audit under the real identity; never elevates — RLS stays on real id).
  Import re-auth migration re-points assert_scope/dho_import_apostleships onto is_super_admin
  (preserves apostleship-under-district + invite state machine); dho_districts left intact for
  reference RLS.
- LIVE on cwdyixafvylzgtpsfmwr: migration `super_admin_grant` + `super_admins_policy_initplan`
  applied; advisors no new ERRORs (one intended is_super_admin WARN); SYNTH begin/rollback
  verified (grant/revoke/list/is_super correct; non-super -> 42501; self-revoke -> 22023;
  0 rows persisted); admin-write redeployed v4. `node tests/imports/check.mjs` PASS on PGlite
  PG17.5 (temp pglite, no lockfile drift); deno test skipped (no Deno).
- BLOCKED (not applied live): DHO migrations 20261128200000/201000 + reauth 20261209141000 —
  HIGH-blast-radius reference RLS needs a disposable-stack effective-RLS/capture/sync/login/
  audit regression the connector can't run; import-* not deployed. USER must seed the first
  super admin via the SQL editor. Local suite: typecheck 0 / lint baseline / test 273 / build ok.

### 2026-12-09 — ho-superadmin-entra FEAT-001 + FEAT-002 (congregation RPCs, Sage settings + export)
- FEAT-001: server-side HO Create/Reopen Congregation. Migration `20261209120000` added
  `ho_create_congregation`/`ho_update_congregation` (SECURITY DEFINER, service_role-only,
  in-RPC District authority -> 42501). admin-write v2 (+create/update_congregation);
  CongregationsScreen routes through adminApi (no direct client insert/update). Live-verified
  via SYNTH begin/rollback (in-scope create+update PASS, out-of-scope 42501, 0 orphan nodes).
- FEAT-002: Overseership Sage settings + Sage-coded export. Two small migration batches
  (get_advisors after each, no new ERRORs): `20261209130000` added only `sage_updated_by`/
  `sage_updated_at` (10 code cols already live from 20261208141622); `20261209131000` added
  `set_overseership_sage` (SECURITY DEFINER, service_role-only, 42501 gate, writes 10 TEXT
  codes verbatim/leading-zeros, stamps updater/at). admin-write v3 (+update_overseership_sage).
  New `admin.sage_settings` matrix key (HO 'M'); `/ho/sage` SageSettingsScreen (matrix-gated);
  `src/lib/sageExport.ts` builds a reconciled, code-tagged CSV (section->account map, Officers'
  Fund zero/flagged, optional slots need label+code, missing-code flagged, papaparse
  escapeFormulae) + `sageExport.test.ts` (5 tests). Live SYNTH verify (begin/rollback):
  in-scope write PASS with leading zeros preserved + updater/at stamped; out-of-scope 42501;
  nothing persisted.
- Only new advisor: INFO unindexed FK `overseerships_sage_updated_by_fkey` (stamp col, no
  index warranted). typecheck 0 / lint baseline / 269 tests / build ok.
- PENDING USER: admin-write HTTP gate round-trip + Vercel Preview /ho/sage click-through
  (connector cannot mint a user JWT). PENDING FINANCE: final Sage import layout unvalidated.
  PRODUCT: no pre-existing cashbook export existed — the export surface was built as a
  per-Overseership CSV on /ho/sage; confirm intended surface with the user.

### 2026-11-28 — HO User Management regression fixed (admin-write deployed)
- Root cause: the Next.js->Vite migration (`70b5e705`) moved HO admin writes from `/api/admin/*`
  to the `admin-write` Edge Function but never deployed it AND ported only the two hierarchy
  handlers. Live project had only `verify-turnstile`, so `functions.invoke("admin-write", ...)`
  returned 404 (the "Edge Function error" on the HO account); even deployed, the stub returned
  400 "Unknown action" for user/officer actions.
- Fix: rewrote `supabase/functions/admin-write/index.ts` as a 7-action router
  (`list_users`, `create_user`, `update_user`, `create_officer`, `update_officer`,
  `create_hierarchy`, `update_hierarchy`), ported faithfully from `f6145ff1 src/app/api/admin/*`,
  gate preserved verbatim. `create_user` derives `hierarchy_id` from `congregations.hierarchy_id`
  for congregation-scoped roles. Commit `dd3c5ebb` (one file; not pushed).
- Deployed `admin-write` to `cwdyixafvylzgtpsfmwr` (v1, verify_jwt=false) — the only authorized
  backend write. No migration, no RLS change, `verify-turnstile` untouched.
- Checks: tsc 0 errors; eslint baseline (1 pre-existing error + 6 warnings); vitest 264 pass;
  vite build ok. Live gate smoke: OPTIONS 200; no-auth 401; invalid-bearer 401; non-HO 403
  (list_users + create_officer); HO list_users 200 (34 users, correct shape).
- NOT done (needs user decision/authorization): congregation create (RLS/schema, see CURRENT
  STATE); synthetic create user/officer end-to-end (no Docker/supabase CLI for a disposable stack
  — handed to Preview UAT); bulk-import (functions + 2 migrations absent from this branch and the
  live project — deployment still owed before pre-go-live setup).
- Next: user pushes `feat/treasurer-dashboard-v1` to redeploy the Preview, then UAT `/ho/users`.

### 2026-11-28
- Bug 1 (online loading): created `src/utils/serverPeriodSync.ts` — fetches
  `cashbook_period` + `cashbook_line_item` from Supabase and reconciles into Dexie
  without duplicating rows or upload-queue entries; preserves pending/failed rows and
  proof blobs. Called in `TreasurerDashboard` and `CapturePage` init effects (guarded
  by `navigator.onLine`). `CapturePage.resolvePeriod` now checks Dexie by naturalKey
  first, then queries Supabase, before creating a Draft. 10 new tests in
  `src/utils/serverPeriodSync.test.ts`.
- Bug 2 (empty Select Priest): `CapturePage` init now checks for an active Priest in
  the cache (not just non-empty officer list); refreshes once when online and no Priest
  found; surfaces `priestRefreshError` inline alert with a Retry button on failure.
  `CashbookForm` Members tab renders an explanatory message when offline with no
  Priests cached. 3 new regression tests in
  `src/capture/capturePage.priestRefresh.test.ts`.
- Commits: `bb7cc1fe` (Bug 1), `44c527dd` (Bug 2). Both on
  `feat/treasurer-dashboard-v1`. Not pushed (per task instructions).
- Checks run: `tsc --noEmit` 0 errors; `vitest run` 250 pass (13 new);
  `vite build` success; `eslint` baseline (1 pre-existing error, 6 warnings).

### 2026-11-27
- Revised the two unbuilt specs (documentation only, no code, no migration applied, no backend write, no push) for the user's
  additions: exactly two expense sources; no Notes column; a generalised notice mechanism (type Burial or Expenses, one table,
  one screen) with the Expenses notice above the expense line; expense categories as HO/DHO configuration with "Other";
  all roles read notices; Elder sees the Burial trend. Authored `20261124115000_expense_category.sql`, regenerated
  `20261124110000_scope_notice.sql` (renamed) and updated `20261124130000_burial_monthly_totals.sql`. Fixed the 5 NITs of the
  previous review. Read-only SELECTs on the dev/demo backend established the Elder and Secretary row shapes.
- Open decisions: D1-D21, O1-O18 (see CURRENT STATE); next: user answers (D8 first, then D18 with O1), then build on a disposable stack.
- Rev2 review fixes (docs and unapplied SQL only): the shared read rule `scope_district_readable` branch (c) now excludes role HO, so an HO
  with no `ho_district_assignments` row reads no notices or category rows (invariant 3); SQL test cases 7b/7c and 5b added; Spec 1 design
  section 30 index now lists the appendix order. Still open: D18 (REPLACE vs MERGE category lists, recommend REPLACE) and O1 (notice precedence, recommend show all, max 3).

### 2026-11-24
- Authored two specs (requirements/design/tasks) from UAT feedback: `expense-payment-source`
  and `burial-notice-and-trend`, plus five unapplied migration files. No code, no backend
  change, no push. Next: user answers open decisions, then build on a disposable stack.

### 2026-11-23
- Established cross-device continuity: added `.kiro/steering/project-continuity.md`
  (auto-loaded each session) + this `PROJECT-LOG.md`. Honest caveats recorded: steering
  file is the "memory" (agent has none across sessions); updates are per-session, not
  literally daily; git push is the real backup, not OneDrive; a new device must
  re-provide `.env.local` + access token.
- Backend state confirmed against reality: all six migrations live/verified; branch tip
  `72d22367` pushed; test-period cleanup confirmed clean.
- Next: user's Vercel client-UI UAT, then merge to `main`.
