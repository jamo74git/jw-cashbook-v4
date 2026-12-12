# tender-financial-readiness — Environment & Baselines

> Setup/confirmation step for the tender-financial-readiness task.
> Captured WITHOUT changing any application code.

## Branch & baseline

- Working branch: `feat/tender-financial-readiness`
- Base / baseline commit: **`078914f5`** — tip of the approved `feat/treasurer-dashboard-v1`
  (docs(offline-pin-relay): final report + project-log close-out). Confirmed via
  `git branch --show-current` and `git log` (HEAD == 078914f5 at branch creation).
- Pre-existing uncommitted change: `src/audit/ProofLink.tsx` (whitespace only) — left
  untouched, NOT reverted, NOT committed.

## Environment confirmation (required before any data change)

- `.env.production` → `NEXT_PUBLIC_SUPABASE_URL=https://cwdyixafvylzgtpsfmwr.supabase.co`
- `.env.local` → `NEXT_PUBLIC_SUPABASE_URL=https://cwdyixafvylzgtpsfmwr.supabase.co`
- Both resolve to Supabase project ref **`cwdyixafvylzgtpsfmwr`**.
- Supabase MCP `get_project(cwdyixafvylzgtpsfmwr)` → name `jw-cashbook-v4`,
  org `hskivsonojglyvmwtemx`, region `eu-west-1`, status `ACTIVE_HEALTHY`, Postgres 17.
- This is the designated **pre-production dev/demo backend** (per
  `.kiro/steering/environment-context.md`; dashboard label "PRODUCTION" does NOT mean the
  app has launched). Confirmed target = demonstration environment.

## Recorded baselines (no code changed)

| Check | Command | Result |
|-------|---------|--------|
| Typecheck | `npx tsc --noEmit` | 0 errors ✅ |
| ESLint | `npm run lint` | 1 error + 6 warnings (baseline) ✅ |
| Vitest | `npx vitest run` | 44 files, 338 passed ✅ |
| Build | `npm run build` | built ok (exit 0) ✅ |

ESLint baseline detail (pre-existing, expected):
- ERROR: `src/db/captureRepo.ts:830:42` `'_params' is defined but never used`.
- 6 warnings: `AuditReviewPage.tsx` (exhaustive-deps), `ui/button.tsx` (react-refresh),
  and `loadData` exhaustive-deps in `CongregationsScreen/HierarchyScreen/OfficersScreen/UsersScreen`.

All four baselines match the expectations recorded in PROJECT-LOG.md.
