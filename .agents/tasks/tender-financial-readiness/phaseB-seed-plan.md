# Phase B — Supplement-only, idempotent seed PLAN (Nov 2026)

Target: Supabase `cwdyixafvylzgtpsfmwr` (dev/demo). **This is a PLAN only — no writes are
performed in Phase B.** Execution is gated on explicit user go-ahead (DATA-WRITE GATE).

## Guiding rules (non-negotiable)
- **INSERT-only, supplement-only.** Never UPDATE or DELETE existing rows; never purge;
  never duplicate. Existing data (which may be sensitive test data) is preserved exactly.
- **Idempotent.** Every insert is guarded by a check-exists on its natural key so the
  script can be re-run safely:
  - periods: `NOT EXISTS (… congregation_id, year=2026, month=11, week, service)` — the
    enforced UNIQUE key `(congregation_id, year, month, week, service)`;
  - line items: guarded by a deterministic natural key per period
    `(period_id, section, item_type, is_officer, coalesce(officer_id), coalesce(receipt_number),
    transaction_date, amount)` via `NOT EXISTS`;
  - attachments: guarded by `(line_item_id, file_url)` via `NOT EXISTS` (the same pair the
    sync engine uses before inserting).
- **SYNTH markers** make every synthetic artefact identifiable and reversible:
  - line items: `manual_reference` / `receipt_number` prefixed `SYNTH-`;
  - proofs: storage key path contains a `SYNTH` segment and `cashbook_attachment.bank_reference`
    = `SYNTH-PROOF-…`;
  - explicit R0 periods: `requestor_comment = 'SYNTH-R0 — No tithing this week'`.
- No schema/policy/bucket DDL. Inserts only, into existing tables + the existing
  `cashbook-proofs` bucket.

## Realism model applied to Nov 2026
- Weeks map to the real Sundays: **W1=Nov 1, W2=Nov 8, W3=Nov 15, W4=Nov 22, W5=Nov 29**
  (new line-item `transaction_date` = that Sunday). Existing rows keep their current dates.
- **Tithing peaks on the first (W1) and last (W5) Sundays; W2 and W3 are low;** W4 is medium.
- **Several periods carry no Expenses** (the low W2/W3 periods).
- Realistic variation between congregations and between AM/PM (PM totals run lower than AM;
  Westrand runs leaner and more draft-heavy than the two DEMO Overseerships).

### Line-item archetypes (amounts in Rand, indicative)
| Archetype | Composition | ~Lines | Proof-required lines |
|---|---|---|---|
| HIGH_AM (W1/W5) | Members Cash+EFT+DD, Officers Cash+EFT, 1 Expense | 6 | 3 (EFT, DD, Expense) |
| HIGH_PM (W1/W5) | Members Cash+EFT, Officers Cash, 1 Expense | 4 | 2 (EFT, Expense) |
| LOW_NOEXP (W2/W3) | Members Cash+EFT, Officers Cash | 3 | 1 (EFT) |
| MED (W4) | Members Cash+EFT, Officers Cash+EFT, 1 Expense | 5 | 2 (EFT, Expense) |
| BURIAL_ONLY | Burial ×2, zero tithing, zero expenses | 2 | 2 (Burial) |
| R0 | none (zero-line explicit R0) | 0 | 0 |

## Required scenarios — placement
- **Burial-only (≥1):** Pine Vale **PM W3** — two Burial receipts, R0 tithing, R0 expenses,
  status AuditApproved. Confirms burial-only uses the **normal capture workflow** (Burial
  section line items), not the zero-line R0 workflow, so burial information is retained.
- **Explicit R0 with no activity (≥2):** Alder Creek **PM W4** and Elm Terrace **PM W4** —
  zero line items, status **AuditApproved**, `requestor_comment='SYNTH-R0 …'` so they are
  explicit and count toward monthly completeness. (Pre-existing ambiguous empties at
  Bosmont W3 / Newclare W3 are left untouched and documented, not relabelled.)
- **No-expense periods:** every LOW_NOEXP period below.

---

## Per-congregation / service plan — EXISTING vs INSERT (Nov 2026)

Legend: `[E]` = already present (untouched); `+` = to be inserted. Status: AA=AuditApproved,
D=Draft, S=Submitted, R0=zero-line explicit R0 (AuditApproved), BURIAL=burial-only.

### Pine Hills Overseership
| Cong | AM existing | AM insert | PM existing | PM insert |
|---|---|---|---|---|
| **Alder Creek** | W1 AA[E], W2 D[E] | +W3 LOW_NOEXP (AA) · +W4 MED (AA) · +W5 HIGH_AM (AA) | none | +W1 HIGH_PM (AA) · +W2 LOW_NOEXP (AA) · +W4 **R0** · +W5 HIGH_PM (AA) |
| **Elm Terrace** | W1 AA[E], W2 D[E] | +W3 LOW_NOEXP (AA) · +W5 HIGH_AM (AA) | none | +W1 HIGH_PM (AA) · +W2 LOW_NOEXP (S) · +W4 **R0** |
| **Pine Vale** | W1 AA[E], W2 S[E] | +W5 HIGH_AM (AA) | none | +W1 HIGH_PM (AA) · +W3 **BURIAL** (AA) · +W5 HIGH_PM (S) |

### Willow Valley Overseership
| Cong | AM existing | AM insert | PM existing | PM insert |
|---|---|---|---|---|
| **Maple Ridge** | W1 AA[E], W2 S[E] | +W3 LOW_NOEXP (D) · +W5 HIGH_AM (AA) | none | +W1 HIGH_PM (AA) · +W2 LOW_NOEXP (D) |
| **Silver Brook** | W1 AA[E], W2 D[E] | +W5 HIGH_AM (AA) | none | +W1 HIGH_PM (AA) · +W5 HIGH_PM (S) |
| **Willow Heights** | W1 AA[E], W2 S[E] | +W3 LOW_NOEXP (AA) · +W5 HIGH_AM (AA) | none | +W1 HIGH_PM (AA) |

### Overseership Westrand (leaner / more in-progress)
| Cong | AM existing | AM insert | PM existing | PM insert |
|---|---|---|---|---|
| **Bosmont** | W1 D(empty)[E], W3 S(empty)[E], W4 S(1 li)[E] | +W2 LOW_NOEXP (D) · +W5 MED (D) | none | — |
| **Cedar Glen** | W1 AA[E], W2 D[E], W4 D(empty)[E] | +W3 LOW_NOEXP (D) | none | +W1 HIGH_PM (S) |
| **Newclare** | W3 S(empty)[E] | +W1 HIGH_AM (D) · +W2 LOW_NOEXP (D) | none | — |

### Insert totals (new periods)
| Overseership | New AM | New PM | Total |
|---|---|---|---|
| Pine Hills | 6 | 10 | 16 |
| Willow Valley | 5 | 4 | 9 |
| Westrand | 4 | 1 | 5 |
| **All** | **15** | **15** | **30 new periods** |

Of the 30: 1 burial-only, 2 explicit R0, ~7 no-expense LOW periods; the rest HIGH/MED/full.
No existing period's status, lines, or dates change.

### Estimated child-row inserts (approximate; finalised in the Phase C script)
- **Line items:** ~120–140 new rows (HIGH×~15 ≈ 80, LOW_NOEXP×~7 ≈ 21, MED×~2 ≈ 10,
  burial-only 2, full AM 6, R0 0).
- **Proof attachments (SYNTH):** ~55–70 `cashbook_attachment` rows — one per proof-required
  line (EFT/DD/Burial/Expense), each pointing at a `cashbook-proofs` key with a `SYNTH`
  path segment and `bank_reference='SYNTH-PROOF-…'`.

---

## Proof bytes — decision needed (raised at the gate)
`cashbook_attachment` rows can be inserted by SQL, but the **object bytes** in
`cashbook-proofs` cannot (Storage API only). Two options for Phase C:

- **(A) Full fidelity:** a small Phase-C client/script (service-role Storage client) uploads
  one tiny synthetic PNG per attachment key, then SQL inserts the matching attachment rows.
  Proof links open correctly in the demo. Preferred for a visual demo.
- **(B) SQL-only, metadata only:** insert attachment rows only; the green proof indicator
  shows in review but opening a link 404s (no bytes). Lighter, but a reviewer who clicks a
  proof sees an error.

Recommendation: **(A)** — upload a single shared synthetic PNG (or one per key) via the
Storage API so proofs are openable; keep every key under a `SYNTH` path for easy cleanup.

## Idempotency / safety summary
- Re-running the Phase C script inserts nothing that already exists (all three levels
  guarded by `NOT EXISTS` on their natural keys).
- No `UPDATE`, no `DELETE`, no `DROP`, no DDL. Existing 60 periods and their children are
  untouched. All synthetic rows are tagged `SYNTH-…` for identification and clean rollback
  by a targeted `DELETE … WHERE … LIKE 'SYNTH-%'` if ever required (not part of this plan).
- Gate order to respect at execution: a disposable-stack / effective-RLS + integrity pass is
  the stated prerequisite before applying anything, even to this dev/demo backend.

## Open decisions for the gate
1. Approve the **30-new-period** supplement grid above (or adjust counts/placement).
2. Proof bytes: **Option A (upload synthetic PNGs)** vs **Option B (attachment rows only)**.
3. "Complete, submittable month" demo: insert-only cannot flip an existing Draft/Submitted
   period to AuditApproved, so no Nov congregation becomes fully complete without an UPDATE.
   Options: (a) demo the already-complete **September 2026** month for the submission path
   and let November show realistic in-progress/blocked states; or (b) authorise a narrow
   UPDATE of specific existing Nov periods to AuditApproved (outside the insert-only scope).
   Recommendation: **(a)**.
