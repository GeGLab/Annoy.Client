// REPORTS_UPDATE from the gateway, kept apart so client.ts does not load the reports page code.
type Listener = (accountId: string, serverId: string) => void;
const listeners = new Set<Listener>();
export const onReportsChanged = (listener: Listener) => { listeners.add(listener); return () => void listeners.delete(listener); };
export function emitReportsChanged(accountId: string, serverId: string): void {
  for (const listener of listeners) listener(accountId, serverId);
}
