# Phase 3 — final report: reconnect sync relay with server-side verification

Branch `feat/treasurer-dashboard-v1`. Client-only; no backend migration, no live write, no
push, no deploy. Baselines green: **typecheck 0**, **vitest 338 pass** (325 baseline + 13
new relay tests), **eslint 1 pre-existing error + 6 warnings** (unchanged), **vite build ok**.

---

## A. What was built (and why it is client-only)

The Phase 0 gate concluded, and live inspection confirmed, that a relayed audit approval
cannot be verified from device-local evidence: the server proves origin from `auth.uid()`
(the JWT), never from a Dexie PIN/user-id. So the offline decision is a **draft intent**,
finalised only in the Auditor's own authenticated session. The server chokepoint that does
the verification — `cashbook_submit_period`, `cashbook_review_decision`, `cashbook_review_ready`
and the GUC-guarded triggers — is **already live** on `cwdyixafvylzgtpsfmwr`. Phase 3 reuses
it exactly; no parallel path, no new server object, so the migration gate was not triggered.

**Files:**
- `src/db/schema.ts` — additive, optional, non-indexed `LocalPeriod` fields (no schema-version
  bump): `serverRevision`/`captureGeneration` (from the submit RPC result) and the relay
  binding/outcome fields (`offlineAuditOpId`, `offlineAuditReviewedRevision`,
  `offlineAuditReviewedContentHash`, `offlineAuditConfirmedAt`, `offlineAuditServerStatus`,
  `offlineAuditFinalizedAt`, `offlineAuditFlagReason`).
- `src/db/captureRepo.ts` — `recordOfflineAuditApproval` now freezes the intent's op-id +
  reviewed revision + reviewed content hash; new `confirmOfflineAuditForSync` (the Auditor's
  in-session WYSIWYS confirmation, fail-closed on wrong actor / not-submitted / content drift).
- `src/utils/auditRelay.ts` — the relay: actor-isolation filter, state machine, content-match
  guard, ordered dispatch into `cashbook_review_decision`, error→flag classification.
- `src/utils/syncEngine.ts` — persists `server_revision`/`capture_generation` after
  `cashbook_submit_period`; at the end of an **actor-scoped** sync run, dispatches that
  actor's confirmed audit intents (ordered: capture/proofs first, then the approval).
- `src/audit/OfflineAuditRelayPanel.tsx` + `AuditDashboard.tsx` — the online, authenticated
  confirmation/relay surface with distinct visible states.

**How the required properties are met:**
- *One ordered flow.* Under the actor's JWT, `syncPending` reconciles that actor's capture +
  proofs first, then `dispatchAuditIntents` submits the approval. A decision whose capture has
  not reached the server is held (`captureSyncedForReview` false → `waitingForSync`).
- *Idempotent / resumable.* A stable `offlineAuditOpId` (frozen at record time) is the op-ledger
  key, so a replay returns the recorded server result; a finalised intent is a no-op (`skipped`).
- *Changed submission flagged, not approved.* `auditIntentContentMatches` compares the intent's
  reviewed revision + content hash against the current submitted values; a mismatch is flagged
  `content_changed` and the RPC is never called.
- *Verification failure flagged.* Any RPC error is mapped (`classifyReviewError`) to
  `rejected_stale` / `not_review_ready` / `needs_auditor_in_pair` / `signer_involved` /
  `already_signed` / `not_authorised` / `verification_failed` and recorded; never silently approved.
- *Actor isolation.* `filterAuditIntentsForActor` only ever dispatches an intent under the
  identity that recorded it (fail-closed on an empty/missing actor), so a shared device never
  submits one person's decision under another's JWT.
- *Confirmation step.* The queue is preserved until the Auditor confirms the exact submitted
  version in their authenticated session (`offlineAuditConfirmedAt`); unconfirmed intents are
  never dispatched.
- *Two-person rules unchanged.* A single offline Auditor sign-off records "1 of 2" on the
  server and the period stays `Submitted` (`awaitingSecondSignoff`) until an independent
  second sign-off completes it — exactly the live rule.

---

## B. What the LIVE `cashbook_review_decision` body enforces (verbatim)

Verified by full `pg_get_functiondef` on `cwdyixafvylzgtpsfmwr`; byte-identical to
`supabase/migrations/20261105120000_two_person_signoff.sql`. The enforcement clauses, quoted
exactly:

```sql
v_uid uuid := auth.uid();
...
if v_uid is null then
  raise exception 'not_authorised' using errcode = '42501';
end if;
```
Origin is the JWT, not a client id.

```sql
-- (a) Idempotent replay
select result into v_prior from public.cashbook_op_ledger where op_id = p_decision_op_id;
if found then
  if (v_prior ->> 'payload_fingerprint') is distinct from p_payload_fingerprint then
    raise exception 'op_id_fingerprint_conflict' using errcode = '40001';
  end if;
  return v_prior;
end if;
```

```sql
-- (c) Authority ... Derived from the JWT + user_hierarchy_access, NEVER from client-supplied ids.
select uha.role into v_role
  from public.user_hierarchy_access uha
 where uha.user_id = v_uid
   and uha.status = 'active'
   and uha.start_date <= now()
   and (uha.end_date is null or uha.end_date >= now())
   and v_period.congregation_id in (select public.get_my_hierarchy_ids())
 order by case uha.role when 'Auditor' then 0 when 'Chairperson' then 1 else 2 end
 limit 1;
if v_role is null then
  raise exception 'not_authorised' using errcode = '42501';
end if;
```

```sql
-- Fresh-revision binding
if v_period.server_revision is distinct from p_reviewed_revision
   or v_period.capture_generation is distinct from p_capture_generation then
  insert into public.cashbook_review_decision (... outcome ...) values (... 'rejected_stale' ...);
  raise exception 'rejected_stale' using errcode = '40001';
end if;
```

```sql
-- Role resolution: Auditor -> 'A'; Chairperson -> 'O' (acting). Elder is NOT eligible
if v_role = 'Auditor' then v_perm := 'A';
elsif v_role = 'Chairperson' then v_perm := 'O';
else raise exception 'signer_role_not_eligible' using errcode = '42501';
end if;
```

```sql
-- Involvement (independence): submitter or any CAPTURE/SUBMIT/ACTING_AS_TREASURER/SELF_REVIEW_EXCEPTION participant disqualified
select (v_period.submitted_by = v_uid)
    or exists ( select 1 from public.audit_log al
         where al.entity_type = 'cashbook_period' and al.entity_id = p_period_id
           and al.user_id = v_uid
           and al.action_type in ('CAPTURE','SUBMIT','ACTING_AS_TREASURER','SELF_REVIEW_EXCEPTION') )
  into v_involved;
if v_involved then raise exception 'signer_involved' using errcode = '42501'; end if;
```

```sql
-- same signer twice blocked by the unique index -> mapped to already_signed
exception when unique_violation then raise exception 'already_signed' using errcode = '23505';
```

```sql
-- First sign-off: stays Submitted, "1 of 2"
if v_slot = 1 then ... return jsonb_build_object('status','Submitted','signoffs',1, ...); end if;
```

```sql
-- Completing (second) sign-off: pair must include a real Auditor AND Review_Ready, else rollback
if not v_has_auditor then raise exception 'needs_auditor_in_pair' using errcode = '42501'; end if;
v_ready := public.cashbook_review_ready(p_period_id, p_reviewed_revision);
if not coalesce(v_ready, false) then raise exception 'not_review_ready' using errcode = '42501'; end if;
if p_verification is null then raise exception 'verification_required' using errcode = '22023'; end if;
perform set_config('cashbook.review_rpc', '1', true);
update public.cashbook_period set status = 'AuditApproved', server_revision = server_revision + 1 ...;
insert into public.audit_log (..., 'AUDIT_APPROVE', ...);
-- Chairperson acting-auditor also writes SELF_REVIEW_EXCEPTION (steering #6)
return jsonb_build_object('status','AuditApproved','signoffs',2, ...);
```

The transition to `AuditApproved` is possible ONLY through this RPC: `trg_guard_audit_approved`
rejects any direct `status='AuditApproved'` UPDATE unless `cashbook.review_rpc` GUC = '1'.

---

## C. What the LIVE `cashbook_review_ready` body enforces (verbatim)

The deployed version is NEWER than the authored foundation migration — it adds a
`proof_mandatory` gate and a banked-cash deposit-slip rule. Quoted exactly:

```sql
select * into v_period from public.cashbook_period where id = p_period_id;
if not found then return false; end if;
if v_period.server_revision is distinct from p_reviewed_revision then
  return false;  -- stale / not the submitted revision
end if;

select * into v_manifest from public.cashbook_submission_manifest
 where period_id = p_period_id
   and capture_generation = v_period.capture_generation
   and revision = p_reviewed_revision;
if not found then return false; end if;   -- submit RPC never froze a manifest for this revision
if not v_manifest.balanced then return false; end if;

select coalesce(cs.proof_mandatory, false) into v_mandatory
  from public.congregation_settings cs
  where cs.congregation_id = v_period.congregation_id;

if not coalesce(v_mandatory, false) then
  return true;   -- proof not mandatory: balanced + manifest only; skip ALL proofs
end if;

-- proof_mandatory = true:
-- (a) every EFT/DirectDebit/Burial/Expense line must have >=1 cashbook_attachment, else false
-- (b) if the period contains Cash/CashPending/CashBanked, a covering cashbook_deposit_slip_period
--     row must exist (own-service or shared same-week Combined slip), else false
return true;
```

So finalisation requires: the exact submitted revision, a frozen manifest for it, a balanced
manifest, and — when the congregation has `proof_mandatory = true` — full non-cash proof
coverage plus a covering banked-cash deposit slip for any cash. Both seeded demo congregations
currently have `proof_mandatory = false` (PROJECT-LOG), so review-ready there is balanced +
manifest only; making proofs mandatory is a settings change, and the client default in
`captureRepo.getProofMandatory` flips with it (steering #4).

---

## D. PENDING (connector cannot mint user JWTs / invoke Edge Functions)

- Authenticated hosted run of the full shared-device reconnect, **both orders**
  (Treasurer-first and Auditor-first), driving a real `AuditApproved` via a second
  independent sign-off. The server logic is live and was authenticated-UAT-verified in a
  prior cycle; the relay client logic is proven by `src/utils/auditRelay.test.ts`.
- Point 6 (phone layout / capture redesign) is OUT OF SCOPE (deferred by the user).
