# Phase D — R0 regression + definitive burial-only answer (evidence-backed)

Branch: `feat/tender-financial-readiness` · Backend: Supabase `cwdyixafvylzgtpsfmwr`
(pre-production dev/demo, confirmed). **Read-only at the DB/RPC layer; no DB/schema/policy/
bucket change; no Edge deploy; no push/merge/deploy.** The existing explicit-R0 feature was
NOT rebuilt — this phase regression-tests it and answers the burial-only question with
file:line + SQL evidence.

Baseline held (no application code was changed this phase):
- `npx vitest run` → **338 passed / 44 files** (re-run this phase, 2026-12-11).
- typecheck / eslint / build not re-run: no source file changed, so their recorded baseline
  (tsc 0; eslint 1 pre-existing error + 6 warnings; build ok) stands unchanged.

---

## 1. R0 regression — submission → sync → audit → monthly completeness (all PASS)

### 1.1 Submission (client) — PASS
- R0 UI lives in the New-Week dialog: `src/components/TreasurerDashboard.tsx` — the
  `NewWeekDialog` "No tithing this week" checkbox → `proceedR0()` → `capture.confirmR0NoTithing(...)`
  (the confirm sub-modal reads "Confirm no tithing for Week N as R0.00 — will be submitted for
  audit as R0.00", `src/components/TreasurerDashboard.tsx` ~line 721).
- `confirmR0NoTithing` — `src/db/captureRepo.ts:228`. It resolves/creates the period and takes it
  straight **Draft → Submitted** with the full R0 audit trail and **zero line items**:
  `computeRequiredManifest([], …)` (captureRepo.ts:252), `submittedContentHash = contentFingerprint([])`
  (captureRepo.ts:269), plus `r0ConfirmedBy/At`, `r0DeviceId`, a `submitOpId`, `localStatus:"pending"`.
- Gated by the permission matrix (no role strings): `capture.r0_confirm` =
  `src/lib/permissions.ts:112` — Treasurer `C`, Chairperson `C`, Elder `O` (audited override),
  HO/Apostle/Overseer/Auditor/Secretary `-`. Resolved in the dialog via
  `hasPermission(role, CAPTURE_R0_CONFIRM)` (TreasurerDashboard.tsx ~line 563).

### 1.2 Synchronisation — PASS
- `src/utils/syncEngine.ts:414` — when `period.status === "Submitted"` the engine submits via the
  `cashbook_submit_period` RPC and treats the submit as acknowledged only when there is no error
  AND the RPC returns `status:"Submitted"` (syncEngine.ts:441). This path is independent of how many
  line items exist, so a zero-line R0 submission syncs like any other submission.
- Server RPC `public.cashbook_submit_period` (read-only `pg_get_functiondef`, 2026-12-11):
  authority = active, time-valid, in-scope `user_hierarchy_access` role in
  (Treasurer, Chairperson, Elder); only `Draft`/`Rejected` may be submitted; drives the guarded
  `Submitted` transition under the `cashbook.submit_rpc` GUC, bumps `server_revision`, **freezes a
  submission manifest (the manifest may legitimately be empty)**, writes a `SUBMIT` audit row, and
  records an op-ledger result for idempotent lost-ack replay. **No line-item count is required.**
- Automated corroboration: zero-line Submitted-period sync is covered green in
  `src/utils/syncEngine.retention.test.ts`.

### 1.3 Audit (two-person sign-off to AuditApproved) — PASS
- Server RPC `public.cashbook_review_decision` + gate `public.cashbook_review_ready` (read-only
  `pg_get_functiondef`, 2026-12-11). For a zero-line period, `cashbook_review_ready` returns true
  when the frozen manifest is `balanced` — its two per-line proof loops
  (`item_type in ('EFT','DirectDebit','Burial','Expense')` and the cash/deposit-slip rule) are
  **vacuously satisfied** when the period has no line items.
- R0's manifest is balanced: `computeRequiredManifest([])` sets `balanced = isBalanced([])`
  (`src/lib/completeCapture.ts:109`), and `isBalanced([])` = `cents(0) === cents(0+0)` = **true**
  (`src/lib/captureTotals.ts:90`). So a zero-line R0 period is Review_Ready and the completing
  (second) Auditor sign-off drives `Submitted → AuditApproved`. Two-person independence rules are
  unchanged (submitter/capturer disqualified; the pair must include a real Auditor `A`).
- Verified in data: both seeded R0 periods are `AuditApproved` with 0 line items (see §3).

### 1.4 Monthly completeness — PASS
- View `public.v_congregation_month_status` (read-only definition, 2026-12-11):
  `all_approved = bool_and(status = 'AuditApproved')` grouped by `(congregation_id, year, month)`,
  with `total_periods = count(*)` and `approved_count = count(*) FILTER (status='AuditApproved')`.
  A zero-line **AuditApproved** R0 period is an ordinary row, so it is counted in both
  `total_periods` and `approved_count` and contributes to `all_approved` — i.e. explicitly
  submitted + audit-approved R0 periods **do count toward monthly completeness**, exactly as the
  user's Section 1 requires.

---

## 2. Definitive burial-only answer

**Question:** can a burial-only period (burial receipts, R0 tithing, R0 expenses) use the existing
zero-tithing (R0) workflow without losing burial information, or must it use the normal capture
workflow?

**Answer: It MUST use the normal capture workflow. The R0 / "No tithing this week" workflow would
LOSE the burial information.** This is a design distinction, not a defect — no fix is applied.

### Evidence (file:line)
- `confirmR0NoTithing` writes **zero line items** by construction: it passes `[]` to both
  `computeRequiredManifest([], …)` (`src/db/captureRepo.ts:252`) and `contentFingerprint([])`
  (`src/db/captureRepo.ts:269`), and never calls `addLineItem`. A burial receipt is a line item
  (`addLineItem(localId, "Burial", { amount, receipt_number, … })` → `item_type:"Burial"`,
  `receipt_number` retained — `src/db/captureRepo.ts:395`,`:434`). The R0 path creates none, so
  nothing records the burial amount, receipt number, or count.
- The R0 UI offers no burial entry. `NewWeekDialog` (`src/components/TreasurerDashboard.tsx`)
  exposes only the "No tithing this week" checkbox and a "Confirm R0.00" button; there is no field
  to enter a burial receipt in that path. Choosing R0 for a week that actually had a burial would
  silently drop that burial.
- Correct path for a burial-only period: capture it as normal — add Burial-section line items
  (zero Members/Officers tithing, zero Expenses), then submit via the normal
  submit/sync/sign-off path. The Burial line carries `amount`, `receipt_number`, and a
  date-of-capture `transaction_date` (`src/db/captureRepo.ts:395–404`), so no information is lost.

### Evidence (SQL, read-only on `cwdyixafvylzgtpsfmwr`, 2026-12-11)
The seeded demo already models the two cases as structurally different rows:

| Congregation | Nov-2026 period | Status | line_count | burial_lines | burial_amt | requestor_comment |
|---|---|---|---|---|---|---|
| DEMO - Pine Vale | W3 PM (burial-only) | AuditApproved | 2 | 2 | 1050.00 | `SYNTH-BURIAL-ONLY` |
| DEMO - Alder Creek | W4 PM (R0) | AuditApproved | 0 | 0 | 0 | `SYNTH-R0 - No tithing this week` |
| DEMO - Elm Terrace | W4 PM (R0) | AuditApproved | 0 | 0 | 0 | `SYNTH-R0 - No tithing this week` |

The burial-only period carries **2 Burial line items (R1 050)** because it was captured via the
**normal** workflow; the two genuine R0 periods carry **0 line items**. Had the burial-only period
used R0, its `burial_lines`/`burial_amt` would be 0 — the burial would be gone.

### Server corroboration
`public.cashbook_review_ready` models Burial as a line-item proof type
(`item_type in ('EFT','DirectDebit','Burial','Expense')`), i.e. the server treats a burial as a
captured line, never as an R0 attribute. The R0 markers (`r0ConfirmedBy/At`, `r0DeviceId`) carry no
burial payload. Management month-to-date totals are derived from line items, so a burial captured
via R0 would also be invisible to Elder/Overseer/Apostle/HO visibility — a second reason the
burial-only case must use normal capture.

### Disposition
No gap to fix and no low-risk client change to apply: the two workflows are distinct and correct by
design (R0 = "no activity this week"; burial-only = real activity that must be captured as a Burial
line). The **MIGRATION GATE was NOT triggered** (no server change proposed). This is reported as the
definitive answer, and — if the user wants an extra safeguard — the only *product* option would be a
UI guard that warns when R0 is chosen for a week that has burial receipts; that is a decision for the
user, not a defect fix, and is out of scope for this read-only regression phase.

---

## Items marked PENDING (connector cannot mint user JWTs / invoke Edge Functions)
- A full authenticated hosted round-trip (Treasurer submits R0 → Auditor + second signer drive
  `AuditApproved` in a browser session) is **PENDING** the user's branch push + Vercel Preview UAT.
  Server logic above was verified read-only at the DB/RPC layer (`pg_get_functiondef`, view
  definitions) and against the local vitest suite; no authenticated hosted run was performed here.

## Result
- **R0 regression: PASS** across submission, synchronisation, audit, and monthly completeness
  (338/338 tests; RPC + view bodies confirm zero-line handling; seeded R0 periods are AuditApproved
  and counted).
- **Burial-only: definitively MUST use the normal capture workflow** — the R0 zero-tithing path
  loses burial information. Evidence: `src/db/captureRepo.ts:228/252/269/395` + the three-row SQL
  comparison above. No code change, no migration, no deploy.
