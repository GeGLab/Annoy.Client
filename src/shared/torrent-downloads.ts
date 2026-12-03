/** Torrent downloads of this computer (torrent rooms). The app never sends pieces to other peers. */
export type TorrentDownloadError = "space" | "write" | "unsupported" | "unsafe" | "engine";
export interface TorrentDownload {
  infoHash: string;
  name: string;
  state: "starting" | "downloading" | "done" | "error";
  error: TorrentDownloadError | null;
  /** 0 to 1. */
  progress: number;
  /** Bytes per second. */
  speed: number;
  peers: number;
}
export interface TorrentDownloads {
  folder: string;
  downloads: TorrentDownload[];
}
/** `file`: the .torrent, when the server has it. */
export interface TorrentDownloadRequest {
  infoHash: string;
  name: string;
  magnet: string;
  file: Uint8Array | null;
}
export const INFO_HASH = /^[a-f0-9]{40}$/;
export const MAGNET = /^magnet:\?xt=urn:bt(?:ih|mh):[a-z0-9]+(?:&|$)/i;

/** Main process → engine, and back. */
export type EngineCommand =
  | { op: "add"; infoHash: string; magnet: string; file: Uint8Array | null; path: string }
  | { op: "remove"; infoHash: string };
export type EngineEvent =
  | { t: "progress"; infoHash: string; name: string | null; ready: boolean; progress: number; speed: number; peers: number }
  | { t: "done"; infoHash: string; name: string }
  | { t: "removed"; infoHash: string }
  | { t: "error"; infoHash: string; code: TorrentDownloadError };
