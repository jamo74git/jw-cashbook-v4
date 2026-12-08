// ─────────────────────────────────────────────────────────────────────────────
// VIEW-AS-ROLE PROVIDER (FEAT-003)
// A temporary, read-only client lens for a Morriscom Super Admin operator. It only
// NARROWS the UI to a chosen role's view; it never elevates, because Supabase RLS and
// the admin-write gate remain bound to the operator's REAL identity. Entry and exit
// are audited under the operator's real identity (VIEW_AS_ENTER / VIEW_AS_EXIT).
//
// The context + useViewAs hook live in viewAsContext.ts; consumers read the effective
// role via effectiveRole (permissions.ts) so the lens flows through the matrix.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useMemo, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import { logAuditAction } from "@/lib/permissions";
import { ViewAsContext, type ViewAsState } from "@/lib/viewAsContext";
import type { Role } from "@/lib/types";

async function currentUserId(): Promise<string | null> {
  const {
    data: { user },
  } = await createClient().auth.getUser();
  return user?.id ?? null;
}

export function ViewAsProvider({ children }: { children: ReactNode }) {
  const [viewAsRole, setViewAsRole] = useState<Role | null>(null);

  const enter = useCallback(async (role: Role) => {
    const userId = await currentUserId();
    if (!userId) return;
    await logAuditAction({
      userId,
      actionType: "VIEW_AS_ENTER",
      entityType: "view_as",
      entityId: userId,
      assumedRole: role,
      comment: `Operator entered read-only View-as ${role}`,
      metadata: { view_as_role: role, timestamp: new Date().toISOString() },
    });
    setViewAsRole(role);
  }, []);

  const exit = useCallback(async () => {
    const previous = viewAsRole;
    if (!previous) return;
    const userId = await currentUserId();
    setViewAsRole(null);
    if (!userId) return;
    await logAuditAction({
      userId,
      actionType: "VIEW_AS_EXIT",
      entityType: "view_as",
      entityId: userId,
      assumedRole: previous,
      comment: `Operator exited read-only View-as ${previous}`,
      metadata: { view_as_role: previous, timestamp: new Date().toISOString() },
    });
  }, [viewAsRole]);

  const value = useMemo<ViewAsState>(() => ({ viewAsRole, enter, exit }), [viewAsRole, enter, exit]);

  return <ViewAsContext.Provider value={value}>{children}</ViewAsContext.Provider>;
}
