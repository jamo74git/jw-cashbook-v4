# tender-financial-readiness — FINAL demonstration-readiness report

Branch: `feat/tender-financial-readiness` · Baseline commit: **`078914f5`** (approved
`feat/treasurer-dashboard-v1` tip) · Backend: Supabase **`cwdyixafvylzgtpsfmwr`**.
Demonstration date: **Thursday 17 December 2026**. **No push / merge / deploy performed.**

This report consolidates the phase hand-offs (environment, Phase A, Phase B inventory +
seed plan, Phase C, Phase D). It changes no code and no data.

---

## 1. Environment confirmation

Target = the designated pre-production dev/demo backend, **project ref
`cwdyixafvylzgtpsfmwr`**. Confirmed three ways before any data change:

- `.env.production` and `.env.local` both set
  `NEXT_PUBLIC_SUPABASE_URL=https://cwdyixafvylzgtpsfmwr.supabase.co`.
- Supabase MCP `get_project(cwdyixafvylzgtpsfmwr)` → name `jw-cashbook-v4`, org
  `hskivsonojglyvmwtemx`, region `eu-west-1`, status `ACTIVE_HEALTHY`, Postgres 17.
- `.kiro/steering/environment-context.md` identifies this ref as the pre-production
  dev/demo backend; the dashboard "PRODUCTION" label does **not** mean the app has launched.

Recorded baselines (captured with no code change, still held): `tsc --noEmit` 0 errors;
ESLint 1 pre-existing error (`_params` in `src/db/captureRepo.ts:830`) + 6 warnings;
`vitest run` 338 passed / 44 files; `vite build` ok.

---

## 2. Phase A — monthly submission + management visibility (5 checks)

No code was changed in Phase A; all findings are read-only traces. Checks 1, 2, 3, 5 PASS;
Check 4 PASS for Elder/Overseer/HO, GAP for Apostle.

| # | Check | Result | Note / fix |
|---|---|---|---|
| 1 | Submit only when every expected AM & PM period is server-confirmed AuditApproved | **PASS** | Gate (`ElderDashboard.tsx:348` / `ChairpersonDashboard.tsx:257`) requires no Draft/Rejected, no Submitted, ≥1 AuditApproved; UPDATE acts only on rows `.eq('status','AuditApproved')`, read live from Supabase. **No fix.** Caveat: app has no fixed "expected AM+PM grid" — periods are on-demand, so "expected" = "captured". |
| 2 | Missing / Draft / Rejected / partially-approved / unsynchronised block submission | **PASS** | Draft+Rejected → `inProgress`; partially-approved → `awaitingAudit>0`; nothing captured → `auditApproved===0` — each blocks. Unsynced local periods are invisible to the online authoritative path. **No fix.** Caveat: a never-created week cannot be detected (same on-demand-model limitation). |
| 3 | Explicitly submitted + audit-approved R0 periods count toward completeness | **PASS** | An approved R0 period is a zero-line `AuditApproved` row → lands in `auditApproved` bucket, satisfies `auditApproved>0`, never trips `inProgress`/`awaitingAudit`. **No fix.** |
| 4 | Elder / Overseer / Apostle / HO see synchronised month-to-date regardless of formal submission | **PASS (Elder/Overseer/HO); GAP (Apostle)** | All management reads query `cashbook_period` with no status filter → provisional shows alongside approved, live under RLS. **Apostle** lands on an empty `/review` (`OverseerReview` resolves by `overseership_id`, empty for an Apostleship node); data exists in `HOReview` (`apostleship_id` scope) but there is no clean Apostle home. A proper Apostle consolidated view was explicitly deferred — flagged as a decision, **not auto-fixed** (would be a feature, not a minimal correction). |
| 5 | Provisional visually distinguishable from formally submitted | **PASS** | Elder Governance uses colour-coded status columns (In Progress / Awaiting Audit / Audit Approved / Submitted to Overseer) + per-week status and "Not captured" badges; Overseer renders per-status colour badges. **No fix.** Minor caveat: aggregate money totals blend statuses; distinction is carried by adjacent status labels. |

**Fixes applied in Phase A: none.** The submission gate and the four management surfaces
behave as required for the demo personas; the Apostle landing and the strict-grid question
are product decisions, recorded below.

---

## 3. Historical demonstration data — ALREADY PRESENT vs ADDED

Phase C seeding was INSERT-only, idempotent, SYNTH-tagged. No existing row was updated,
deleted, purged or duplicated; no schema/policy/DDL change. Jul–Oct 2026 (41 periods) were
untouched — all additions are November 2026.

| Table | Already present (before) | Added (SYNTH) | After (verified) |
|---|---|---|---|
| `cashbook_period` | 60 | **+32** | 92 |
| `cashbook_line_item` | 415 | **+124** | 539 |
| `cashbook_attachment` | 22 (all July 2026) | **+66** | 88 |
| `cashbook-proofs` objects (SYNTH) | 0 | **+66** | 66 |

The previously-agreed historical dataset was **partially present** on arrival: Sept/Oct AM
periods existed for the DEMO congregations and September 2026 was already fully
AuditApproved, but November was thin (mostly W1 approved + W2 draft/submitted), AM-only,
with no PM services, no week-5, no November proofs, no burial-only period and no explicitly
flagged R0. Phase C supplemented exactly those gaps.

---

## 4. Period counts per congregation and month

Whole-DB total after seeding: **92 periods** across 9 congregations / 3 Overseerships.
Jul–Oct 2026 = 41 periods (unchanged). November 2026 = 51 periods:

| Congregation | Overseership | Nov total | Pre-existing | Added (SYNTH) | Services | Statuses |
|---|---|---|---|---|---|---|
| DEMO - Alder Creek | Pine Hills | 9 | 2 | 7 | AM/PM | AuditApproved, Draft |
| DEMO - Elm Terrace | Pine Hills | 7 | 2 | 5 | AM/PM | AuditApproved, Submitted, Draft |
| DEMO - Pine Vale | Pine Hills | 6 | 2 | 4 | AM/PM | AuditApproved, Submitted |
| DEMO - Maple Ridge | Willow Valley | 6 | 2 | 4 | AM/PM | AuditApproved, Submitted, Draft |
| DEMO - Silver Brook | Willow Valley | 5 | 2 | 3 | AM/PM | AuditApproved, Submitted, Draft |
| DEMO - Willow Heights | Willow Valley | 5 | 2 | 3 | AM/PM | AuditApproved, Submitted |
| DEMO - Cedar Glen | Westrand | 5 | 3 | 2 | AM/PM | AuditApproved, Submitted, Draft |
| Bosmont | Westrand | 5 | 3 | 2 | AM | Draft, Submitted |
| Newclare | Westrand | 3 | 1 | 2 | AM | Draft, Submitted |
| **Total Nov** | | **51** | **19** | **32** | | |

Realism confirmed in-DB: high tithing on W1 and W5 (AM W5 ≈ R11 400–12 100), low W2/W3
(≈ R2 300–2 750, several with zero Expenses), medium W4, PM below AM (≈ R5 100–5 550),
Westrand leaner/more draft-heavy than the two fully-DEMO Overseerships. PM services (absent
before Phase C) now exist for the six DEMO Pine Hills + Willow Valley congregations and
Cedar Glen.

---

## 5. R0 and burial-only scenarios — dates & statuses

| Scenario | Congregation | Service / Week / Date | Status | Content |
|---|---|---|---|---|
| **Burial-only** (≥1) | DEMO - Pine Vale | PM · W3 · **2026-11-15** | **AuditApproved** | 2 Burial lines = **R1 050**; zero tithing, zero expenses; `requestor_comment = 'SYNTH-BURIAL-ONLY'` |
| **Explicit R0 #1** (≥2) | DEMO - Alder Creek | PM · W4 · **2026-11-22** | **AuditApproved** | **0 line items**; `requestor_comment = 'SYNTH-R0 - No tithing this week'` |
| **Explicit R0 #2** (≥2) | DEMO - Elm Terrace | PM · W4 · **2026-11-22** | **AuditApproved** | **0 line items**; `requestor_comment = 'SYNTH-R0 - No tithing this week'` |

Both R0 periods are AuditApproved, so they count toward monthly completeness
(`v_congregation_month_status.approved_count`), and the `requestor_comment` flag
distinguishes them from abandoned empty drafts. Pre-existing ambiguous empty periods
(Bosmont W1/W3, Cedar Glen W4, Newclare W3) were left exactly as found, **not** relabelled.

**Burial-only definitive answer (Phase D):** a burial-only period **MUST use the normal
capture workflow** — the explicit-R0 "No tithing this week" path (`confirmR0NoTithing`,
`src/db/captureRepo.ts:228/252/269`) writes **zero line items** and offers no burial field,
so it would silently drop the burial receipt, amount and count. Capturing the burial as a
normal Burial-section line item (zero Members/Officers tithing, zero Expenses) retains all
burial information. This is a design distinction, not a defect — no fix applied.

---

## 6. R0 regression (Phase D)

Existing R0 feature was NOT rebuilt; it was regression-tested read-only at the DB/RPC layer
plus the local suite. **All PASS:**

- **Submission:** `confirmR0NoTithing` takes the period Draft → Submitted with the full R0
  audit trail and zero line items; gated by `capture.r0_confirm` in the permission matrix.
- **Synchronisation:** `syncEngine.ts:414` submits via `cashbook_submit_period` RPC; the
  path is independent of line-item count; the server RPC freezes an empty manifest
  legitimately and writes a SUBMIT audit row.
- **Audit:** `cashbook_review_ready` is vacuously satisfied for a zero-line period
  (proof loops have nothing to check) and `isBalanced([])` is true, so the second,
  independent Auditor sign-off drives Submitted → AuditApproved.
- **Monthly completeness:** a zero-line AuditApproved R0 period is an ordinary row counted
  in `total_periods`, `approved_count` and `all_approved`.
- `vitest run` re-run this phase → **338 passed / 44 files**.

---

## 7. Proof availability

- **66 SYNTH `cashbook_attachment` rows** cover every proof-required line (EFT, DirectDebit,
  Burial, Expense) in the seeded periods; Cash lines carry no per-line proof by design
  (deposit-slip evidenced), matching `completeCapture.ts` `PROOF_REQUIRED_TYPES`.
- **66 matching objects exist in the private `cashbook-proofs` bucket** under `…/SYNTH/…`
  keys (each a ~70-byte `image/png`). Integrity re-verified: 0 attachment rows without a
  storage object, 0 storage objects without an attachment row (perfect 1:1, no orphans).
- `file_url` is a bare object key; `ProofLink` mints a short-lived signed URL, so proofs
  **open** in audit review.
- **Proof bytes still to upload: NONE.** All 66 were uploaded by the Phase C apply (Option A,
  service-role Storage script). The MCP connector can run SQL but cannot write Storage bytes;
  if the bucket were ever reset, re-upload the 66 PNGs to their recorded SYNTH keys via a
  service-role Storage script or an authenticated in-app upload (rows and keys already exist).

---

## 8. Monthly submission & management-visibility test results

Completeness source: view `v_congregation_month_status`,
`all_approved = bool_and(status = 'AuditApproved')` grouped by (congregation, year, month).

- **Complete / submittable-to-Overseer demo → September 2026:** all congregations with
  September data are `all_approved = true` (no write needed). Use this for the formal
  monthly-submission walkthrough.
- **November 2026 → realistic in-progress:** **no congregation is fully approved**
  (approved/total: Alder Creek 8/9, Willow Heights 4/5, Elm Terrace 5/7, Pine Vale 4/6,
  Silver Brook 3/5, Maple Ridge 3/6, Cedar Glen 1/5, Bosmont 0/5, Newclare 0/3). Drafts /
  submitted / unapproved periods correctly block month submission while month-to-date totals
  remain visible to management. Approved R0 periods count toward completeness.
- **Management visibility:** Elder, Overseer and HO see synchronised month-to-date within
  scope regardless of formal submission (Phase A Check 4 PASS). Apostle is the one GAP
  (empty `/review`) — decision needed (section 10).
- The "seed a complete November via insert-only" option did NOT fire: every congregation
  already had a pre-existing non-AuditApproved November period, and a narrow Nov UPDATE was
  not authorised in this insert-only run.

---

## 9. Commit SHAs (`git log --oneline 078914f5..HEAD`)

```
0c766af3 docs(tender-financial-readiness): Phase D report - R0 regression PASS + definitive burial-only answer
e699ad28 docs(tender-financial-readiness): Phase C report - Nov-2026 demo-data present vs added (verified live)
df4fd4e6 docs(tender-financial-readiness): Phase C/D report + Nov-2026 demo-data supplement applied
d98254bc docs(tender-financial-readiness): Phase B read-only inventory + supplement-only seed plan
494928e9 docs(tender-financial-readiness): Phase A evidence report (monthly submit + mgmt visibility)
3d7b3568 chore(tender-financial-readiness): record baseline 078914f5 + env confirmation + baselines
```

All six commits on this branch are docs/chore only (reports + baselines). The sole code-tree
change is a pre-existing unstaged whitespace edit in `src/audit/ProofLink.tsx`, deliberately
left untouched and uncommitted. This final report + the PROJECT-LOG update are committed
separately.

---

## 10. Outstanding blockers / decisions before Thursday 17 Dec 2026

**No hard blocker prevents the demonstration.** The historical dataset is in place, proofs
open, and both the complete-month (September) and realistic-in-progress (November) narratives
are demonstrable. Items needing a decision or marked pending:

1. **Fully-complete November (optional, needs separate sign-off).** To show a *fully
   complete, submittable November* for a chosen congregation, a narrow UPDATE of specific
   existing Draft/Submitted Nov periods to AuditApproved is required (outside the insert-only
   scope). Not done. September is the complete-month example otherwise. Decide if this is
   wanted for the demo.
2. **Apostle default landing (Phase A Check 4 GAP).** If Apostle is a demo persona, decide
   between (a) a small routing change to a working Apostle view or (b) building the deferred
   Apostle consolidated rollup. Both are behaviour/feature changes beyond a minimal fix, so
   flagged, not applied.
3. **Expected AM/PM completeness (Phase A Checks 1–2).** Confirm whether the demo needs a
   strict per-week AM+PM expected grid, or whether current behaviour ("every captured period
   approved + ≥1 approved") is acceptable. Enforcing a fixed grid needs a new authoritative
   expected-period source (product + schema decision).
4. **PENDING — hosted/browser round-trip.** A full authenticated hosted run (Treasurer
   submits R0 → Auditor + independent second signer drive `AuditApproved` in a browser
   session), and the shared-device reconnect in both orders, are **PENDING the user's branch
   push + Vercel Preview UAT**. The connector cannot mint user JWTs / invoke Edge Functions;
   server logic was verified read-only at the DB/RPC layer and against the 338-test vitest
   suite. No server change is needed for these runs.
5. **No push / merge / deploy performed.** Demo data lives in `cwdyixafvylzgtpsfmwr`; the
   branch holds reports only. Preview UAT and any branch push remain the user's call. No
   Vercel Preview exists yet for `feat/tender-financial-readiness` (the recorded Preview URL
   is for `feat/treasurer-dashboard-v1`); pushing this branch would mint its own alias.
