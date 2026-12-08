# Cashbook DHO imports

Implementation handoff · 28 November 2026 · source archive reported at `43df26c8` on `feat/treasurer-dashboard-v1`. The archive contains no Git metadata, so the source SHA is supplied by the repository owner. No live migration, deployment, invitation, secret change or import was performed.

## Using the import screen

After an authorised deployment, open **Head Office → DHO Imports**. Choose an Apostleship, download the matching CSV, replace the examples, validate, and review the displayed results before confirming. Keep codes as text in spreadsheets, including leading zeros. Use one Apostleship per action. File and body limits are 128 KiB, with a maximum of 100 congregation or officer rows and 20 user rows per request. Large files must be split. Results are exportable without reproducing personnel details.

| Import | Required input | Effect |
|---|---|---|
| Congregations | `overseership_code, congregation_code, congregation_name` | Creates a congregation hierarchy node, congregation and default settings together. The hierarchy node sits directly under the existing Overseership. Existing Eldership links are left alone; new records start without an Eldership assignment. |
| Officers | `overseership_code, congregation_code, officer_code, first_name, rank` | Creates officer records in existing congregations. Retains Church officer codes exactly, with case-sensitive uniqueness per Apostleship. Optional: `last_name, service_status, start_date, end_date`. Status defaults to `serving`, start date to the database date, and end date is open. |
| Users | `email, role, scope_level, scope_code, approval_reference` | Invites new Auth users and configures their one approved Cashbook assignment. Allowed: Treasurer, Chairperson, Auditor or Secretary at Congregation; Overseer at Overseership. The CSV cannot assign Elder, Apostle, HO, DHO or elevated access. It cannot change access for an existing user. |

Import congregations first when new congregations are needed. Officers and accounts are separate; creating an officer does not create a sign-in. DHO should keep the approved roster or approval record outside the application and use its reference in the CSV. An Eldership can be assigned separately in the application; building a new Eldership assignment workflow is outside this change. Check with the Church that case distinguishes codes (for example, `ABC-01` and `abc-01`) before rollout.

An exact matching existing record is reported as already present; changed fields under the same identity or mismatched hierarchy block the batch. Neither congregation nor officer imports overwrite, move or delete a record. The batch and successful operation record commit together. For users, Auth mail and database role assignment are separate: a row can be invited but still awaiting access. If Cashbook cannot confirm an invitation, it stops automatic sends for that row. Have an authorised Auth administrator reconcile the Auth identity and private operation record; don't send another import for that email or grant access just to clear the warning. Retention and reconciliation ownership must be agreed before launch.

## Endpoints for authorised testing

Use `POST /functions/v1/import-congregations`, `/import-officers`, or `/import-users`. Send the project's publishable key on `apikey` and the signed-in DHO user's access token as `Authorization: Bearer …`. No machine credential or service-role key belongs in the browser or handoff. All writes independently verify active, current `HO / District` access **and** a matching explicit district assignment, with the selected Apostleship under that district. Multiple DHO assignments can expose multiple Apostleships in the selector, but each operation can use only one.

Request body:

```json
{
  "mode": "validate",
  "apostleship_code": "TEST-AP-01",
  "rows": [
    {"row_number": 2, "overseership_code": "TEST-OV-01", "congregation_code": "000101", "congregation_name": "Example Congregation"}
  ]
}
```

Validation returns HTTP 200 with `can_commit`, `preview_hash` and a row result for each item. Stop if `can_commit` is false. To confirm, resend the same rows and code with `mode: "commit"`, add an `operation_id` you generated as a UUID, and supply the returned `preview_hash`. Retain that ID for retrying that attempt. A valid, identical retry returns the same congregation/officer outcome or resumes the user operation; changed content with the same key is rejected. The hash detects changed input; permissions are still checked at commit. An existing-account review or row marked `needs_review` is a stop for manual reconciliation. `request_id` identifies a server response. Typical HTTP errors are 400 (input), 401 (authentication), 403 (scope/origin), 409 (operation or concurrent conflict), 413 (size), 415 (content type) and 500 (sanitised server failure). Authentication can also be rejected at the gateway before the handler returns a response.

The repository tests and `validate.ps1` use synthetic data. The PowerShell script validates only. Use a test environment with matching synthetic hierarchy codes and an authorised test DHO; do not put real officer lists or tokens into source or screenshots.

## Release and checks

1. Apply the supplied patch at the repository root with `git apply --check Cashbook_DHO_Imports.patch`, then `git apply Cashbook_DHO_Imports.patch`. If the check fails, review drift in the full repo. Use the existing repository's build, typecheck and test configuration. No package or lockfile changes are required. Do not overwrite unrelated branch work.
2. Confirm the deployment's Supabase target and reconcile the migration ledger before applying anything. A read-only check of the connected Cashbook project showed PostgreSQL 17.11, the legacy global officer code index and generator trigger, the approved November 5 migration versions, and **none of the six November 24 migration versions shown in the supplied archive**. That does not establish whether those changes exist as manually applied objects. Do not bulk-push pending files or repair ledger entries from filename assumptions. Compare the ledger and actual catalog against the intended release branch.
3. Review and test against a disposable Supabase/PostgreSQL 17 baseline that includes the legacy officer trigger and global index. Apply `20261128200000_dho_imports.sql`, then `20261128201000_dho_import_reference_rls.sql`. The first intentionally aborts if the expected legacy index or trigger is missing, or a backfill/foreign-key invariant fails. Do not run the earlier incomplete dashboard draft. Confirm that matching District DHO grants are present, and that an unaffiliated Auth user, a Secretary, an Overseer in another Overseership and a user in another District cannot see or mutate data beyond their scope. Verify live RLS (including effective views and RPC grants), existing proof access, current app/offline sync, interim officers, login and audit after the changes. The new policies narrow reference and attachment reads; they are not a complete audit of historical application policies, audit logs or Storage writes.
4. Before enabling user imports, test an actual test invitation end to end (one approved Inbox, intended origin, Auth account identity, password setup, sign-in and exact access). Validate the workflow with a sender failure, interrupted request and incomplete role assignment. A single Auth invitation template applies project-wide. Test any existing invitation callers before changing it; do not change the template while mixed invitation paths are unverified. Configure the exact HTTPS `/accept-invitation` URL in Auth's redirect allowlist, Edge secret `CASHBOOK_IMPORT_INVITE_URL`, and the destination app. The app's invitation route accepts a token hash in the URL fragment; the approved Invite template should link to `{{ .RedirectTo }}#token_hash={{ .TokenHash }}`. See [Supabase Auth email templates](https://supabase.com/docs/guides/auth/auth-email-templates) and [redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls). The invitation page uses isolated in-memory Auth state and asks users to sign in normally after setting a password.
5. Following review and an explicit release approval, refresh the verified backup and have a named operator apply the reviewed migrations in order. Deploy the matching import functions with JWT verification enabled and the trusted browser origins in `CASHBOOK_IMPORT_ALLOWED_ORIGINS` (comma-separated exact origins). Runtime supplies `SUPABASE_URL` and `SUPABASE_ANON_KEY`; `CASHBOOK_IMPORT_PUBLISHABLE_KEY` is an optional override. The users function uses `SUPABASE_SERVICE_ROLE_KEY` server-side for Auth Admin and one service-only RPC. Deploy the app with working direct routing to the invitation page. If Auth or effective access checks fail, hold or disable `import-users` and keep reconciliation manual. Never reapply the former global index as a routine fallback once code reuse across Apostleships is possible.

## Verification from this handoff

- Executed: synthetic PostgreSQL 17.5 (PGlite 0.3.14) exercises both migrations, rollback, replay, scope, grants, reference reads, legacy/interim codes and invite state transitions. From the repo, run `node tests/imports/check.mjs` with `@electric-sql/pglite@0.3.14` available or `PGLITE_MODULE` pointing to its ESM entry.
- Executed: Deno typecheck of all three entrypoints with the pinned Supabase dependency, and four Deno handler tests (auth/origin; malformed and oversized uploads; sanitised errors; uncertain invite retry). Run `deno test supabase/functions/_shared/dho-import.test.ts`.
- App check: a temporary TypeScript configuration reported the same two missing legacy Next.js modules before and after the patch. The patch added no diagnostics under that configuration.
- Not executed against Supabase: Auth Admin mail exchange, the Edge gateway, simultaneous multi-session transactions, real Vite production build, end-to-end capture/role regression, or hosted writes. The archive did not include the actual Vite configuration, TypeScript configuration or root HTML.
- Deferred: district transaction viewing/export; no change to the existing one-at-a-time `admin-write` handler.
