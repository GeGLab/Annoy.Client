import type { IpcMain, Session } from "electron";
import { lookup } from "node:dns/promises";
import { request as http } from "node:http";
import { request as https } from "node:https";
import { countryOf, linkUrl, resolveLink, type LinkFetch, type LinkPreview, type LinkResponse } from "@annoy/protocol";
import { isPublicAddress } from "./integrations/http.ts";

/**
 * Link cards of DMs: this computer reads the linked site, so the Annoy cloud never sees the link.
 * Links come from other people, so each name is resolved once, every answer must be public and the
 * connection goes to that very address; redirects are checked the same way. No cookies, no cache,
 * none of the app's sessions. (annoy-server does the same for channels, src/link-fetch.ts.)
 */
const USER_AGENT = "Mozilla/5.0 (compatible; LinkPreview/1.0)";
const REDIRECTS = 4;
const TIMEOUT_MS = 8000;
const IMAGE_MAX = 8 * 1024 * 1024;
const PARALLEL = 4;

export interface LinkPicture { type: string; bytes: Uint8Array }
export interface FetchedLink { preview: LinkPreview; picture: LinkPicture | null; icon: LinkPicture | null; frame: LinkPicture | null; background: LinkPicture | null }

function once(url: URL, address: { address: string; family: number }, options: Parameters<LinkFetch>[1], signal: AbortSignal): Promise<LinkResponse & { location?: string }> {
  return new Promise((resolve, reject) => {
    const req = (url.protocol === "https:" ? https : http)(url, {
      signal,
      agent: false,
      headers: { "user-agent": USER_AGENT, accept: options.accept, "accept-encoding": "identity" },
      lookup: (_host, o, done) => (o.all ? (done as unknown as (e: null, a: unknown[]) => void)(null, [address]) : done(null, address.address, address.family)),
    }, (res) => {
      const status = res.statusCode ?? 0;
      const type = res.headers["content-type"] ?? "";
      const answer = (body: Uint8Array) => resolve({ url: url.href, status, type, body, ...(status >= 300 && status < 400 && res.headers.location && { location: res.headers.location }) });
      const max = status >= 200 && status < 300 ? options.body(type) : 0;
      if (max <= 0) {
        answer(new Uint8Array());
        res.destroy();
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        answer(Buffer.concat(chunks).subarray(0, max));
        res.destroy();
      };
      res.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
        size += chunk.length;
        if (size >= max) finish();
      });
      res.on("end", finish);
      res.on("error", (error) => { if (!settled) reject(error); });
    });
    req.on("error", reject);
    req.end();
  });
}

const get: LinkFetch = async (raw, options) => {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let target = raw;
  try {
    for (let hop = 0; hop <= REDIRECTS; hop++) {
      const url = linkUrl(target);
      if (!url) return null;
      const addresses = await lookup(url.hostname, { all: true });
      if (signal.aborted || !addresses.length || addresses.some((a) => !isPublicAddress(a))) return null;
      const res = await once(url, addresses.find((a) => a.family === 4) ?? addresses[0]!, options, signal);
      if (!res.location) return { url: res.url, status: res.status, type: res.type, body: res.body };
      target = new URL(res.location, url).href;
    }
  } catch {
    // Unreachable, refused or too slow: no preview.
  }
  return null;
};

async function picture(url: string | null): Promise<LinkPicture | null> {
  if (!url) return null;
  const res = await get(url, { accept: "image/webp,image/png,image/jpeg,image/gif", body: (type) => (/^image\/(png|jpe?g|gif|webp|avif|x-icon|vnd\.microsoft\.icon)\b/i.test(type) ? IMAGE_MAX : 0) });
  return res && res.status === 200 && res.body.length && res.body.length < IMAGE_MAX ? { type: res.type.split(";")[0]!.trim().toLowerCase(), bytes: res.body } : null;
}

let active = 0;
const waiting: (() => void)[] = [];

async function fetchLink(url: string, country: string | null): Promise<FetchedLink | null> {
  if (active >= PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  else active++;
  try {
    const found = await resolveLink(url, get, country);
    if (!found) return null;
    const [image, icon, frame, background] = await Promise.all([found.imageUrl, found.iconUrl, found.frameUrl ?? null, found.backgroundUrl ?? null].map(picture)) as [LinkPicture | null, LinkPicture | null, LinkPicture | null, LinkPicture | null];
    return { preview: found.preview, picture: image, icon, frame, background };
  } catch {
    return null;
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

export function registerLinkPreview(ipcMain: IpcMain, authorized: (event: Electron.IpcMainInvokeEvent) => boolean): void {
  ipcMain.handle("link-preview:fetch", (event, url: unknown, country: unknown) => (authorized(event) && typeof url === "string" && url.length <= 2048 ? fetchLink(url, countryOf(country)) : null));
}

/**
 * YouTube's player refuses pages without a referrer, and the installed app is a file:// page.
 * (`npm run dev` has Vite's address, and dev-cors.ts owns these listeners there.)
 */
export function allowYoutubeEmbeds(session: Session, referrer: string): void {
  session.webRequest.onBeforeSendHeaders({ urls: ["https://www.youtube-nocookie.com/embed/*"] }, (details, callback) => callback({ requestHeaders: { ...details.requestHeaders, Referer: referrer } }));
}
