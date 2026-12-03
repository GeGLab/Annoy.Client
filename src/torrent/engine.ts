// The torrent engine, in its own process (Electron utilityProcess): started by the first download,
// stopped after the last one. It only downloads: no piece is ever sent, and a torrent is dropped as
// soon as it is complete.
import "./loopback.ts";
import "./no-upload.ts";
import { statfs } from "node:fs/promises";
import { resolve, sep } from "node:path";
import parseTorrent from "parse-torrent";
import WebTorrent, { type Torrent } from "webtorrent";
import type { EngineCommand, EngineEvent, TorrentDownloadError } from "../shared/torrent-downloads.ts";
import { publicTrackers } from "./trackers.ts";

const port = process.parentPort;
const send = (event: EngineEvent) => port.postMessage(event);
/** Never fill the disk to the last byte. */
const MARGIN = 200 * 1024 * 1024;

/** Tests: only these peers, and nothing of the torrent network. */
const testPeers = (process.argv[2] ?? "").split(",").filter(Boolean);

const client = new WebTorrent({ ...(testPeers.length && { dht: false, tracker: false, secure: 0 }), natUpnp: false, natPmp: false, utp: false, lsd: false, webSeeds: false, seedOutgoingConnections: false });
client.on("error", () => {
  for (const infoHash of [...torrents.keys()]) fail(infoHash, "engine");
});
const torrents = new Map<string, Torrent>();

function drop(infoHash: string, then: () => void): void {
  const torrent = torrents.get(infoHash);
  torrents.delete(infoHash);
  if (!torrent || torrent.destroyed) return then();
  torrent.destroy({ destroyStore: false }, then);
}
function fail(infoHash: string, code: TorrentDownloadError): void {
  if (torrents.has(infoHash)) drop(infoHash, () => send({ t: "error", infoHash, code }));
}

async function add({ infoHash, magnet, file, path }: Extract<EngineCommand, { op: "add" }>): Promise<void> {
  if (torrents.has(infoHash)) return;
  let parsed: Awaited<ReturnType<typeof parseTorrent>>;
  try {
    parsed = await parseTorrent(file ?? magnet);
    if (parsed.infoHash !== infoHash) throw new Error("another torrent");
  } catch {
    send({ t: "error", infoHash, code: "unsupported" });
    return;
  }
  // Built from known fields only: no web seeds and no address to fetch the metadata from.
  const source = { ...(file ? parsed : { infoHash, name: parsed.name }), announce: publicTrackers(parsed.announce ?? []), urlList: [] };
  // With no-upload.ts, no piece leaves this computer. (A client uploadLimit of 0 would also stop the handshakes.)
  const torrent = client.add(source, { path, uploads: 0 });
  torrents.set(infoHash, torrent);
  torrent.on("infoHash", () => { for (const peer of testPeers) torrent.addPeer(peer); });
  torrent.on("error", (error: Error & { code?: string }) => fail(infoHash, error.code === "ENOSPC" ? "space" : error.code?.startsWith("E") ? "write" : "engine"));
  torrent.on("metadata", () => {
    const root = resolve(path) + sep;
    const safe = torrent.files.every((item) => {
      const target = resolve(path, item.path);
      return target.startsWith(root) && !item.path.includes("\0") && !(process.platform === "win32" && item.path.includes(":"));
    });
    if (!safe) return fail(infoHash, "unsafe");
  });
  torrent.on("ready", () => {
    void statfs(path).then((disk) => {
      if (disk.bavail * disk.bsize < torrent.length * (1 - torrent.progress) + MARGIN) fail(infoHash, "space");
    }, () => fail(infoHash, "write"));
  });
  torrent.on("done", () => {
    if (torrents.has(infoHash)) drop(infoHash, () => send({ t: "done", infoHash, name: torrent.name }));
  });
}

setInterval(() => {
  for (const [infoHash, torrent] of torrents)
    send({ t: "progress", infoHash, name: torrent.ready ? torrent.name : null, ready: torrent.ready, progress: torrent.progress, speed: torrent.downloadSpeed, peers: torrent.numPeers });
}, 1000);

port.on("message", ({ data }: { data: EngineCommand }) => {
  if (data.op === "add") void add(data).catch(() => { torrents.delete(data.infoHash); send({ t: "error", infoHash: data.infoHash, code: "engine" }); });
  else drop(data.infoHash, () => send({ t: "removed", infoHash: data.infoHash }));
});
