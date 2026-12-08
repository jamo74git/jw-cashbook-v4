import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { importHandler, type Kind } from "./dho-import.ts";
import { decodeJwtAal } from "./superadmin-auth.ts";

export function serveImport(kind: Kind) {
  const url = Deno.env.get("SUPABASE_URL");
  const browserKey = Deno.env.get("CASHBOOK_IMPORT_PUBLISHABLE_KEY") ??
    Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = kind === "users" ? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") : undefined;
  const acceptUrl = kind === "users" ? Deno.env.get("CASHBOOK_IMPORT_INVITE_URL") : undefined;
  const origins = new Set((Deno.env.get("CASHBOOK_IMPORT_ALLOWED_ORIGINS") ?? "")
    .split(",").map((s) => s.trim()).filter(Boolean));
  if (!url || !browserKey || (kind === "users" && (!serviceKey || !acceptUrl))) {
    throw new Error("Cashbook import function configuration is incomplete.");
  }
  if (acceptUrl) {
    const target = new URL(acceptUrl);
    if (target.protocol !== "https:" || target.pathname !== "/accept-invitation" ||
      target.search || target.hash || target.username || target.password || !origins.has(target.origin)) {
      throw new Error("Cashbook import invitation URL must use the configured HTTPS app origin.");
    }
  }
  const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
  const login = createClient(url, browserKey, { auth });
  const admin = serviceKey ? createClient(url, serviceKey, { auth }) : undefined;

  Deno.serve(importHandler(kind, {
    origins,
    async getActor(token) {
      const { data, error } = await login.auth.getUser(token);
      // Read the MFA assurance level from the verified token so the handler can
      // enforce aal2 on these Super-Admin-only imports (FEAT-004).
      const aal = decodeJwtAal(token);
      return {
        data: data?.user && !data.user.is_anonymous ? { id: data.user.id, aal } : null,
        error,
      };
    },
    async runBatch(token, params) {
      const caller = createClient(url, browserKey, {
        auth, global: { headers: { Authorization: "Bearer " + token } },
      });
      const { data, error } = await caller.rpc("dho_import_batch", params);
      return { data, error };
    },
    async step(params) {
      if (!admin) throw new Error("Import step is unavailable.");
      const { data, error } = await admin.rpc("dho_users_import_step", params);
      return { data, error };
    },
    async invite(email, marker) {
      if (!admin || !acceptUrl) throw new Error("Invitation is unavailable.");
      const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
        redirectTo: acceptUrl, data: { cashbook_import_marker: marker },
      });
      return { data: data?.user ? { id: data.user.id } : null, error };
    },
  }));
}
