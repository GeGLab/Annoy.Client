import { has, Permission, type ReportList, type ServerState } from "@annoy/protocol";
import { useEffect, useSyncExternalStore } from "react";
import { apiFor } from "../../client.ts";
import { channelPerms } from "../../perms.ts";
import { onReportsChanged } from "./events.ts";

// Reports of a community's files and torrents, for its moderators (decided 2026-12-03).
// Read when someone looks and again on each REPORTS_UPDATE while anyone still looks.

interface Entry { list: ReportList | null; watchers: number; listeners: Set<() => void>; loading: boolean; again: boolean }
const entries = new Map<string, Entry>();
const key = (accountId: string, serverId: string) => `${accountId}:${serverId}`;
const entry = (k: string) => entries.get(k) ?? (entries.set(k, { list: null, watchers: 0, listeners: new Set(), loading: false, again: false }), entries.get(k)!);

async function load(accountId: string, serverId: string): Promise<void> {
  const e = entry(key(accountId, serverId));
  if (e.loading) { e.again = true; return; }
  e.loading = true;
  try {
    do {
      e.again = false;
      e.list = await apiFor(accountId).get<ReportList>(`/servers/${encodeURIComponent(serverId)}/reports`).catch(() => e.list);
      for (const listener of e.listeners) listener();
    } while (e.again && e.watchers > 0);
  } finally { e.loading = false; }
}

onReportsChanged((accountId, serverId) => {
  if ((entries.get(key(accountId, serverId))?.watchers ?? 0) > 0) void load(accountId, serverId);
});

export function setReportList(accountId: string, serverId: string, list: ReportList): void {
  const e = entry(key(accountId, serverId));
  e.list = list;
  for (const listener of e.listeners) listener();
}

/** The community's reports while `enabled`; null until read. */
export function useReports(accountId: string, serverId: string, enabled: boolean): ReportList | null {
  const k = key(accountId, serverId);
  const list = useSyncExternalStore(
    (listener) => { const e = entry(k); e.listeners.add(listener); return () => e.listeners.delete(listener); },
    () => (enabled ? entries.get(k)?.list ?? null : null),
  );
  useEffect(() => {
    if (!enabled) return;
    const e = entry(k);
    e.watchers++;
    void load(accountId, serverId);
    return () => { e.watchers--; };
  }, [accountId, serverId, enabled, k]);
  return list;
}

/** Moderators of at least one files or torrent room review its reports. */
export function canReviewReports(state: ServerState, userId: string): boolean {
  if (has(state.permissions, Permission.MANAGE_MESSAGES)) return true;
  return state.channels.some((c) => (c.type === "files" || c.type === "torrent") && has(channelPerms(state, userId, c), Permission.VIEW_CHANNEL | Permission.MANAGE_MESSAGES));
}
