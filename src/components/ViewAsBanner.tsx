// Read-only View-as lens banner (FEAT-003). Visible only while a lens is active;
// always exposes an Exit control. Entry/exit are audited by the ViewAs context.
import { useViewAs } from "@/lib/viewAsContext";

export function ViewAsBanner() {
  const { viewAsRole, exit } = useViewAs();
  if (!viewAsRole) return null;
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-3 bg-amber-500 px-3 py-1.5 text-xs font-medium text-amber-950"
    >
      <span>
        Read-only preview — viewing as <strong>{viewAsRole}</strong>. Your real access is unchanged.
      </span>
      <button
        type="button"
        onClick={() => { void exit(); }}
        className="rounded border border-amber-900/40 bg-amber-100 px-2 py-0.5 text-amber-950 hover:bg-amber-50"
      >
        Exit preview
      </button>
    </div>
  );
}
