# FEAT-005 — Per-District Microsoft Entra sign-in: native configuration checklist

Enforcement is IMPLEMENTED in the app but GATED OFF (`district_sso_connections.enforced`
defaults to `false`). Nothing below is live until pilot acceptance + an agreed cutover date,
and none of it is committed to the repo or shipped in the client bundle.

## Must be configured NATIVELY (Supabase dashboard / provider / Edge secrets) — PENDING user

1. **Client Entra tenant details** (needed before any connection row is meaningful):
   - Microsoft Entra **Directory (tenant) ID**.
   - App registration **client ID** and **client secret** (or SAML metadata / signing cert).
   - Approved redirect/callback URL(s) and the sign-in audience.

2. **Supabase Auth provider / plan routing** (confirm which applies):
   - Whether this uses **native Azure OAuth** (Auth > Providers > Azure) or **SSO (SAML)**
     via `supabase sso` (SSO requires the plan that includes it — CONFIRM the project plan).
   - The resulting **IdP connection reference** is recorded in `sso_connections.idp_connection_ref`
     (opaque ref only — NOT the secret). The client gate reads this ref via the self-scoped
     `my_district_entra_gate()` probe.

3. **Enable the auth provider** (native dashboard action; the MCP connector cannot do this):
   - Turn on the Azure/SSO provider with the credentials from (1). Provider **secrets stay in
     Supabase Auth config / Edge secrets only** — never in `sso_connections`, never in the client.

4. **Session claim mapping** (finalise during live integration):
   - `src/lib/districtSso.ts > getEntraSessionContext()` reads the Microsoft identity (`azure`
     provider) and an IdP connection reference from the session. The exact claim location
     (`identity_data.connection_ref` / `app_metadata.sso_connection_ref`) is PROVISIONAL and
     must be reconciled against the real provider's session shape before a District is enforced.

## admin-write redeploy (authorised for this dev/demo backend; CLI handoff)

`admin-write` gained four super-admin-only actions (`list_sso_connections`,
`upsert_sso_connection`, `list_district_sso`, `set_district_sso`). Redeploy via the Supabase
CLI (`supabase functions deploy admin-write`) so the `_shared/superadmin-auth.ts` dependency
bundles natively — per FEAT-004, do NOT hand-transcribe the function through the MCP deploy
call. Until redeployed, the District Setup screen's reads/writes return the current deployed
function's "unknown action" error; the migration + client gate are already live-safe.

## Cutover sequence (per District, AFTER pilot acceptance)

1. Record the approved connection (tenant id + IdP ref, status `approved`) in District Setup.
2. Assign the connection to the District; set rollout `ready` and the agreed cutover date.
3. Only then flip `enforced = true` for that District (via `district_sso_set` / a future
   control) — from that point the HO for that District must sign in through its approved
   Entra connection AND hold an active Cashbook grant for it.
