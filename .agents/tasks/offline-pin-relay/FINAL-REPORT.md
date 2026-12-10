# Offline PIN Relay — FINAL REPORT

Branch `feat/treasurer-dashboard-v1`. Backend: dev/demo project `cwdyixafvylzgtpsfmwr`
(Free tier). Scope: user messages 6 + 7, points 1–5. **Client-only delivery; no backend
migration, no Edge deploy, no push, no merge.** Point 6 (phone responsiveness / capture
redesign) was explicitly deferred by the user and is **OUT OF SCOPE and untouched** in this
work.

---

## 1. Phase 0 feasibility verdict + the confirmation the design requires

**Verdict: a relayed audit approval CANNOT be independently server-verified as a relay by
"whoever reconnects."** The server proves approval origin from `auth.uid()` — the
authenticated JWT of the caller — never from any client-supplied id. The only offline
evidence available (a Dexie-stored PIN hash, the PIN-keyed HMAC, or a stored `user_id`) is
device-local and unverifiable by the server: the HMAC key is `PBKDF2(PIN, device-salt)` and
the server holds neither input; a `user_id`/`role` in IndexedDB is attacker-editable
plaintext. There is no asymmetric key, no server-registered public key, and no
server-checkable signature in the current crypto.

**Therefore finalisation REQUIRES the original actor's own authenticated session.** The
confirmation the design requires is this: the Auditor's offline decision is treated as a
**draft intent, not an authorisation**. On reconnect the Auditor must authenticate (Supabase
Auth → real JWT; MFA/AAL where mandated), the app re-presents the exact submitted version the
server now holds, and the Auditor **confirms in their own authenticated session**, which
calls `cashbook_review_decision`. The Treasurer's capture + proofs can be relayed only in the
narrow sense that the Treasurer's own authenticated reconnect replays them under their JWT via
`cashbook_submit_period` (actor-isolated); a third party cannot push another user's queue
under the wrong JWT. Any queued action that cannot be verified under the reconnecting identity
is held (queue preserved) and surfaced for resolution — fail-closed, never finalised on local
evidence.

This matches the Phase 0 design at
`.agents/tasks/offline-pin-relay/phase0-verification-design.md` (§1 verdict, §8 required
design) and the sign-off: **PHASE0 SIGNOFF APPROVED**, Phase 3 cleared to build as designed
with the five adjustments (Auditor-only offline decisions finalised only in the Auditor's own
authenticated session; distinct visible UI states plus `rejected_stale` / `not_review_ready`
fail-closed flags; both reconnect orders handled idempotently with version/proof re-matching;
two-person audit rules kept unchanged; the final report to quote exactly what the live
`cashbook_review_decision` / `cashbook_review_ready` bodies enforce — see §5 below).

---

## 2. Files changed and commit SHAs (since `656b7016` on `feat/treasurer-dashboard-v1`)

| SHA | Message | Source files touched |
|---|---|---|
| `7482aff2` | fix(capture): date Burial line by local device date, not UTC (Phase 1b) | `src/db/captureRepo.ts`, `src/db/captureRepo.burialDate.test.ts` |
| `803bf22f` | feat(auth): single offline.pin_eligible capability for offline PIN (Phase 1) | `src/lib/permissions.ts`, `src/services/authService.ts`, `src/features/auth/LoginPage.tsx`, `src/features/auth/offlinePinEligibility.test.ts` |
| `6e7d42b6` | feat(audit): shared-device offline audit handoff, local-only (Phase 2) | `src/App.tsx`, `src/audit/AuditDashboard.tsx`, `src/audit/OfflineAuditReview.tsx`, `src/db/captureRepo.ts`, `src/db/schema.ts`, `src/db/offlineAuditHandoff.test.ts` |
| `4d7407ff` | docs(log): record offline-pin-relay Phases 1, 1b, 2 | `PROJECT-LOG.md` |
| `a1c653d6` | fix(offline): gate profile PIN setup by eligibility + anchor submitted audit version | `src/components/AppHeader.tsx`, `src/db/captureRepo.ts`, `src/db/schema.ts`, `src/audit/OfflineAuditReview.tsx`, `src/db/offlineAuditHandoff.test.ts` |
| `830ea468` | docs(log): record phase12-review fix iteration (findings 1-4) | `PROJECT-LOG.md` |
| `b21d8d0d` | fix(offline): Auditor-only offline approval + per-assignment PIN eligibility | `src/lib/permissions.ts`, `src/services/authService.ts`, `src/audit/OfflineAuditReview.tsx`, `src/db/captureRepo.ts`, `src/features/auth/LoginForm.tsx`, `src/features/auth/LoginPage.tsx`, + eligibility/multiuser/handoff tests |
| `6088c07c` | docs(log): record phase12-review fix iteration #2 (findings 1-2) | `PROJECT-LOG.md` |
| `f6e18631` | feat(offline): Phase 3 reconnect relay finalises offline audit via server RPC | `src/utils/auditRelay.ts` (new), `src/utils/auditRelay.test.ts` (new), `src/audit/OfflineAuditRelayPanel.tsx` (new), `src/audit/AuditDashboard.tsx`, `src/db/captureRepo.ts`, `src/db/schema.ts`, `src/utils/syncEngine.ts`, + `phase3-final-report.md`, `phase3-backend-log.md`, `PROJECT-LOG.md` |

Review gates: `phase12-review.json` = **APPROVED** (4 LOW/informational findings, two fixed,
two user-accepted); `phase3-review.json` = **APPROVED** (5 non-blocking findings, listed in §6).

Not part of this work: a pre-existing unstaged whitespace change in `src/audit/ProofLink.tsx`
is left untouched and uncommitted.

---

## 3. Migration / Edge deploy applied vs PENDING

**NONE applied. No DDL, no live write, no Edge deploy, no migration-gate trigger.**

Phase 3 is client-only by design. The Phase 0 gate established — and read-only live
inspection via `pg_get_functiondef` confirmed — that the server chokepoint needed to verify a
relayed decision is **already live** on `cwdyixafvylzgtpsfmwr`: `cashbook_submit_period`,
`cashbook_review_decision`, `cashbook_review_ready`, and the GUC-guarded triggers
`trg_guard_submitted` / `trg_guard_audit_approved`. Phase 3 reuses it exactly (no parallel
path, no new server object), so the HARD MIGRATION GATE was **not triggered**.

- **Migration version applied this task:** none.
- **`get_advisors` run this task:** not required (no DDL applied). The last applied migration
  on this backend (`20261209160000_super_admin_grant_hardening.sql`, a prior task) was recorded
  as advisors-clean (0 security ERRORs).
- **Rollback:** n/a — nothing was applied.
- **PENDING:** an authenticated hosted run of the full shared-device reconnect in **both
  orders** (Treasurer-first and Auditor-first), driving a real `AuditApproved` via a second
  independent sign-off. The MCP connector cannot mint user JWTs or invoke Edge Functions, so
  this round-trip is Preview/CLI-pending (see §4). No server change is required for it — the
  logic is already live.

---

## 4. Per-test PASS / BLOCKED / UNVERIFIED

Local suite on this commit: **typecheck (`tsc --noEmit`) 0 errors; vitest 338 pass** (325
baseline + 13 new relay tests); **eslint 1 pre-existing error + 6 warnings (unchanged); vite
build ok.** The connector cannot mint user JWTs or invoke Edge Functions, so every
authenticated end-to-end reconnect is Preview/CLI-pending, not run here.

| Scenario (user messages 6/7) | Result | Evidence / note |
|---|---|---|
| Burial capture dated by local device date — SAST midnight + month-end regression | **PASS** | `src/db/captureRepo.burialDate.test.ts` (deterministic) |
| One `offline.pin_eligible` capability across sign-in / profile / picker / PIN unlock | **PASS** | `src/features/auth/offlinePinEligibility.test.ts`; matrix-routed, no role strings |
| Online-only roles (Super Admin/HO/Apostle/Overseer/Secretary) never get a PIN prompt or appear in the picker; Super Admin MFA preserved | **PASS** | eligibility tests + `AppHeader` gate (`a1c653d6`) |
| Existing cached profiles | **PASS** | `src/features/auth/offlinePinMultiuser.test.ts` |
| Mixed-role users — offline access stays within the eligible assignment | **PASS** | `pickOfflineEligibleAccess()` per-assignment resolution (`b21d8d0d`) |
| Multiple congregation assignments | **PASS** | per-assignment eligibility tests |
| Treasurer→Auditor switch on a shared device; each identity's queue + proofs preserved | **PASS (unit)** / **BLOCKED (end-to-end)** | `src/db/offlineAuditHandoff.test.ts` + actor-isolation in `auditRelay.test.ts`; authenticated round-trip Preview/CLI-pending |
| Auditor decision recorded offline **before** the first upload; proofs-before-decision ordering (`not_review_ready` if a decision arrives early) | **PASS (unit)** / **BLOCKED (end-to-end)** | `src/utils/auditRelay.test.ts`; server `cashbook_review_ready` gate is live |
| Interrupted / repeated sync idempotency (op-ledger) | **PASS (unit)** / **BLOCKED (end-to-end)** | stable `offlineAuditOpId` replay test; server op-ledger live |
| Submission changed after review → flagged, not approved | **PASS (unit)** / **BLOCKED (end-to-end)** | client `content_changed` guard; server `rejected_stale` binding live |
| Relay attempt under the wrong JWT refused (involvement/independence) | **UNVERIFIED (end-to-end)** | server involvement check + RLS are live and were authenticated-UAT-verified in a prior cycle; connector cannot mint a second JWT here |
| Auditor-only offline approval (Elder/Chairperson `O` refused offline) | **PASS** | `canRecordOfflineAuditApproval()` = `A`, per `USER-DECISION-finding1.md` |
| Full shared-device reconnect, both orders, driving a real `AuditApproved` | **BLOCKED** | Preview/CLI-pending; connector cannot mint JWTs / invoke functions |

---

## 5. What the live server bodies enforce (quoted, per the brief)

Verified by full `pg_get_functiondef` on `cwdyixafvylzgtpsfmwr` (read-only). The complete
verbatim bodies are in `phase3-final-report.md §B/§C`; the decisive clauses:

**`cashbook_review_decision`** — origin is the JWT, not a client id:
```sql
v_uid uuid := auth.uid();
if v_uid is null then raise exception 'not_authorised' using errcode = '42501'; end if;
```
Authority re-derived every call from `user_hierarchy_access` (active, `start_date <= now()`,
`end_date is null or >= now()`, congregation in `get_my_hierarchy_ids()`); fresh-revision
binding records `rejected_stale` on `server_revision`/`capture_generation` mismatch; role map
`Auditor→'A'`, `Chairperson→'O'`, **Elder not eligible**; involvement check disqualifies the
submitter or any `CAPTURE/SUBMIT/ACTING_AS_TREASURER/SELF_REVIEW_EXCEPTION` participant; the
unique index blocks a repeat signer (`already_signed`); a lone sign-off stays `Submitted`
"1 of 2"; the completing sign-off requires `needs_auditor_in_pair` satisfied **and**
`cashbook_review_ready` true **and** a verification payload, then drives `AuditApproved` only
via the `cashbook.review_rpc` GUC the `trg_guard_audit_approved` trigger demands.

**`cashbook_review_ready`** (deployed version is newer than the authored foundation — adds
`proof_mandatory` + banked-cash deposit-slip rules) returns true only for: the exact submitted
revision, a frozen manifest row for `(period, capture_generation, revision)`, a balanced
manifest, and — when `congregation_settings.proof_mandatory = true` — every
`EFT/DirectDebit/Burial/Expense` line has ≥1 attachment plus a covering banked-cash deposit
slip for any cash. Both seeded demo congregations currently have `proof_mandatory = false`, so
review-ready there is balanced + manifest only.

---

## 6. Review findings carried forward (non-blocking; `phase3-review.json` APPROVED)

All fail-closed; none block approval. To address before pilot:
1. WYSIWYS re-display at authorisation: the relay panel confirms against a period label + a
   local content-hash equality check, not a re-render of the server-held line items + proofs.
   Re-render the server-held version before enabling confirm.
2. Cross-device Auditor stall: `serverPeriodSync` does not hydrate
   `server_revision`/`capture_generation`, so an Auditor on a device that only hydrated from
   the server sits at "waiting for sync" (fail-closed). Hydrate both coordinates if
   cross-device confirmation is in scope; otherwise document the shared-device-only limit.
3. Op-ledger id not rotated on re-record: a re-review after a changed-and-re-submitted period
   can replay the old op id with a new fingerprint (fail-closed → `rejected_stale`). Mint a
   fresh op id when the reviewed revision or content hash changes.
4. Authenticated hosted run pending (environmental, pre-pilot) — see §3/§4.
5. A `verification_failed` flag set by a transient error after a recorded first sign-off is not
   surfaced until the status changes. Surface the flag even when a first sign-off is recorded.

---

## 7. Leaked-password protection status

**Status: NOT available on the current plan — requires Pro.** The org on
`cwdyixafvylzgtpsfmwr` is **Free tier**. Supabase documentation (Auth → Password security)
states verbatim: *"Leaked password protection is available on the Pro Plan and above."* The
Free-tier dashboard therefore does **not** expose an enable-able leaked-password-protection
toggle; the HaveIBeenPwned Pwned-Passwords check cannot be turned on until the project is on
Pro or above.

This is read-only Supabase Auth configuration. Nothing was toggled. The MCP connector cannot
change Auth config in any case, so this is reported as a **status, not a change**. Action for
the user: enable it from the dashboard after upgrading to Pro, before launch (per message 6).

---

## 8. Commit to push

The SHA for the user to push is recorded in the final chat message (the local docs commit that
carries this report + the updated `PROJECT-LOG.md`). No push, merge, or deploy was performed.
