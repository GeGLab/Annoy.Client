import { COVER_MIN_WIDTH, type LinkPreview } from "@annoy/protocol";
import { localizationPreferences } from "../../../../shared/localization/index.ts";

/** A link this computer read itself (DMs), with its pictures ready to show or send. */
export interface LocalLink {
  preview: LinkPreview;
  picture: Blob | null;
  /** Small data URL. */
  icon: string | null;
}

const KEEP_MS = 30 * 60_000;
const KEEP_MAX = 200;
const links = new Map<string, { at: number; value: Promise<LocalLink | null> }>();

/** "BR" from the region chosen in the app: whose prices a shop's card shows. */
export const previewCountry = (): string | null => /-([A-Z]{2})$/.exec(localizationPreferences().region)?.[1] ?? null;
/** Only the desktop app can read other sites; a browser (the PWA) can't. */
export const canReadLinks = () => !!window.annoy?.linkPreview;

export function bytesToDataUrl(bytes: Uint8Array, type: string): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return `data:${type};base64,${btoa(text)}`;
}

/** The picture fitted into `size` px as WebP, under `maxBytes` when given; null when it can't be. */
export async function shrinkPicture(source: Blob, size: number, maxBytes = Infinity): Promise<Blob | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(source);
  } catch {
    return null;
  }
  try {
    for (const [scale, quality] of [[1, 0.82], [0.75, 0.7], [0.5, 0.6], [0.35, 0.5]] as const) {
      const ratio = Math.min(1, (size * scale) / Math.max(bitmap.width, bitmap.height));
      const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * ratio)), Math.max(1, Math.round(bitmap.height * ratio)));
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await canvas.convertToBlob({ type: "image/webp", quality });
      if (blob.size <= maxBytes) return blob;
    }
    return null;
  } finally {
    bitmap.close();
  }
}

async function widthOf(source: Blob): Promise<number> {
  const bitmap = await createImageBitmap(source);
  const { width } = bitmap;
  bitmap.close();
  return width;
}

async function read(url: string): Promise<LocalLink | null> {
  const found = await window.annoy!.linkPreview.fetch(url, previewCountry());
  if (!found) return null;
  const raw = found.picture && new Blob([found.picture.bytes as BlobPart], { type: found.picture.type });
  // A direct image stays as it is (a GIF keeps moving); a page's cover is only a cover.
  const picture = raw && (found.preview.kind === "image" ? raw : await shrinkPicture(raw, 960));
  if (found.preview.kind === "image" && !picture) return null;
  const icon = found.icon && (await shrinkPicture(new Blob([found.icon.bytes as BlobPart], { type: found.icon.type }), 96, 3000));
  const small = found.preview.kind === "page" && raw && picture && (await widthOf(raw)) < COVER_MIN_WIDTH;
  return { preview: { ...found.preview, ...(small && { small: true as const }) }, picture, icon: icon && bytesToDataUrl(new Uint8Array(await icon.arrayBuffer()), "image/webp") };
}

export function readLink(url: string): Promise<LocalLink | null> {
  const known = links.get(url);
  if (known && Date.now() - known.at < KEEP_MS) return known.value;
  links.delete(url);
  while (links.size >= KEEP_MAX) links.delete(links.keys().next().value!);
  const value = read(url).catch(() => null);
  links.set(url, { at: Date.now(), value });
  return value;
}
/** Signed out: nothing read for that account stays in memory. */
export const forgetLinks = () => links.clear();
