# Phase B — Demo-data inventory (READ-ONLY)

Branch: `feat/tender-financial-readiness` · Target backend: Supabase project
**`cwdyixafvylzgtpsfmwr`** (pre-production dev/demo, confirmed in setup).
All queries in this phase were **read-only**; no data was written.

---

## 1. Hierarchy — 9 congregations under 3 Overseerships (confirmed)

`hierarchy_levels` counts: Conference 1, Apostolate 1, Apostleship 1, District 1,
Overseership 3, Eldership 3, Congregation 9. All 9 congregations sit under one District
(`10000000-0000-0000-0000-000000000003`).

| Overseership | Congregations (id · code) |
|---|---|
| **DEMO - Pine Hills Overseership** (`1cbcd8eb-49a9-412a-3609-ed77ea4a2d27`) | DEMO - Alder Creek `7e0708da…9427` · TD26-C05 · DEMO - Elm Terrace `195c2549…32ae` · TD26-C07 · DEMO - Pine Vale `e58a8ea1…fc16` · TD26-C06 |
| **DEMO - Willow Valley Overseership** (`17c40faa-d498-e301-fc3e-49155e09140e`) | DEMO - Maple Ridge `6426ada0…3e49` · TD26-C02 · DEMO - Silver Brook `c204f2d6…7d3e` · TD26-C03 · DEMO - Willow Heights `6d2a1756…74b7` · TD26-C04 |
| **Overseership Westrand** (`10000000-0000-0000-0000-000000000005`) | Bosmont `20000000-…-000000000001` · 020700 · DEMO - Cedar Glen `b9469dee…299d` · TD26-C01 · Newclare `20000000-…-000000000002` · 026040 |

Note: Westrand mixes two "real-style" congregations (Bosmont, Newclare) with one DEMO
congregation (Cedar Glen); the other two Overseerships are purely DEMO. 47 officers exist
across the 9 congregations (avg ~5 each), available to reference from Officer line items.

---

## 2. Period inventory — all of 2026 (60 periods total, 9 congregations)

Every period is `service = AM`; **there are no PM periods anywhere in the database.**
`period_status` enum in use: Draft, Submitted, AuditApproved, SubmittedToOverseer,
Rejected, SubmittedToHO, HOReviewed (no OverseerApproved/OverseerRejected — matches the
recorded backend facts).

| Congregation | Month | Service | Periods | Statuses present |
|---|---|---|---|---|
| Bosmont | Jul | AM / PM | 4 / 2 | AuditApproved, Draft |
| Bosmont | Aug | AM | 1 | Draft |
| Bosmont | Sep | AM | 1 | AuditApproved |
| Bosmont | Oct | AM / PM | 1 / 1 | Draft |
| Bosmont | **Nov** | AM | 3 | Draft, Submitted |
| Alder Creek | Sep/Oct | AM | 2 / 2 | AuditApproved |
| Alder Creek | **Nov** | AM | 2 | AuditApproved, Draft |
| Cedar Glen | Sep/Oct | AM | 2 / 2 | AuditApproved |
| Cedar Glen | **Nov** | AM | 3 | AuditApproved, Draft |
| Elm Terrace | Sep/Oct | AM | 2 / 2 | AuditApproved |
| Elm Terrace | **Nov** | AM | 2 | AuditApproved, Draft |
| Maple Ridge | Sep/Oct | AM | 2 / 2 | AuditApproved (Oct: +Submitted) |
| Maple Ridge | **Nov** | AM | 2 | AuditApproved, Submitted |
| Pine Vale | Sep/Oct | AM | 2 / 2 | AuditApproved (Oct: +Submitted) |
| Pine Vale | **Nov** | AM | 2 | AuditApproved, Submitted |
| Silver Brook | Sep/Oct | AM | 2 / 2 | AuditApproved |
| Silver Brook | **Nov** | AM | 2 | AuditApproved, Draft |
| Willow Heights | Sep/Oct | AM | 2 / 2 | AuditApproved (Oct: +Submitted) |
| Willow Heights | **Nov** | AM | 2 | AuditApproved, Submitted |
| Newclare | Jul | AM | 2 | Draft, SubmittedToHO |
| Newclare | Oct | AM | 1 | Draft |
| Newclare | **Nov** | AM | 1 | Submitted |

Prior-month note for the demo narrative: **September 2026 is fully AuditApproved** (both AM
periods) for all six DEMO Pine Hills + Willow Valley congregations, so an existing,
already-complete month is available for the "complete month" story without touching Nov.

---

## 3. November 2026 — per-period detail (focus month)

All AM. Weeks observed: 1, 2, 3, 4 (no week 5). Transaction dates on existing rows use
weekdays (W1→2026-11-03, W2→2026-11-10, W4→2026-11-18), **not** the Sunday of the week.
(For reference, the real Sundays of Nov 2026 are the 1st, 8th, 15th, 22nd, 29th.)
**Zero attachments / proofs exist for any November period.**

| Congregation | Wk | Svc | Status | Line items | Total (R) | Sections | Proofs |
|---|---|---|---|---|---|---|---|
| Alder Creek | 1 | AM | AuditApproved | 8 | 1 809.50 | Burial, Expenses, Members, Officers | 0 |
| Alder Creek | 2 | AM | Draft | 7 | 1 755.50 | Expenses, Members, Officers | 0 |
| Cedar Glen | 1 | AM | AuditApproved | 8 | 1 421.50 | Burial, Expenses, Members, Officers | 0 |
| Cedar Glen | 2 | AM | Draft | 7 | 1 391.50 | Expenses, Members, Officers | 0 |
| Cedar Glen | 4 | AM | Draft | 0 | 0 | — (empty) | 0 |
| Elm Terrace | 1 | AM | AuditApproved | 8 | 2 003.50 | Burial, Expenses, Members, Officers | 0 |
| Elm Terrace | 2 | AM | Draft | 7 | 1 937.50 | Expenses, Members, Officers | 0 |
| Maple Ridge | 1 | AM | AuditApproved | 9 | 1 748.50 | Burial, Expenses, Members, Officers | 0 |
| Maple Ridge | 2 | AM | Submitted | 8 | 1 715.50 | Expenses, Members, Officers | 0 |
| Pine Vale | 1 | AM | AuditApproved | 9 | 2 180.50 | Burial, Expenses, Members, Officers | 0 |
| Pine Vale | 2 | AM | Submitted | 8 | 2 123.50 | Expenses, Members, Officers | 0 |
| Silver Brook | 1 | AM | AuditApproved | 8 | 1 615.50 | Burial, Expenses, Members, Officers | 0 |
| Silver Brook | 2 | AM | Draft | 7 | 1 573.50 | Expenses, Members, Officers | 0 |
| Willow Heights | 1 | AM | AuditApproved | 9 | 1 964.50 | Burial, Expenses, Members, Officers | 0 |
| Willow Heights | 2 | AM | Submitted | 8 | 1 919.50 | Expenses, Members, Officers | 0 |
| Bosmont | 1 | AM | Draft | 0 | 0 | — (empty) | 0 |
| Bosmont | 3 | AM | Submitted | 0 | 0 | — (empty) | 0 |
| Bosmont | 4 | AM | Submitted | 1 | 100.00 | Members | 0 |
| Newclare | 3 | AM | Submitted | 0 | 0 | — (empty) | 0 |

### R0 / empty periods
Server-side there is **no R0 marker column** on `cashbook_period` (the `r0ConfirmedBy /
r0ConfirmedAt / r0DeviceId` audit trail lives only in the client Dexie store — confirmed in
`src/db/captureRepo.ts` `confirmR0NoTithing`, which takes a period Draft→Submitted with
**no line items**). On the server, therefore, an "explicit R0 submission" is simply a
**zero-line-item period in a submitted/approved status**. Current zero-line Nov periods:
Bosmont W1 (Draft), Bosmont W3 (Submitted), Cedar Glen W4 (Draft), Newclare W3 (Submitted).
None carries any `audit_comment` / `requestor_comment`, so they are indistinguishable from
abandoned empty drafts; none is explicitly flagged as R0.

### Burial-only periods
**None exists.** All 25 Burial line items sit inside W1 periods that also carry
Members/Officers/Expenses. There is no period with Burial receipts and zero tithing/expenses.

---

## 4. Line-item & proof model (for faithful seeding)

- `cashbook_line_item` sections/types in use: **Members** (Cash/EFT/DirectDebit),
  **Officers** (Cash/EFT/DirectDebit, `is_officer = true`), **Burial** (`Burial`),
  **Expenses** (`Expense`). `transaction_date` is NOT NULL.
- Proof model: a line item's proof is a storage object in the private **`cashbook-proofs`**
  bucket, linked by a **`cashbook_attachment`** row (`line_item_id`, `file_url` = storage
  key, `congregation_id`, `transaction_date`, `bank_reference`). Audit review reads
  `cashbook_attachment.file_url` (`AuditReviewPage.tsx`) and `ProofLink.tsx` mints a
  short-lived signed URL.
- **`cashbook_attachment` holds 22 rows, ALL for July 2026; November has ZERO.**
  (Correction: an earlier draft of this file said the table was globally empty — that was
  wrong; it reflected only the November slice. The 22 July rows are untouched by the Phase C
  supplement.) Proof-required item types (per `completeCapture.ts`): **EFT, DirectDebit, Burial,
  Expense**. Cash is evidenced by a deposit slip, not a per-line attachment.
- Uploading real proof **bytes** requires the Storage API (service-role/authenticated
  client); it cannot be done through SQL. An attachment row whose object does not exist
  would show as a proof link that 404s on open. See the seed plan for how this is handled.

---

## 5. Headline gaps vs the demo requirement

1. **No PM services at all** — the whole dataset is AM-only; AM/PM variation is absent.
2. **No week-5 periods** — the "last Sunday" high-tithing peak cannot be shown.
3. **No November proofs linked** — 22 `cashbook_attachment` rows exist (all July 2026);
   November proof availability is nil.
4. **No burial-only period** — required scenario absent.
5. **No explicitly-flagged R0 period** — only ambiguous empty periods exist.
6. **Nov activity is thin** — mostly W1 (approved) + W2 (draft/submitted); W3/W4 sparse.
7. The previously-agreed historical dataset is **partially populated**: Sept/Oct AM are in
   place for the 6 DEMO congregations, but November is incomplete and lacks the required
   demo scenarios. **Supplement needed — do not purge or duplicate.**
