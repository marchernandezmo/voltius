import { useEffect, useState } from "react";
import { nativeWindowOf } from "@/services/focusWorkspaceWindow";
import type { WindowScope } from "@/stores/workspaceWindowScope";

/** Follow the native window, including OS shortcuts, drag-region double clicks and restored placement. */
export function useWindowMaximized(scope: WindowScope | null) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let disposed = false;
    let sequence = 0;
    const unlisten: Array<() => void> = [];
    const start = async () => {
      const target = await nativeWindowOf(scope);
      if (!target || disposed) return;
      const refresh = async () => {
        const current = ++sequence;
        try {
          const value = await target.isMaximized();
          if (!disposed && current === sequence) setMaximized(value);
        } catch {
          // The native window may already have closed.
        }
      };
      const retain = (off: () => void) => disposed ? off() : unlisten.push(off);
      // Subscribe before the initial query so no resize between setup and query is missed.
      await Promise.allSettled([
        target.onResized(() => void refresh()).then(retain),
        target.onFocusChanged(() => void refresh()).then(retain),
      ]);
      if (!disposed) await refresh();
    };
    void start().catch(() => {});
    return () => {
      disposed = true;
      unlisten.forEach((off) => off());
    };
  }, [scope]);

  return maximized;
}
