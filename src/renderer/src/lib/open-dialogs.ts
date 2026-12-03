import { useLayoutEffect, useSyncExternalStore } from "react";

/**
 * How many dialogs are on screen. Browser services and the theater are native layers drawn
 * above the page, so a dialog opened over one would be dimmed, unreachable and invisible.
 */
let open = 0;
const listeners = new Set<() => void>();
const change = (by: number) => { open += by; listeners.forEach((fn) => fn()); };
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export const useDialogOpen = () => useSyncExternalStore(subscribe, () => open > 0);

/** Goes inside a dialog's content, which is mounted only while the dialog is on screen. */
export function DialogPresence() {
  useLayoutEffect(() => { change(1); return () => change(-1); }, []);
  return null;
}
