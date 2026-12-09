# FEAT-001 — Phase 0 / Phase 1 live-verification evidence

Project ref: `cwdyixafvylzgtpsfmwr`. Branch: `feat/treasurer-dashboard-v1`.

## Local verification (DONE, commit 84b425c5)
- `npm run typecheck` — 0 errors.
- `npm run lint` — baseline: 1 pre-existing error (`_params` unused in `src/db/captureRepo.ts`) + 6 warnings.
- `npm test` — 264 passed (35 files).
- `npm run build` — ok.

## Phase 0 — admin-write gate matrix (BLOCKED / PENDING)
The deployed `admin-write` HTTP gate matrix (no-auth -> 401, invalid-bearer -> 401,
non-HO -> 403, unknown-action -> 400) and the create_user/create_officer/list_users
round-trips CANNOT be driven from this environment: the Supabase MCP connector has no
"invoke Edge Function" capability and no way to mint a user JWT.
Status: PENDING the user — to be confirmed by authenticated calls from the app / curl,
and by browser click-throughs on the Vercel Preview. Gate shape is unchanged from the
already-deployed function (service-role 500 -> Bearer 401 -> auth.getUser 401 -> active
HO access 403 -> validate body 400), now with two added write actions.

## Phase 1 — ho_create_congregation / ho_update_congregation (DONE, live-verified)
Migration `20261209120000_ho_create_congregation` applied (after native-approval retry) —
`{"success":true}`. admin-write redeployed (version 2, verify_jwt:false, self-gate unchanged).
Functions confirmed: both SECURITY DEFINER, EXECUTE granted to `{postgres, service_role}`
only (NOT anon/authenticated/public).

SYNTH- authority checks via authenticated DB-layer calls to the RPCs. Actor = existing
demo HO `98e4791c-dfe3-4571-b8d5-bd3496acba7d` (Gauteng District `10000000-…-003`). Every
scenario wrapped in `begin; … rollback;` so NOTHING persisted (post-run count of
`SYNTH-FEAT001%` nodes/congregations/settings = 0,0,0 — demo data intact, no cleanup needed).

| # | Scenario | Expected | Result |
|---|----------|----------|--------|
| 1 | In-scope create (Overseership Westrand `…-005`) | success; node+cong+settings; district/apostleship resolved | PASS — cong_rows=1, node_under_overseership=1, settings_rows=1, district `…-003`, apostleship `…-004`, property_status owned |
| 2 | Out-of-scope create (SYNTH District2's Overseership) | errcode 42501 | PASS — `ERROR: 42501: CONGREGATION_SCOPE_FORBIDDEN` from ho_create_congregation |
| 3a | In-scope update | success; fields updated, updated_by=actor | PASS — property_status/water/elec/address/contact/gps all set, updated_by_actor=true |
| 3b | Out-of-scope update (cong in SYNTH District3) | errcode 42501 | PASS — `ERROR: 42501: CONGREGATION_SCOPE_FORBIDDEN` from ho_update_congregation |
| 4 | Orphan check: congregations insert fails after node insert | no orphan hierarchy node | PASS — node-code-free/cong-code-taken forced unique_violation; `nodes_with_orph_code=0` (RPC node rolled back) |

errcode 42501 maps to HTTP 403 in admin-write (`createCongregation`/`updateCongregation`
return 403 when `error.code==='42501'`, else 400). Validation errors use 22023 -> 400.

### Still PENDING the user (connector cannot invoke Edge Functions / mint a user JWT)
- Phase 0 admin-write HTTP gate matrix: no-auth -> 401, invalid-bearer -> 401, non-HO -> 403,
  unknown-action -> 400 (gate code unchanged from the already-deployed function; now two more
  write actions). Confirm from the app or `curl` with a real HO session token.
- Vercel Preview browser click-throughs for HO Congregation create/edit.
