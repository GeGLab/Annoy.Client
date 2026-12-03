import { app, dialog, ipcMain, shell, utilityProcess, type BrowserWindow, type UtilityProcess } from "electron";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, parse, resolve } from "node:path";
import { INFO_HASH, MAGNET, type EngineCommand, type EngineEvent, type TorrentDownload, type TorrentDownloadRequest, type TorrentDownloads } from "../shared/torrent-downloads.ts";
import { t as translate } from "../shared/localization/index.ts";
import { readPreferences, writePreferences } from "./settings-file.ts";

interface Saved { infoHash: string; name: string; magnet: string; folder: string; done: boolean; path: string | null }
interface Values { folder: string | null; downloads: Saved[] }

const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length > 0 && value.length <= max;
function normalize(raw: unknown): Values {
  const value = (raw ?? {}) as Record<string, unknown>;
  const list = Array.isArray(value.downloads) ? (value.downloads as Saved[]) : [];
  return {
    folder: text(value.folder, 4096) ? value.folder : null,
    downloads: list.filter((d) => d && INFO_HASH.test(d.infoHash) && text(d.name, 1000) && text(d.magnet, 200_000) && text(d.folder, 4096) && typeof d.done === "boolean" && (d.path === null || text(d.path, 8192))).slice(0, 500),
  };
}

/** A free name in the folder: an existing file is never replaced. */
function freePath(folder: string, name: string): string {
  const { name: base, ext } = parse(name);
  for (let n = 1; ; n++) {
    const path = join(folder, n === 1 ? name : `${base} (${n})${ext}`);
    if (!existsSync(path)) return path;
  }
}

/** Windows asks before running something that came from the internet, as for a browser's download. */
async function markFromInternet(path: string): Promise<void> {
  if (process.platform !== "win32") return;
  const entries = await readdir(path, { recursive: true, withFileTypes: true }).catch(() => null);
  const files = entries ? entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)) : [path];
  for (const file of files) await writeFile(`${file}:Zone.Identifier`, "[ZoneTransfer]\r\nZoneId=3\r\n").catch(() => undefined);
}

export function registerTorrents(window: () => BrowserWindow | null, authorized: (event: Electron.IpcMainInvokeEvent) => boolean) {
  const preferences = join(app.getPath("userData"), "torrents.json");
  const sources = join(app.getPath("userData"), "torrents");
  const values = readPreferences(preferences, normalize);
  const live = new Map<string, TorrentDownload>();
  for (const d of values.downloads) live.set(d.infoHash, { infoHash: d.infoHash, name: d.name, state: d.done ? "done" : "starting", error: null, progress: d.done ? 1 : 0, speed: 0, peers: 0 });
  let engine: UtilityProcess | null = null;
  let resumed = false;
  const running = new Set<string>();
  const removing = new Map<string, () => void>();

  const folder = () => values.folder ?? app.getPath("downloads");
  const save = () => { try { writePreferences(preferences, values); } catch { /* The list is kept until the app closes. */ } };
  const snapshot = (): TorrentDownloads => ({ folder: folder(), downloads: [...live.values()] });
  const emit = () => { const win = window(); if (win && !win.isDestroyed()) win.webContents.send("torrents:state", snapshot()); };
  const saved = (infoHash: string) => values.downloads.find((d) => d.infoHash === infoHash);
  /** Unfinished files stay apart, so cancelling never touches anything else of the user. */
  const workOf = (d: Saved) => join(d.folder, `.annoy-${d.infoHash.slice(0, 12)}`);
  const sourceOf = (infoHash: string) => join(sources, `${infoHash}.torrent`);
  const set = (infoHash: string, patch: Partial<TorrentDownload>) => { const item = live.get(infoHash); if (item) live.set(infoHash, { ...item, ...patch }); };
  const send = (command: EngineCommand) => engine?.postMessage(command);

  function idle(infoHash: string): void {
    running.delete(infoHash);
    if (running.size || removing.size || !engine) return;
    const last = engine;
    engine = null;
    last.kill();
  }

  async function finish(infoHash: string, name: string): Promise<void> {
    const item = saved(infoHash);
    if (!item) return;
    try {
      const work = workOf(item);
      const [entry] = await readdir(work);
      if (!entry) throw new Error("empty");
      const path = freePath(item.folder, entry);
      await rename(join(work, entry), path);
      await markFromInternet(path);
      await rm(work, { recursive: true, force: true });
      await rm(sourceOf(infoHash), { force: true });
      Object.assign(item, { done: true, path, name });
      set(infoHash, { state: "done", name, progress: 1, speed: 0, peers: 0 });
      save();
    } catch {
      set(infoHash, { state: "error", error: "write", speed: 0, peers: 0 });
    }
    emit();
  }

  function onEvent(event: EngineEvent): void {
    if (event.t === "progress") {
      if (!running.has(event.infoHash)) return;
      const item = saved(event.infoHash);
      if (item && event.name && event.name !== item.name) { item.name = event.name; save(); }
      set(event.infoHash, { state: event.ready ? "downloading" : "starting", progress: event.progress, speed: event.speed, peers: event.peers, ...(event.name && { name: event.name }) });
      return emit();
    }
    if (event.t === "removed") {
      removing.get(event.infoHash)?.();
      removing.delete(event.infoHash);
      return idle(event.infoHash);
    }
    idle(event.infoHash);
    if (event.t === "done") return void finish(event.infoHash, event.name);
    set(event.infoHash, { state: "error", error: event.code, speed: 0, peers: 0 });
    emit();
  }

  function start(): void {
    if (engine) return;
    // Development only: these peers instead of the torrent network (tests/torrents.spec.ts).
    const peers = app.isPackaged ? "" : (globalThis.process.env.ANNOY_TEST_TORRENT_PEERS ?? "");
    const process = utilityProcess.fork(join(import.meta.dirname, "torrent-engine.js"), peers ? [peers] : [], { serviceName: "Annoy torrents", stdio: "ignore" });
    engine = process;
    process.on("message", (event: EngineEvent) => { if (engine === process || removing.size) onEvent(event); });
    process.on("exit", () => {
      for (const done of removing.values()) done();
      removing.clear();
      if (engine !== process) return;
      engine = null;
      for (const infoHash of running) set(infoHash, { state: "error", error: "engine", speed: 0, peers: 0 });
      running.clear();
      emit();
    });
  }

  async function run(item: Saved): Promise<void> {
    if (running.has(item.infoHash)) return;
    running.add(item.infoHash);
    set(item.infoHash, { state: "starting", error: null, speed: 0, peers: 0 });
    emit();
    try {
      const path = workOf(item);
      await mkdir(path, { recursive: true });
      const file = await readFile(sourceOf(item.infoHash)).catch(() => null);
      // Cancelled, or the session ended, while the files were read.
      if (!running.has(item.infoHash) || saved(item.infoHash) !== item) return;
      start();
      send({ op: "add", infoHash: item.infoHash, magnet: item.magnet, file, path });
    } catch {
      idle(item.infoHash);
      set(item.infoHash, { state: "error", error: "write" });
      emit();
    }
  }

  async function remove(infoHash: string): Promise<void> {
    const item = saved(infoHash);
    if (!item) return;
    if (running.delete(infoHash) && engine) {
      const closed = new Promise<void>((done) => { removing.set(infoHash, done); setTimeout(done, 5000).unref(); });
      send({ op: "remove", infoHash });
      await closed;
      removing.delete(infoHash);
      idle(infoHash);
    }
    values.downloads = values.downloads.filter((d) => d !== item);
    live.delete(infoHash);
    save();
    // Finished files are the user's; only what was still being downloaded goes away.
    if (!item.done) await rm(workOf(item), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    await rm(sourceOf(infoHash), { force: true }).catch(() => undefined);
    emit();
  }

  ipcMain.handle("torrents:get", (event) => {
    if (!authorized(event)) return null;
    // The first reading after signing in continues what the last session left.
    if (!resumed) {
      resumed = true;
      for (const item of values.downloads) if (!item.done && live.get(item.infoHash)?.state !== "error") void run(item);
    }
    return snapshot();
  });
  ipcMain.handle("torrents:start", async (event, raw: unknown) => {
    const request = raw as TorrentDownloadRequest | null;
    if (!authorized(event) || !request || !INFO_HASH.test(request.infoHash) || !text(request.name, 1000) || !text(request.magnet, 200_000) || !MAGNET.test(request.magnet)
      || !(request.file === null || (request.file instanceof Uint8Array && request.file.byteLength <= 10 * 1024 * 1024))) return false;
    const old = saved(request.infoHash);
    if (running.has(request.infoHash)) return true;
    // After an error the pieces already on disk are used again; a finished one is downloaded anew.
    if (old?.done) await remove(old.infoHash);
    const item: Saved = old && !old.done ? old : { infoHash: request.infoHash, name: request.name, magnet: request.magnet, folder: folder(), done: false, path: null };
    if (item !== old) {
      values.downloads.push(item);
      live.set(item.infoHash, { infoHash: item.infoHash, name: item.name, state: "starting", error: null, progress: 0, speed: 0, peers: 0 });
    }
    if (request.file) await mkdir(sources, { recursive: true }).then(() => writeFile(sourceOf(item.infoHash), request.file!, { mode: 0o600 })).catch(() => undefined);
    save();
    await run(item);
    return true;
  });
  ipcMain.handle("torrents:remove", async (event, infoHash: unknown) => {
    if (authorized(event) && typeof infoHash === "string") await remove(infoHash);
  });
  ipcMain.handle("torrents:show", (event, infoHash: unknown) => {
    const path = authorized(event) && typeof infoHash === "string" ? saved(infoHash)?.path : null;
    if (!path || !existsSync(path)) return false;
    shell.showItemInFolder(path);
    return true;
  });
  ipcMain.handle("torrents:folder", async (event) => {
    const win = window();
    if (!authorized(event) || !win) return null;
    const choice = await dialog.showOpenDialog(win, { title: translate("torrents.folder"), defaultPath: folder(), properties: ["openDirectory", "createDirectory"] });
    if (choice.filePaths[0]) { values.folder = resolve(choice.filePaths[0]); save(); emit(); }
    return snapshot();
  });

  /** Ends the engine; unfinished downloads continue after the next sign-in. */
  function stop(): void {
    const last = engine;
    engine = null;
    for (const infoHash of running) set(infoHash, { state: "starting", speed: 0, peers: 0 });
    running.clear();
    resumed = false;
    last?.kill();
  }
  return {
    stop,
    /** "Sair": the list and the unfinished files of this install. */
    async wipe(): Promise<void> {
      stop();
      const unfinished = values.downloads.filter((d) => !d.done);
      values.downloads = [];
      live.clear();
      save();
      for (const item of unfinished) await rm(workOf(item), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
      await rm(sources, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}
