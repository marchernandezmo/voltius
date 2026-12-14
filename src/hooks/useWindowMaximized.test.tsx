import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { useWindowMaximized } from "./useWindowMaximized";

const h = vi.hoisted(() => ({
  maximized: false,
  resize: () => {},
  focus: () => {},
  offResize: vi.fn(),
  offFocus: vi.fn(),
  nativeWindowOf: vi.fn(),
}));
vi.mock("@/services/focusWorkspaceWindow", () => ({ nativeWindowOf: h.nativeWindowOf }));

beforeEach(() => {
  h.maximized = false;
  h.offResize.mockClear();
  h.offFocus.mockClear();
  h.nativeWindowOf.mockReset().mockResolvedValue({
    isMaximized: async () => h.maximized,
    onResized: async (cb: () => void) => { h.resize = cb; return h.offResize; },
    onFocusChanged: async (cb: () => void) => { h.focus = cb; return h.offFocus; },
  });
});

test("reads initial maximized state and tracks native resize and focus changes", async () => {
  h.maximized = true;
  const { result, unmount } = renderHook(() => useWindowMaximized(null));
  await waitFor(() => expect(result.current).toBe(true));
  h.maximized = false;
  await act(async () => h.resize());
  expect(result.current).toBe(false);
  h.maximized = true;
  await act(async () => h.focus());
  expect(result.current).toBe(true);
  unmount();
  expect(h.offResize).toHaveBeenCalledOnce();
  expect(h.offFocus).toHaveBeenCalledOnce();
});

test("uses the workspace window scope rather than the main native window", async () => {
  const scope = { id: "workspace", document, stores: new Map(), cleanup: new Set<() => void>() };
  const { unmount } = renderHook(() => useWindowMaximized(scope));
  await waitFor(() => expect(h.nativeWindowOf).toHaveBeenCalledWith(scope));
  unmount();
  await waitFor(() => expect(h.offResize).toHaveBeenCalledOnce());
});

test("releases listeners that finish registering after unmount", async () => {
  let resolve!: (off: () => void) => void;
  const registered = new Promise<() => void>((r) => { resolve = r; });
  const onResized = vi.fn(() => registered);
  h.nativeWindowOf.mockResolvedValue({
    isMaximized: async () => true,
    onResized,
    onFocusChanged: async () => h.offFocus,
  });
  const { unmount } = renderHook(() => useWindowMaximized(null));
  await waitFor(() => expect(onResized).toHaveBeenCalledOnce());
  unmount();
  resolve(h.offResize);
  await waitFor(() => expect(h.offResize).toHaveBeenCalledOnce());
  expect(h.offFocus).toHaveBeenCalledOnce();
});
