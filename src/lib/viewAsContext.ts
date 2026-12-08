// View-as-role context + hook (FEAT-003). Kept separate from the provider component
// so each module exports only components OR only non-components (react-refresh).
import { createContext, useContext } from "react";
import type { Role } from "@/lib/types";

export interface ViewAsState {
  /** The active View-as role, or null when the operator sees their own view. */
  viewAsRole: Role | null;
  /** Enter the lens for `role` (audited under the real identity). */
  enter: (role: Role) => Promise<void>;
  /** Exit the lens (audited). No-op when not viewing as anyone. */
  exit: () => Promise<void>;
}

export const ViewAsContext = createContext<ViewAsState | null>(null);

export function useViewAs(): ViewAsState {
  const ctx = useContext(ViewAsContext);
  if (!ctx) {
    // Fail-closed: outside a provider there is no lens.
    return { viewAsRole: null, enter: async () => {}, exit: async () => {} };
  }
  return ctx;
}
