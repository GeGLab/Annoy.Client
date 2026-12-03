import type { Torrent } from "@annoy/protocol";
import { useEffect, useSyncExternalStore } from "react";
import type { TorrentDownload, TorrentDownloads } from "../../../../shared/torrent-downloads.ts";
import { t as translate } from "../../../../shared/localization/index.ts";
import { confirmAction, confirmWithCheck } from "../../components/ui/action-dialog.tsx";
import { apiFor } from "../../client.ts";
import { getState, setState, toast } from "../../store.ts";

let state: TorrentDownloads = { folder: "", downloads: [] };
const listeners = new Set<() => void>();
function update(next: TorrentDownloads | null): void {
  if (!next) return;
  state = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** Signed in: follows the downloads of this computer, and continues the unfinished ones. */
export function useTorrentEngine(): void {
  useEffect(() => {
    const off = window.annoy?.torrents?.onState(update);
    void window.annoy?.torrents?.get().then(update);
    return off;
  }, []);
}

export const useTorrentFolder = () => useSyncExternalStore(subscribe, () => state.folder);
export const useTorrentDownload = (infoHash: string | null): TorrentDownload | null =>
  useSyncExternalStore(subscribe, () => (infoHash && state.downloads.find((d) => d.infoHash === infoHash)) || null);

/** The IP warning, until turned off. A private tracker's own line always shows. */
async function accepted(torrent: Torrent): Promise<boolean> {
  const warn = getState().settings.torrentWarning;
  if (!warn && !torrent.private) return true;
  const message = [warn && translate("torrents.downloadWarning"), torrent.private && translate("torrents.downloadPrivate")].filter(Boolean).join("\n");
  const options = { title: translate("torrents.downloadTitle"), confirmLabel: translate("torrents.downloadHere") };
  if (!warn) return confirmAction(message, options);
  const answer = await confirmWithCheck(message, { ...options, check: translate("torrents.downloadNoWarning") });
  if (answer.accepted && answer.checked) setState((s) => { s.settings.torrentWarning = false; });
  return answer.accepted;
}

export async function startTorrent(accountId: string, torrent: Torrent): Promise<void> {
  const bridge = window.annoy?.torrents;
  if (!bridge || !torrent.infoHash || !(await accepted(torrent))) return;
  try {
    const file = torrent.hasFile ? await apiFor(accountId).torrentFile(`/channels/${torrent.channelId}/torrents/${torrent.id}`) : null;
    if (!(await bridge.start({ infoHash: torrent.infoHash, name: torrent.name, magnet: torrent.magnet, file: file && new Uint8Array(await file.arrayBuffer()) }))) toast(translate("torrents.error.engine"));
  } catch (error) {
    toast((error as Error).message);
  }
}

export async function cancelTorrent(download: TorrentDownload): Promise<void> {
  if (download.state !== "done" && download.progress > 0 && !(await confirmAction(download.name, { title: translate("torrents.cancelTitle"), confirmLabel: translate("torrents.cancelDownload"), cancelLabel: translate("torrents.keepDownload") }))) return;
  await window.annoy?.torrents?.remove(download.infoHash);
}
