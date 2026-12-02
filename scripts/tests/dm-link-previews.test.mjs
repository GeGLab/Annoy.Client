import { after, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// The cards inside a DM: what another person's app sent is checked, and what this app sends fits the message.
const h = { can: true, reads: [], links: {} };
globalThis.__annoyLinkTests = h;
const local = new URL("../../src/renderer/src/features/link-previews/local.ts", import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@annoy/protocol") return { url: new URL("../../packages/protocol/src/index.ts", import.meta.url).href, shortCircuit: true };
    const url = context.parentURL && specifier.startsWith(".") ? new URL(specifier, context.parentURL).href : null;
    return url === local ? { url, shortCircuit: true } : next(specifier, context);
  },
  load(url, context, next) {
    if (url !== local) return next(url, context);
    return { format: "module", shortCircuit: true, source: `const h = globalThis.__annoyLinkTests;
      export const canReadLinks = () => h.can;
      export const readLink = async (url) => { h.reads.push(url); return h.links[url] ?? null; };
      export const shrinkPicture = async (blob, size, max) => new Blob([new Uint8Array(Math.min(blob.size, max ?? blob.size))]);
      export const bytesToDataUrl = (bytes, type) => "data:" + type + ";base64," + Buffer.from(bytes).toString("base64");` };
  },
});
const { makeDmPreviews, previewFiles, readDmPreviews } = await import("../../src/renderer/src/social/link-previews.ts");
after(() => { hooks.deregister(); delete globalThis.__annoyLinkTests; });

const card = (url, extra = {}) => ({ url, kind: "page", site: "Site", title: "Title", description: "", author: "", color: null, facts: [], image: null, icon: null, ...extra });
const file = (n = 1) => ({ blobId: String(n).padEnd(32, "a"), key: "k", nonce: "n", name: "preview", type: "image/webp", size: 10 });
const A = "https://a.example/x", B = "https://b.example/y", C = "https://c.example/z";

test("a received card must belong to a link of the message, with pictures that came in the message", () => {
  assert.equal(readDmPreviews(undefined, A), undefined);
  assert.deepEqual(readDmPreviews([], A), []);
  assert.deepEqual(readDmPreviews([card(B)], A), []);
  assert.deepEqual(readDmPreviews([null, 3, "x"], A), []);
  // A remote picture would tell its owner who reads the message.
  const [remote] = readDmPreviews([card(A, { image: "https://track.example/p.png", icon: "https://track.example/i.png", picture: "https://track.example/p.png" })], A);
  assert.equal(remote.image, null);
  assert.equal(remote.icon, null);
  assert.equal(remote.picture, undefined);
  assert.equal(readDmPreviews([card(A, { picture: "data:image/svg+xml;base64,AAAA" })], A)[0].picture, undefined);
  assert.equal(readDmPreviews([card(A, { picture: { ...file(), type: "text/html" } })], A)[0].picture, undefined);
  assert.equal(readDmPreviews([card(A, { picture: { ...file(), blobId: "../x" } })], A)[0].picture, undefined);
  assert.deepEqual(readDmPreviews([card(A, { picture: file() })], A)[0].picture, file());
  // The same link twice is one card.
  assert.equal(readDmPreviews([card(A), card(A)], A).length, 1);
});

test("covers go as encrypted files while the message has room, then inside it, and the message stays under its limit", async () => {
  h.can = true;
  for (const url of [A, B, C]) h.links[url] = { preview: card(url, { title: "t".repeat(200), description: "d".repeat(400) }), picture: new Blob([new Uint8Array(300_000)], { type: "image/webp" }), icon: "data:image/webp;base64," + "A".repeat(4000) };
  let stored = 0;
  const content = `${A} ${B} ${C}`;
  const mixed = await makeDmPreviews(content, { files: 9, upload: async () => file(++stored) });
  assert.equal(stored, 1);
  assert.deepEqual(mixed.map((c) => typeof c.picture), ["object", "string", "string"]);
  assert.equal(previewFiles(mixed).length, 1);
  const inline = await makeDmPreviews(content, { files: 0, upload: null });
  assert.deepEqual(inline.map((c) => typeof c.picture), ["string", "string", "string"]);
  // 4000 characters of up to 3 bytes plus the cards, as base64url, under the cloud's 96 KiB.
  const bytes = Buffer.byteLength(JSON.stringify({ v: 1, content: "あ".repeat(4000), previews: inline }));
  assert.ok((bytes * 4) / 3 < 96 * 1024, `${bytes} bytes`);
  // What this app sends is what the other one accepts.
  assert.deepEqual(readDmPreviews(JSON.parse(JSON.stringify(inline)), content), inline);
  // A failed upload never holds the message back.
  assert.equal(typeof (await makeDmPreviews(A, { files: 0, upload: async () => { throw Error("offline"); } }))[0].picture, "string");
});

test("an edit keeps the cards it can, and an app that can't read sites leaves the links to the reader", async () => {
  h.can = true; h.reads = [];
  const kept = [card(A, { picture: file() })];
  const edited = await makeDmPreviews(`${A} ${B}`, { kept, files: 0, upload: null });
  assert.deepEqual(h.reads, [B]);
  assert.deepEqual(edited[0], kept[0]);
  h.can = false;
  assert.equal(await makeDmPreviews(A, { files: 0, upload: null }), undefined);
  assert.deepEqual(await makeDmPreviews("no links", { files: 0, upload: null }), []);
  assert.deepEqual(await makeDmPreviews(`${A} ${B}`, { kept, files: 0, upload: null }), kept);
});

test("a profile's frame and background go as files after every cover, and are dropped when there is no room", async () => {
  h.can = true;
  const picture = new Blob([new Uint8Array(1000)], { type: "image/gif" });
  for (const url of [A, B]) h.links[url] = { preview: card(url, { profile: true, small: true }), picture, icon: null, frame: new Blob(["f"], { type: "image/webp" }), background: new Blob(["b"], { type: "image/webp" }) };
  let n = 0;
  const all = await makeDmPreviews(`${A} ${B}`, { files: 0, upload: async () => file(++n) });
  assert.equal(previewFiles(all).length, 6);
  assert.deepEqual(readDmPreviews(JSON.parse(JSON.stringify(all)), `${A} ${B}`), all);
  // Three places left: both covers first, then one frame.
  n = 0;
  const tight = await makeDmPreviews(`${A} ${B}`, { files: 7, upload: async () => file(++n) });
  assert.deepEqual(tight.map((c) => [typeof c.picture, !!c.framePicture, !!c.backgroundPicture]), [["object", true, false], ["object", false, false]]);
  // Only a profile card may carry them.
  assert.equal(readDmPreviews([card(A, { framePicture: file() })], A)[0].framePicture, undefined);
});
