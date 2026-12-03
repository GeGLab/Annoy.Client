import { LINK_PREVIEW_MAX, previewableLinks, readLinkPreview, type LinkPreview } from "@annoy/protocol";
import { bytesToDataUrl, canReadLinks, readLink, shrinkPicture, type LocalLink } from "../features/link-previews/local.ts";
import type { DmAttachment } from "./types.ts";

/**
 * A link card inside an encrypted DM: the sender's app reads the site, so neither the cloud nor the
 * reader does. The picture is an encrypted file like any attachment, or a small data URL when the
 * message has no file to spare (edits can't add files).
 */
export interface DmLinkPreview extends LinkPreview {
  picture?: DmAttachment | string;
  /** A profile's frame and background: only as files, so a message without room for them goes without. */
  framePicture?: DmAttachment;
  backgroundPicture?: DmAttachment;
}

/** The whole sealed message is limited to 96 KB: three of each fit with the longest text. */
const INLINE_BYTES = 9000;
const INLINE_CHARS = 12_100;
const ICON_CHARS = 4100;
const FILES_MAX = 10;

const dataUrl = (value: unknown, max: number): string | null => (typeof value === "string" && value.length <= max && /^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/.test(value) ? value : null);

function file(value: unknown): DmAttachment | null {
  const r = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!r || typeof r.blobId !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(r.blobId) || typeof r.key !== "string" || r.key.length > 100 || typeof r.nonce !== "string" || r.nonce.length > 100) return null;
  if (typeof r.type !== "string" || !/^image\/(png|jpe?g|gif|webp|avif)$/.test(r.type) || typeof r.size !== "number") return null;
  return { blobId: r.blobId, key: r.key, nonce: r.nonce, name: typeof r.name === "string" ? r.name.slice(0, 200) : "", type: r.type, size: r.size };
}

/** Undefined: the message brought none (an older app or the PWA), so this device may read the links itself. */
export function readDmPreviews(raw: unknown, content: string): DmLinkPreview[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const links = previewableLinks(content);
  const out: DmLinkPreview[] = [];
  for (const value of raw.slice(0, LINK_PREVIEW_MAX)) {
    const card = readLinkPreview(value, links);
    if (!card || out.some((other) => other.url === card.url)) continue;
    const r = value as { picture?: unknown; icon?: unknown; framePicture?: unknown; backgroundPicture?: unknown };
    const framePicture = card.profile ? file(r.framePicture) : null, backgroundPicture = card.profile ? file(r.backgroundPicture) : null;
    const picture = dataUrl(r.picture, INLINE_CHARS) ?? file(r.picture);
    out.push({ ...card, icon: dataUrl(r.icon, ICON_CHARS), ...(picture && { picture }), ...(framePicture && { framePicture }), ...(backgroundPicture && { backgroundPicture }) });
  }
  return out;
}

/**
 * The cards to send with `content`; undefined when this app can't read sites. `kept` are the cards the
 * message already had; `upload` stores an encrypted file, null when the message can take none.
 */
export async function makeDmPreviews(content: string, options: { kept?: readonly DmLinkPreview[]; files: number; upload: ((picture: File) => Promise<DmAttachment>) | null }): Promise<DmLinkPreview[] | undefined> {
  const links = previewableLinks(content);
  if (!links.length) return [];
  if (!canReadLinks()) return options.kept?.filter((card) => links.includes(card.url));
  let free = options.upload ? FILES_MAX - options.files : 0;
  const found = await Promise.all(links.map((url) => options.kept?.find((card) => card.url === url) ?? readLink(url)));
  const cards: DmLinkPreview[] = [];
  for (const link of found) {
    if (!link) continue;
    if (!("preview" in link)) { cards.push(link); continue; }
    const card: DmLinkPreview = { ...link.preview, image: null, icon: link.icon };
    if (link.picture) {
      if (free > 0 && options.upload) {
        free--;
        // A cover that could not be stored never holds the message back.
        card.picture = await options.upload(new File([link.picture], "preview", { type: link.picture.type })).catch(() => undefined);
      }
      if (!card.picture) {
        const small = await shrinkPicture(link.picture, 400, INLINE_BYTES);
        if (small) card.picture = bytesToDataUrl(new Uint8Array(await small.arrayBuffer()), "image/webp");
      }
    }
    cards.push(card);
  }
  // After every cover has its place: what is left of the message's ten files.
  for (const card of cards) {
    const link = found.find((value): value is LocalLink => !!value && "preview" in value && value.preview.url === card.url);
    if (!link || !options.upload) continue;
    for (const [key, source] of [["framePicture", link.frame], ["backgroundPicture", link.background]] as const) {
      if (!source || free <= 0) continue;
      free--;
      const stored = await options.upload(new File([source], "preview", { type: source.type })).catch(() => undefined);
      if (stored) card[key] = stored;
    }
  }
  return cards;
}

export const previewFiles = (previews: readonly DmLinkPreview[] | undefined): DmAttachment[] =>
  (previews ?? []).flatMap((card) => [card.picture, card.framePicture, card.backgroundPicture].filter((picture): picture is DmAttachment => !!picture && typeof picture !== "string"));
