# Phase C — Historical demo-data supplement (Nov 2026): present vs added

Branch: `feat/tender-financial-readiness` · Backend: Supabase **`cwdyixafvylzgtpsfmwr`**
(pre-production dev/demo, confirmed). Data-write authorised at the Phase B DATA-WRITE GATE.
**INSERT-only, idempotent, SYNTH-tagged — no existing row updated, deleted, purged or
duplicated.** No schema/policy/DDL change was made, so the MIGRATION GATE did not apply.

## Execution status (verified live, read-only, this run)
The approved seed plan (`phaseB-seed-plan.md`) is **already fully realised** in the backend
from the Phase C apply. Every seeded artefact is present and correctly tagged, and the
`NOT EXISTS` natural-key guards mean re-running the seed inserts nothing (idempotent /
re-runnable). This run re-verified state against the live database rather than re-writing it.

### Totals before → after (whole database)
| Table | Before | Added (SYNTH) | After (verified) |
|---|---|---|---|
| `cashbook_period` | 60 | 32 | **92** |
| `cashbook_line_item` | 415 | 124 | **539** |
| `cashbook_attachment` | 22 (all Jul 2026) | 66 | **88** |
| `cashbook-proofs` objects (SYNTH) | 0 | 66 | **66** |

Months Jul–Oct 2026 (41 periods) were untouched; all 32 additions are November 2026.

## November 2026 — period counts per congregation (present vs added)
Legend: Pre = pre-existing (untouched); Added = SYNTH (`requestor_comment LIKE 'SYNTH%'`).

| Congregation | Nov total | Pre-existing | Added (SYNTH) | Services | Statuses present |
|---|---|---|---|---|---|
| DEMO - Alder Creek | 9 | 2 | 7 | AM/PM | AuditApproved, Draft |
| DEMO - Elm Terrace | 7 | 2 | 5 | AM/PM | AuditApproved, Submitted, Draft |
| DEMO - Pine Vale | 6 | 2 | 4 | AM/PM | AuditApproved, Submitted |
| DEMO - Maple Ridge | 6 | 2 | 4 | AM/PM | AuditApproved, Submitted, Draft |
| DEMO - Silver Brook | 5 | 2 | 3 | AM/PM | AuditApproved, Submitted, Draft |
| DEMO - Willow Heights | 5 | 2 | 3 | AM/PM | AuditApproved, Submitted |
| DEMO - Cedar Glen | 5 | 3 | 2 | AM/PM | AuditApproved, Submitted, Draft |
| Bosmont | 5 | 3 | 2 | AM | Draft, Submitted |
| Newclare | 3 | 1 | 2 | AM | Draft, Submitted |
| **Total** | **51** | **19** | **32** | | |

### Period counts per congregation, all months (verified)
Nov detail above; Jul–Oct unchanged at 41 periods. Whole-DB total **92** periods across 9
congregations. September 2026 remains fully AuditApproved for all 8 congregations that hold
September data (the complete / submittable-to-Overseer month used for the demo narrative).

## Realism model — confirmed in-DB (Nov 2026)
- **High tithing on first and last Sundays:** W1 and W5 carry the large periods. Example
  AM W5 totals: Willow Heights R12 083, Alder Creek R11 993, Elm Terrace R11 675, Pine Vale
  R11 618, Maple Ridge R11 519, Silver Brook R11 432, Newclare (AM W1 high) R11 513.
- **Low activity in weeks 2 and 3:** W2/W3 SYNTH periods are small (≈R2 300–2 750).
- **Several periods with NO expenses:** every low W2/W3 SYNTH period has `Expenses = 0`
  (e.g. Alder Creek AM W3 & PM W2, Elm Terrace AM W3 & PM W2, Cedar Glen AM W3, Maple Ridge
  AM W3 & PM W2, Willow Heights AM W3, Newclare AM W2, Silver Brook — plus the R0/burial
  periods).
- **PM below AM:** PM periods run ≈R5 100–5 550 vs AM highs ≈R11 400–12 100.
- **Westrand leaner / more in-progress:** Bosmont (all Draft/Submitted), Newclare (Draft/
  Submitted), Cedar Glen (mixed) are draft-heavy relative to the two fully-DEMO Overseerships.
- **AM/PM variation introduced:** PM services (absent before Phase C) now exist for the six
  DEMO Pine Hills + Willow Valley congregations and Cedar Glen.

## Required scenarios — dates & statuses (verified in-DB)
| Scenario | Congregation | Service / Week / Date | Status | Content |
|---|---|---|---|---|
| **Burial-only** (≥1) | DEMO - Pine Vale | PM · W3 · 2026-11-15 | AuditApproved | 2 Burial lines = **R1 050**; **zero tithing, zero expenses**; `requestor_comment = 'SYNTH-BURIAL-ONLY'` |
| **Explicit R0 #1** (≥2) | DEMO - Alder Creek | PM · W4 · 2026-11-22 | AuditApproved | **0 line items**; `requestor_comment = 'SYNTH-R0 - No tithing this week'` |
| **Explicit R0 #2** (≥2) | DEMO - Elm Terrace | PM · W4 · 2026-11-22 | AuditApproved | **0 line items**; `requestor_comment = 'SYNTH-R0 - No tithing this week'` |

- Both R0 periods are **AuditApproved**, so they count toward monthly completeness
  (`approved_count`). They are explicitly flagged via `requestor_comment`, distinguishing
  them from abandoned empty drafts.
- The **burial-only period uses the NORMAL capture workflow** (Burial-section line items),
  not the explicit-R0 "no tithing" workflow: the R0 workflow (`confirmR0NoTithing`) captures
  **no line items** and therefore cannot carry burial receipts. Burial-only must therefore be
  captured normally with zero Members/Officers tithing and zero Expenses, which the Pine Vale
  PM W3 period demonstrates.
- Pre-existing ambiguous empty periods (Bosmont W1/W3, Cedar Glen W4, Newclare W3) were left
  exactly as found — **not relabelled** as R0.

## Proof availability (verified)
- **66 SYNTH `cashbook_attachment` rows** cover every proof-required line (EFT, DirectDebit,
  Burial, Expense) in the seeded periods; Cash lines carry no per-line proof by design
  (deposit-slip evidenced), matching `completeCapture.ts` `PROOF_REQUIRED_TYPES`.
- **66 matching objects exist in the private `cashbook-proofs` bucket** under `…/SYNTH/…`
  keys, each a 70-byte `image/png`. Integrity re-verified this run:
  - SYNTH attachment rows with **no matching storage object: 0**
  - SYNTH storage objects with **no matching attachment row: 0** (perfect 1:1, no orphans)
- `file_url` is stored as a bare object key, which `resolveProofKey` accepts; `ProofLink`
  mints a short-lived signed URL, so proofs **open** in audit review.

### Proof bytes still to upload — NONE outstanding
- **Connector assessment:** the Supabase MCP connector can run SQL (`execute_sql` /
  `apply_migration`) but **cannot write Storage object bytes** — Storage objects require the
  Storage API (service-role or authenticated client). SQL alone can only create the
  `cashbook_attachment` rows, which without objects would 404 on open.
- In this project the 66 proof bytes were already uploaded by the Phase C apply (Option A: a
  service-role Storage script), confirmed present with real bytes this run. **Nothing remains
  to upload.** If the bucket were ever reset, re-upload the 66 PNGs to their recorded SYNTH
  keys via a service-role Storage script or an authenticated in-app upload; the attachment
  rows and keys already exist, so only the bytes would need replacing.

## Monthly submission & management visibility (completeness evidence)
`v_congregation_month_status` derives `all_approved = bool_and(status = 'AuditApproved')`
over all periods in a (congregation, year, month): a month is submittable to the Overseer
only when **every** AM and PM period is server-confirmed AuditApproved.

- **Complete / submittable demo → September 2026:** all 8 congregations with Sept data are
  `all_approved = true` (no write was needed there).
- **November 2026 → realistic in-progress:** **no congregation is fully approved** (verified
  approved/total: Alder Creek 8/9, Willow Heights 4/5, Elm Terrace 5/7, Pine Vale 4/6,
  Silver Brook 3/5, Maple Ridge 3/6, Cedar Glen 1/5, Bosmont 0/5, Newclare 0/3), so drafts/
  submitted/unapproved periods correctly block month submission while month-to-date totals
  stay visible to management. The explicit AuditApproved R0 periods count toward completeness.
- **"Seed a complete November via insert-only" did NOT fire:** every congregation already had
  at least one pre-existing non-AuditApproved November period, so none became fully complete
  without an UPDATE to existing rows — which was not authorised in this insert-only run.

## Identification & rollback
Every synthetic artefact is tagged and reversible without touching real data:
- periods: `requestor_comment LIKE 'SYNTH%'` (`SYNTH-SEED nov2026`, `SYNTH-R0 - …`,
  `SYNTH-BURIAL-ONLY`);
- line items: `manual_reference LIKE 'SYNTH%'` / `receipt_number LIKE 'SYNTH%'`;
- attachments: `bank_reference = 'SYNTH-PROOF'`; storage keys under `…/SYNTH/…`.

## Outstanding blockers / decisions before Thursday 17 Dec 2026
1. **Nothing blocks the demo.** The historical dataset is in place and proofs open.
2. **Optional (needs separate sign-off):** to show a *fully complete, submittable November*
   for a chosen congregation, a narrow UPDATE of specific existing Draft/Submitted Nov
   periods to AuditApproved would be required. Not done — a November UPDATE was not
   authorised. September is the complete-month example for now.
3. **No push / merge / deploy performed.** Data lives in the dev/demo backend; the branch
   holds the reports only. Preview UAT and any branch push remain the user's call.
