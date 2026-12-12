# Phase A — Monthly submission + management visibility (evidence report)

Branch: `feat/tender-financial-readiness` · Backend (read-only): `cwdyixafvylzgtpsfmwr`
(pre-production dev/demo). No `phaseA-review.json` existed, so this is the first Phase A pass.

**Outcome:** Checks 1, 2, 3, 5 **PASS**; Check 4 **PASS for Elder / Overseer / HO, GAP for
Apostle** (consolidated Apostle view is a deferred slice, not a one-line fix). **No code
change was made** — the authoritative submission gate and the four management surfaces behave
as required for the demo personas; the remaining items are documented architectural
limitations / product decisions that should NOT be "fixed" silently (they would be new
features, not minimal corrections). See *Decisions required* at the end.

---

## The month-submit mechanism (what actually submits a month to the Overseer)

There are two distinct mechanisms. The **authoritative, server-confirmed** one is the online
Elder/Chairperson portal; the Treasurer PWA control is a local-only month marker.

1. **Elder portal (authoritative submitter, `month.submit_to_overseer` = `S`)**
   - Gate: `src/elder/ElderDashboard.tsx:348` —
     `submitReady = govRows.length>0 && govRows.every(r => r.auditApproved>0 && r.inProgress===0 && r.awaitingAudit===0)`.
   - Write: `src/elder/ElderDashboard.tsx:393-400` — server UPDATE
     `cashbook_period set status='SubmittedToOverseer' … .eq('status','AuditApproved')`, then
     `logAuditAction({actionType:'MONTH_SUBMIT', entityType:'monthly_close'})` per congregation
     (`:411-415`). Reads live Supabase → **server-confirmed**.
2. **Chairperson fallback (`month.submit_to_overseer` = `O`, audited override)**
   - Gate: `src/chairperson/ChairpersonDashboard.tsx:257` (same predicate, single congregation).
   - Write: `:288-294` identical `.eq('status','AuditApproved')` UPDATE; logs
     `SELF_REVIEW_EXCEPTION` (`:304-314`) **and** `MONTH_SUBMIT` (`:315-319`).
3. **Treasurer PWA "Submit Month to Overseer" (local marker only)**
   - `src/components/TreasurerDashboard.tsx:274-288` → `captureRepo.bulkSubmitMonthToOverseer`
     (`src/db/captureRepo.ts:347-370`), gated on `recomputeMonthStatus() === 'AllWeeksClosed'`
     where `AllWeeksClosed` requires `periods.every(p => p.status==='AuditApproved')`
     (`src/db/captureRepo.ts:316-340`).
   - **This only writes the local Dexie `monthStatus`; the sync engine does NOT propagate
     `monthStatus`/`MonthSubmittedToOverseer` to the server** (no such path in
     `src/utils/syncEngine.ts`; grep found `monthStatus` only in Dexie writers). So it is a
     device-local "month closed" indicator, not the formal server submission. The server
     status is advanced only by mechanisms 1/2.

Permission matrix (no role strings anywhere): `src/lib/permissions.ts:74`
(`month.submit_to_overseer`), `:115` (`month.bulk_submit_to_overseer`). Status flow
`AuditApproved → SubmittedToOverseer`: `src/utils/statusFlow.ts:18`.

---

## Check 1 — Submit only when every expected AM & PM period is server-confirmed AuditApproved — **PASS** (with model caveat)

- The gate (`ElderDashboard.tsx:348`, `ChairpersonDashboard.tsx:257`) requires, per
  congregation: **no** Draft/Rejected (`inProgress===0`), **no** Submitted
  (`awaitingAudit===0`), and **at least one** `AuditApproved`. Because it demands zero
  non-approved captured periods, **every captured period must be AuditApproved (or already
  beyond)** before the month can be submitted. Status is read live from Supabase, so the check
  is server-confirmed.
- The UPDATE itself only advances rows already at `AuditApproved`
  (`.eq('status','AuditApproved')`), and never writes `SubmittedToHO` — that stays the
  Overseer's action.
- **Caveat (not a defect to fix here):** the app has **no fixed "expected AM+PM grid."**
  Periods are created on demand — the New-Week dialog hardcodes `service = 'AM'`
  (`src/components/TreasurerDashboard.tsx:562`), and AM/PM is a manual per-period selector in
  `src/capture/CapturePage.tsx:33,230-235`. "Expected" therefore means "captured," and the
  R0 flow (Check 3) is how a no-activity week is explicitly accounted for. Enforcing a strict
  AM+PM-per-week requirement would need a new authoritative expected-period source (a product
  + data-model decision), so it is reported, not silently added.
- Live evidence — no month is complete, so nothing is submittable yet, and no `MONTH_SUBMIT`
  has fired:
  - `select action_type,count(*) from audit_log where action_type in ('MONTH_SUBMIT','MONTH_SUBMIT_TO_HO','AUDIT_APPROVE','OVERSEER_APPROVE','HO_REVIEW') group by action_type;`
    → only `AUDIT_APPROVE = 3`. No `MONTH_SUBMIT`/`MONTH_SUBMIT_TO_HO`/`HO_REVIEW` rows.

## Check 2 — Missing / Draft / Rejected / partially-approved / unsynchronised must block — **PASS** (with architectural caveats)

- **Draft & Rejected** → counted in `inProgress` → `inProgress===0` fails → **blocked**
  (`IN_PROGRESS = ['Draft','Rejected']`, `ElderDashboard.tsx` status buckets `:544-556`).
- **Partially-approved (some still Submitted / awaiting audit)** → `awaitingAudit>0` →
  **blocked**.
- **Nothing captured** → `auditApproved===0` → **blocked** by `auditApproved>0`.
- Live data confirms the current month (Nov 2026) is correctly NOT submittable — every
  congregation still has a Draft or Submitted period:
  `select c.name,p.week,p.service,p.status from cashbook_period p join congregations c on c.id=p.congregation_id where p.year=2026 and p.month=11 order by c.name,p.week;`
  → e.g. `Bosmont W1 Draft`, `DEMO - Alder Creek W2 Draft`, `DEMO - Maple Ridge W2 Submitted`,
  `Newclare W3 Submitted`, etc. Every congregation fails the gate.
- **Caveat — truly-never-created weeks:** with no expected-period source, a congregation that
  captured only some weeks (all approved, none pending) would pass. This is consistent with the
  whole app's on-demand period model; closing it is the same product decision noted in Check 1.
- **Caveat — unsynchronised:** the authoritative submit path is online and reads server state,
  so a device-local unsynced period is invisible to the Elder/Chairperson and cannot be seen or
  used; the UPDATE acts only on server rows. The Treasurer's local `AllWeeksClosed` marker
  likewise reads only local periods. Neither path can submit another device's unsynced work to
  the server.

## Check 3 — Explicitly submitted + audit-approved R0 periods count toward completeness — **PASS**

- R0 flow: `src/db/captureRepo.ts:228-275` (`confirmR0NoTithing`) takes the period
  `Draft → Submitted` with the full R0 audit trail and **no line items**, then it flows
  `Submitted → AuditApproved` like any other period. R0 UI/gate:
  `src/components/TreasurerDashboard.tsx:611-636` + `capture.r0_confirm`
  (`src/lib/permissions.ts` `:125`).
- In the submit gate an approved R0 period is simply an `AuditApproved` period with zero
  line-item value → it lands in the `auditApproved` bucket, satisfies `auditApproved>0`, and
  never trips `inProgress`/`awaitingAudit`. So approved R0 periods **do** count, and
  un-approved R0 periods (still Submitted) correctly still block.
- Live evidence — zero-line-item periods already exist in the pipeline and move through the
  normal audit states:
  `select c.name,p.week,p.service,p.status,count(li.id) line_items from cashbook_period p join congregations c on c.id=p.congregation_id left join cashbook_line_item li on li.period_id=p.id where p.year=2026 and p.month=11 group by 1,2,3,4 order by 1,2;`
  → `Bosmont W3 Submitted` (0 items), `Newclare W3 Submitted` (0 items),
  `DEMO - Cedar Glen W4 Draft` (0 items). (These are not yet AuditApproved; populating approved
  R0 + a pure burial-only period is Phase B demo-data work.)

## Check 4 — Elder / Overseer / Apostle / HO can view synchronised month-to-date regardless of formal submission — **PASS for Elder/Overseer/HO; GAP for Apostle**

All management reads query `cashbook_period` for the month with **no status filter**, so they
show provisional (Draft/Submitted) alongside approved/submitted — i.e. month-to-date before
formal submission, live from Supabase under RLS:

- **Elder** — `src/elder/ElderDashboard.tsx:216-240` (periods query, no status filter);
  Governance + Submission Summary + Tithing Review aggregate all statuses. **PASS.**
- **Overseer** — `src/review/OverseerReview.tsx:195-210` (no status filter); Governance
  Rollup + "Overseership Total" over all items (`:293-296` `sectionTotals(...items)`). **PASS.**
- **HO** — `src/review/HOReview.tsx:200-215`, district-segregated via
  `getHODistrictIds` (invariant #3). **PASS.**
- **Apostle** — **GAP.** `getDashboardRoute('Apostle')` returns `/review`
  (`src/lib/permissions.ts:308-311`), but `OverseerReview` resolves congregations by
  `.eq('overseership_id', ua.hierarchy_id)` (`OverseerReview.tsx:170-175`), which is empty for
  an Apostle (an Apostleship node), rendering *"Consolidated Apostle/HO drill-down is a later
  slice."* `HOReview` **does** implement Apostle scope (`.eq('apostleship_id', ua.hierarchy_id)`,
  `HOReview.tsx:155-160`) and `ho.view = V` for Apostle (`permissions.ts:85`), so the data
  exists — but `/ho` drops the Apostle into the HO admin chrome (`HOAdminLayout` with
  HO-only Users/Officers/Congregations/Hierarchy links), which is not a clean Apostle home.
  A proper Apostle consolidated month-to-date view was explicitly deferred; wiring it is a
  feature, not a minimal correction. **Recorded for a decision, not auto-fixed.**

## Check 5 — Provisional visually distinguishable from formally submitted — **PASS** (minor caveat)

- **Elder Governance** uses separate colour-coded columns: In Progress (orange), Awaiting Audit
  (amber), Audit Approved (green), Submitted to Overseer (blue) —
  `src/elder/ElderDashboard.tsx:600-607`; per-week rows show the raw `status` and a
  "Not captured" badge in the Submission Summary (`:585-596`).
- **Overseer** renders a per-status colour `statusBadge` (SubmittedToOverseer blue,
  OverseerApproved green, rejected red, at-HO purple) plus bucket pills and "Not captured"
  badges — `src/review/OverseerReview.tsx` `statusBadge` (`:470-478`) and the week rows
  (`:430-460`).
- **Caveat:** the aggregate money totals (Submission Summary / Tithing Review) blend all
  statuses without a "provisional" flag on the number itself; the distinction is carried by the
  per-period status labels/columns beside them. Acceptable for the demo; noted for polish.

---

## Decisions required before Thursday's demo (NOT auto-fixed — would exceed "minimal change")

1. **Expected AM/PM completeness (Checks 1–2).** Confirm whether the demo requires enforcing a
   strict per-week AM+PM expected set, or whether "every captured period approved + ≥1 approved"
   (current behaviour) is acceptable. Enforcing a fixed grid needs a new authoritative
   expected-period source — a product + schema decision, out of Phase A's minimal-fix remit.
2. **Apostle default landing (Check 4).** The Apostle persona currently lands on an empty
   `/review`. If the Apostle is a demo persona, decide between (a) a small routing change to a
   working Apostle view and (b) building the deferred Apostle consolidated rollup. Either is a
   behaviour/feature change beyond a confirmed minimal fix, so it is flagged rather than applied.

## Verification / baseline

No source files were changed in Phase A, so the recorded baseline is held unchanged
(tsc 0 errors; eslint 1 pre-existing error + 6 warnings; vitest 338 pass; vite build ok).
The pre-existing unstaged whitespace change in `src/audit/ProofLink.tsx` was left untouched per
the project log. No server/DB change was made; the migration gate was not triggered.
