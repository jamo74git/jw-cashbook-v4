# Phase C + D — Demo-data supplement applied + R0/burial regression

Branch: `feat/tender-financial-readiness` · Backend: Supabase `cwdyixafvylzgtpsfmwr`
(dev/demo, confirmed). Write authorised at the DATA-WRITE GATE. **INSERT-only, idempotent,
SYNTH-tagged — no existing row was updated, deleted, purged or duplicated.**

## What was written (one atomic statement + storage upload)
- **32 new November-2026 periods** (16 AM + 16 PM), **124 line items**, **66 proof rows**.
- **66 synthetic proof images** uploaded to the private `cashbook-proofs` bucket (Option A),
  one per proof-required line, each linked by a `cashbook_attachment` row.

> Count note: the Phase B summary table rounded the grid to "30 (15 AM + 15 PM)"; the
> detailed per-congregation grid that was approved actually enumerates **32 (16 AM + 16 PM)**.
> The detailed grid was implemented as planned. The ±2 are ordinary HIGH/LOW periods; the
> required scenarios are unchanged.

### Totals before → after
| Table | Before | Added | After |
|---|---|---|---|
| `cashbook_period` | 60 | 32 | 92 |
| `cashbook_line_item` | 415 | 124 | 539 |
| `cashbook_attachment` | 22 (all Jul 2026) | 66 | 88 |
| `cashbook-proofs` SYNTH objects | 0 | 66 | 66 |

## November 2026 — period counts per congregation (present vs added)
| Congregation | Nov total | Pre-existing | Added (SYNTH) | Services | Statuses present |
|---|---|---|---|---|---|
| DEMO - Alder Creek | 9 | 2 | 7 | AM/PM | AuditApproved, Draft |
| DEMO - Elm Terrace | 7 | 2 | 5 | AM/PM | AuditApproved, Submitted, Draft |
| DEMO - Pine Vale | 6 | 2 | 4 | AM/PM | AuditApproved, Submitted |
| DEMO - Maple Ridge | 6 | 2 | 4 | AM/PM | AuditApproved, Submitted, Draft |
| DEMO - Silver Brook | 5 | 2 | 3 | AM/PM | AuditApproved, Submitted, Draft |
| DEMO - Willow Heights | 5 | 2 | 3 | AM/PM | AuditApproved, Submitted |
| Bosmont | 5 | 3 | 2 | AM | Draft, Submitted |
| DEMO - Cedar Glen | 5 | 3 | 2 | AM/PM | AuditApproved, Submitted, Draft |
| Newclare | 3 | 1 | 2 | AM | Draft, Submitted |
| **Total** | **51** | **19** | **32** | | |

Prior months untouched (Jul/Aug/Sep/Oct) still total 41 periods → 92 overall.
Realism applied: W1 (Nov 1) and W5 (Nov 29) carry the high-tithing periods; W2/W3 are low
and several carry **no Expenses**; W4 is medium; PM totals run below AM; Westrand
(Bosmont/Cedar Glen/Newclare) is leaner and more draft-heavy than the two DEMO Overseerships.

## Required scenarios — dates & statuses (verified in-DB)
| Scenario | Congregation | Date (wk) | Service | Status | Content |
|---|---|---|---|---|---|
| **Burial-only** | DEMO - Pine Vale | 2026-11-15 (W3) | PM | AuditApproved | 2 Burial lines = R1 050; **zero tithing, zero expenses**; `requestor_comment='SYNTH-BURIAL-ONLY'` |
| **Explicit R0 #1** | DEMO - Alder Creek | 2026-11-22 (W4) | PM | AuditApproved | 0 line items; `requestor_comment='SYNTH-R0 - No tithing this week'` |
| **Explicit R0 #2** | DEMO - Elm Terrace | 2026-11-22 (W4) | PM | AuditApproved | 0 line items; `requestor_comment='SYNTH-R0 - No tithing this week'` |

Both R0 periods are AuditApproved and therefore **count toward monthly completeness**
(they appear in `approved_count`). Pre-existing ambiguous empty periods (Bosmont W1/W3,
Cedar Glen W4, Newclare W3) were left exactly as found, not relabelled.

## Proof availability
- 66 SYNTH proofs cover every proof-required line (EFT, DirectDebit, Burial, Expense) in
  the added periods — verified 66 `cashbook_attachment` rows and 66 matching storage
  objects under `…/SYNTH/…` keys in `cashbook-proofs`.
- `file_url` is stored as a bare object key, which `resolveProofKey` accepts; `ProofLink`
  mints a short-lived signed URL, so proofs **open** in audit review (Option A delivered in
  full — no outstanding bytes to upload).
- Cash lines carry no per-line proof by design (evidenced by deposit slip), matching
  `completeCapture.ts` `PROOF_REQUIRED_TYPES`.

## Monthly submission & management visibility (completeness view evidence)
`v_congregation_month_status` computes `all_approved = bool_and(status = 'AuditApproved')`
over every period in a (congregation, year, month) — i.e. a month is submittable to the
Overseer only when **every** AM and PM period is server-confirmed AuditApproved; any Draft /
Submitted / partially-approved period blocks it.

- **Complete / submittable demo → September 2026:** all 8 congregations with Sept data are
  `all_approved = true` (used as the "ready to submit to Overseer" narrative; no writes
  were needed there).
- **November 2026 → realistic in-progress:** no congregation is fully approved
  (e.g. Alder Creek 8/9 approved, Elm Terrace 5/7, Pine Vale 4/6, Willow Heights 4/5),
  demonstrating that drafts/submitted/unapproved periods correctly prevent month submission
  while month-to-date totals remain visible to management.
- **"Seed a complete November via insert-only" condition did NOT fire:** every congregation
  already had at least one pre-existing non-AuditApproved November period, so none qualified
  for a full-November AuditApproved seed without either touching existing rows (an UPDATE,
  not authorised in this run) or the congregation having zero existing November periods.
  September therefore remains the complete-month example, as instructed.

## Phase D — R0 + burial-only regression
- **No application code was changed** (data-only supplement), so the automated suite stands
  at its baseline: **`npx vitest run` → 338 passed / 44 files** (includes the R0 no-tithing
  manifest freeze in `completeCapture.test.ts`, the zero-line Submitted-period sync in
  `syncEngine.retention.test.ts`, status-flow characterization, and offline audit relay).
  R0 submission → sync → audit → completeness behaviour is therefore unchanged and green.
- **Seeded R0 periods behave correctly:** zero line items, AuditApproved, counted in the
  completeness view's `approved_count`.
- **Burial-only answer (user's Section 3):** the explicit R0 / "No tithing this week"
  workflow (`confirmR0NoTithing`) captures **no line items**, so it **cannot** carry burial
  receipts. A burial-only period **must use the normal capture workflow** — Burial-section
  line items with zero Members/Officers tithing and zero Expenses — which retains the burial
  information. The seeded Pine Vale PM W3 period demonstrates exactly this.

## Identification & rollback
Every synthetic artefact is tagged and reversible without touching real data:
- periods: `requestor_comment LIKE 'SYNTH%'`;
- line items: `manual_reference LIKE 'SYNTH%'` / `receipt_number LIKE 'SYNTH%'`;
- attachments: `bank_reference = 'SYNTH-PROOF'`; storage keys under `…/SYNTH/…`.

## Outstanding blockers / decisions before Thursday 17 Dec 2026
1. **Nothing blocks the demo.** Data is in place and proofs open.
2. **Optional (not done, needs separate sign-off):** to show a *fully complete, submittable
   November* for a specific congregation, a narrow UPDATE of chosen existing Draft/Submitted
   Nov periods to AuditApproved would be required — the user has not authorised a November
   UPDATE, so September is the complete-month example for now.
3. **No push / merge / deploy performed.** Branch `feat/tender-financial-readiness` holds the
   docs; the data lives in the dev/demo backend. Preview UAT and any branch push remain the
   user's call.
