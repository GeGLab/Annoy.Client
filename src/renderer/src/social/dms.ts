import { plainText } from "../features/messages/markdown.ts";
import { t as translate } from "../../../shared/localization/index.ts";
import { accountIdentityKey } from "../auth/session.ts";
import { getState, toast } from "../store.ts";
import { forgetLinks } from "../features/link-previews/local.ts";
import { playMessageFeedback } from "../lib/voice-feedback.ts";
import { cloud, cloudFetch } from "./cloud.ts";
import * as dm from "./dm-crypto.ts";
import { makeDmPreviews, previewFiles, readDmPreviews, type DmLinkPreview } from "./link-previews.ts";
import * as local from "./local-db.ts";
import { cloudDevice, displayName, runtime, setSocial, social } from "./runtime.ts";
import { readDmIntegrationMeta, readDmReaction, readGameInvite, type DmReaction, type GameInvite, type CloudDm, type CloudProfile, type DmAttachment, type DmIntegrationMeta, type DmMessage, type DmPayload, type DmPin } from "./types.ts";

/**
 * DMs (TODO item 1.2 and 3.4): encrypted here, delivered by chatannoy, kept on
 * this device. chatannoy sees who wrote to whom and when, never the content.
 */

interface Envelope {
  id: string;
  conversationId: string;
  kind: "message" | "edit" | "delete";
  messageId: string;
  senderId: string;
  senderDevice: string;
  clientId: string;
  nonce: string | null;
  ciphertext: string | null;
  blobs: string[];
  createdAt: string;
}

const MAX_FILE = 25 * 1024 * 1024;
let myKeys: Promise<dm.DmKeyPair> | null = null;
const keys = new Map<string, Promise<CryptoKey>>();
const pinLoads=new Map<string,symbol>();

export function resetDms(): void {
  forgetLinks();
  pinLoads.clear();
  myKeys = null;
  keys.clear();
  pendingAcks.clear();
  if (ackTimer) clearTimeout(ackTimer);
  ackTimer = null;
}

export function myDmKeys(): Promise<dm.DmKeyPair> {
  const identity = accountIdentityKey();
  if (!identity) return Promise.reject(new Error(translate("auth.signInFirst")));
  return (myKeys ??= dm.dmKeyPair(identity));
}

/** Registers this account's DM public key (derived, the same on every device). */
export async function publishDmKey(): Promise<void> {
  const mine = await myDmKeys();
  if (social().me?.dmKey === mine.publicKey) return;
  await cloud("users", "/v1/users/@me/dm-key", { method: "PUT", body: { publicKey: mine.publicKey, version: dm.DM_KEY_VERSION } });
  setSocial((s) => {
    if (s.me) s.me.dmKey = mine.publicKey;
  });
}

async function profileOf(id: string, fresh = false): Promise<CloudProfile> {
  const known = social().profiles[id];
  if (known && !fresh) return known;
  const p = await cloud<CloudProfile>("users", `/v1/users/${id}`);
  setSocial((s) => {
    s.profiles[id] = p;
  });
  return p;
}

async function keyFor(otherId: string): Promise<CryptoKey> {
  let other = await profileOf(otherId);
  if (!other.dmKey) other = await profileOf(otherId, true);
  if (!other.dmKey) throw new Error(translate("social.needsUpdate", { p0: displayName(other) }));
  const cacheKey = `${otherId}:${other.dmKey}`;
  let key = keys.get(cacheKey);
  if (!key) {
    key = myDmKeys().then((mine) => dm.conversationKey(mine, runtime.me!, other.dmKey!, otherId));
    keys.set(cacheKey, key);
  }
  return key;
}

const recipientOf = (conversationId: string) => social().dms.find((d) => d.id === conversationId)?.recipientId;

async function decrypt(stored: local.StoredMessage): Promise<DmMessage> {
  const base = { id: stored.id, clientId: stored.clientId, conversationId: stored.conversationId, senderId: stored.senderId, createdAt: stored.createdAt, editedAt: stored.editedAt };
  try {
    const other = recipientOf(stored.conversationId);
    if (!other) throw new Error("unknown conversation");
    const payload = await dm.openMessage<DmPayload>(await keyFor(other), { conversationId: stored.conversationId, senderId: stored.senderId, clientId: stored.clientId }, stored);
    const integration = readDmIntegrationMeta(payload.integration);
    const invite = readGameInvite(payload.invite);
    const reaction = readDmReaction(payload.reaction);
    const content = String(payload.content ?? "").slice(0, 4000);
    const previews = readDmPreviews(payload.previews, content);
    return { ...base, ...(payload.textEdited === false && { editedAt: null }), ...(payload.previewsOff === true ? { previewsOff: true as const } : previews && { previews }), content, attachments: Array.isArray(payload.attachments) ? payload.attachments.slice(0, 10) : [], replyTo: payload.replyTo ?? null, ...(integration && { integration }), ...(invite && { invite }), ...(reaction && { reaction }) };
  } catch {
    return { ...base, content: "", attachments: [], replyTo: null, state: "undecryptable" };
  }
}

function upsertMessage(message: DmMessage, replaceId?: string): void {
  setSocial((s) => {
    const thread = s.threads[message.conversationId];
    if (!thread) return;
    const pin=thread.pins?.find(p=>p.message.id===message.id);
    if(pin)pin.message=message;
    const i = thread.items.findIndex((m) => m.id === (replaceId ?? message.id) || m.id === message.id);
    if (i >= 0) thread.items[i] = message;
    else {
      thread.items.push(message);
      thread.items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    }
  });
}

// --- Conversations ------------------------------------------------------------------

export async function loadDms(): Promise<void> {
  const dms = await cloud<CloudDm[]>("chat", "/v1/dms");
  setSocial((s) => {
    s.dms = dms;
  });
}

export async function openDmWith(userId: string): Promise<CloudDm> {
  const existing = social().dms.find((d) => d.recipientId === userId);
  if (existing) return existing;
  const conversation = await cloud<CloudDm>("chat", "/v1/dms", { body: { userId } });
  setSocial((s) => {
    if (!s.dms.some((d) => d.id === conversation.id)) s.dms.unshift(conversation);
  });
  return conversation;
}

export async function setStore(conversationId: string, store: boolean): Promise<void> {
  const updated = await cloud<CloudDm>("chat", `/v1/dms/${conversationId}`, { method: "PATCH", body: { store } });
  setSocial((s) => {
    const i = s.dms.findIndex((d) => d.id === updated.id);
    if (i >= 0) s.dms[i] = updated;
  });
}

const PAGE = 50;
const olderLoads = new Set<string>();

/** The local history; with "store" on, older messages come from chatannoy as well. */
export async function loadThread(conversationId: string, older = false): Promise<void> {
  const me = runtime.me;
  if (!me) return;
  const thread = social().threads[conversationId];
  if (thread?.loaded && !older) return;
  if (older && (olderLoads.has(conversationId) || !thread?.loaded || !(thread.hasMoreLocal || thread.hasMoreRemote))) return;
  const before = older ? thread?.items.find((m) => !m.state)?.id : undefined;
  if (older && !before) return;
  if (!thread) setSocial((s) => void (s.threads[conversationId] = { items: [], loaded: false, hasMoreRemote: false }));
  if (older) {
    olderLoads.add(conversationId);
    setSocial((s) => { const t = s.threads[conversationId]; if (t) t.loadingOlder = true; });
  } else void loadDmPins(conversationId);
  try {
    const conversation = social().dms.find((d) => d.id === conversationId);
    let remoteMore: boolean | null = null;
    if (conversation && (conversation.store.mine || conversation.store.theirs)) {
      try {
        const remote = await cloud<{ id: string; senderId: string; clientId: string; nonce: string; ciphertext: string; createdAt: string; editedAt: string | null }[]>(
          "chat",
          `/v1/dms/${conversationId}/messages?limit=${PAGE}${before ? `&before=${before}` : ""}`,
        );
        await local.putMessages(me, remote.map((r) => ({ id: r.id, conversationId, senderId: r.senderId, clientId: r.clientId, nonce: r.nonce, ciphertext: r.ciphertext, createdAt: r.createdAt, editedAt: r.editedAt })));
        remoteMore = remote.length === PAGE;
      } catch {
        /* the local copy still shows */
      }
    }
    const stored = await local.recentMessages(me, conversationId, PAGE, before);
    const messages = await Promise.all(stored.map(decrypt));
    if (runtime.me !== me) return;
    setSocial((s) => {
      const t = (s.threads[conversationId] ??= { items: [], loaded: false, hasMoreRemote: false });
      const known = new Set(t.items.map((m) => m.id));
      for (const m of messages) if (!known.has(m.id)) t.items.push(m);
      t.items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      if (remoteMore !== null) t.hasMoreRemote = remoteMore;
      // A full local page may have more behind it; a short one is the start of this device's copy.
      t.hasMoreLocal = stored.length === PAGE;
      t.loaded = true;
    });
  } finally {
    if (older) {
      olderLoads.delete(conversationId);
      setSocial((s) => { const t = s.threads[conversationId]; if (t) t.loadingOlder = false; });
    }
  }
}

/** Pin snapshots stay sealed in IndexedDB and on chatannoy, including with history off. */
export async function loadDmPins(conversationId:string):Promise<void> {
  const me=runtime.me,generation=runtime.generation,request=Symbol();
  if(!me||!social().threads[conversationId])return;
  pinLoads.set(conversationId,request);
  const active=()=>runtime.me===me&&runtime.generation===generation&&pinLoads.get(conversationId)===request;
  const show=async(pins:local.StoredPin[])=>{
    const decoded:DmPin[]=await Promise.all(pins.map(async pin=>({...pin,message:await decrypt(pin.message)})));
    if(active())setSocial(s=>{const thread=s.threads[conversationId];if(thread)thread.pins=decoded;});
  };
  setSocial(s=>{const thread=s.threads[conversationId];if(thread){thread.pinsLoading=true;thread.pinsError=null;}});
  try {
    if(!social().threads[conversationId]?.pins)await show(await local.getPins(me,conversationId));
    const pins=await cloud<local.StoredPin[]>("chat",`/v1/dms/${encodeURIComponent(conversationId)}/pins`);
    if(!active())return;
    await local.putPins(me,conversationId,pins);
    if(active())await show(pins);
  }catch(error){if(active())setSocial(s=>{const thread=s.threads[conversationId];if(thread)thread.pinsError=(error as Error).message;});}
  finally{if(active()){pinLoads.delete(conversationId);setSocial(s=>{const thread=s.threads[conversationId];if(thread)thread.pinsLoading=false;});}}
}

export async function setDmPinned(message:DmMessage,pinned:boolean):Promise<void> {
  const me=runtime.me,generation=runtime.generation;
  if(!me||message.state)return;
  const path=`/v1/dms/${encodeURIComponent(message.conversationId)}/pins/${encodeURIComponent(message.id)}`;
  if(pinned){
    const original=await local.getMessage(me,message.id);
    // Reuse the original ciphertext: the other person verifies the same message AAD.
    if(!original)throw new Error(translate("common.5121cfab4e9c"));
    if(runtime.me!==me||runtime.generation!==generation)return;
    await cloud("chat",path,{method:"PUT",body:{...original,blobs:[...message.attachments,...previewFiles(message.previews)].map(a=>a.blobId)}});
  }else await cloud("chat",path,{method:"DELETE"});
  if(runtime.me===me&&runtime.generation===generation)await loadDmPins(message.conversationId);
}

// --- Sending ------------------------------------------------------------------------

const newClientId = () => crypto.randomUUID().replace(/-/g, "");

async function uploadFile(file: File): Promise<DmAttachment> {
  if (file.size > MAX_FILE) throw new Error(translate("social.fileTooLarge", { p0: file.name }));
  const sealed = await dm.sealFile(new Uint8Array(await file.arrayBuffer()));
  const { id } = await cloud<{ id: string }>("cdn", "/v1/blobs", { raw: sealed.data, contentType: "application/octet-stream" });
  // The sender keeps its own copy too: the server one goes once delivered (without "store").
  if (runtime.me) await local.putFile(runtime.me, id, sealed.data);
  return { blobId: id, key: sealed.key, nonce: sealed.nonce, name: file.name.slice(0, 200), type: file.type.slice(0, 100) || "application/octet-stream", size: file.size };
}

/** Store integrations (features/integrations/dm.ts) follow every new message: `local` is one this device just sent. */
let messageHook: ((message: DmMessage, live: boolean, local: boolean) => void) | null = null;
export function setDmMessageHook(hook: typeof messageHook): void {
  messageHook = hook;
}

export async function sendDm(conversationId: string, content: string, files: File[] = [], replyTo: string | null = null, options: { clientId?: string; integration?: DmIntegrationMeta; invite?: GameInvite; reaction?: DmReaction; previewsOff?: boolean } = {}): Promise<void> {
  const me = runtime.me;
  const other = recipientOf(conversationId);
  if (!me || !other) return;
  const clientId = options.clientId ?? newClientId();
  const integration = options.integration;
  const invite = options.invite;
  const reaction = options.reaction;
  const previewsOff = options.previewsOff || !getState().settings.linkPreviewsSend;
  const temp = `~${Date.now().toString(36)}${clientId.slice(0, 6)}`;
  const optimistic: DmMessage = { id: temp, clientId, conversationId, senderId: me, content, attachments: [], replyTo, createdAt: new Date().toISOString(), editedAt: null, state: "sending", ...(integration && { integration }), ...(invite && { invite }), ...(reaction && { reaction }), ...(previewsOff && { previewsOff: true as const }) };
  upsertMessage(optimistic);
  try {
    const key = await keyFor(other);
    const attachments = await Promise.all(files.map(uploadFile));
    const previews = reaction || invite || previewsOff || (integration && integration.op !== "reply") ? undefined : await makeDmPreviews(content, { files: attachments.length, upload: uploadFile });
    const payload: DmPayload = { v: 1, content, ...(attachments.length && { attachments }), ...(replyTo && { replyTo }), ...(integration && { integration }), ...(invite && { invite }), ...(reaction && { reaction }), ...(previews && { previews }), ...(previewsOff && { previewsOff: true as const }) };
    const sealed = await dm.sealMessage(key, { conversationId, senderId: me, clientId }, payload);
    const envelope = await cloud<Envelope>("chat", `/v1/dms/${conversationId}/messages`, { body: { device: cloudDevice(), clientId, ...sealed, blobs: [...attachments, ...previewFiles(previews)].map((a) => a.blobId) } });
    const stored: local.StoredMessage = { id: envelope.messageId, conversationId, senderId: me, clientId, nonce: sealed.nonce, ciphertext: sealed.ciphertext, createdAt: envelope.createdAt, editedAt: null };
    await local.putMessages(me, [stored]);
    const sent: DmMessage = { ...optimistic, id: envelope.messageId, attachments, createdAt: envelope.createdAt, state: undefined, ...(previews && { previews }) };
    upsertMessage(sent, temp);
    if (reaction) return;
    setSocial((s) => {
      const d = s.dms.find((x) => x.id === conversationId);
      if (d) d.lastMessageId = envelope.messageId;
      s.dms.sort((a, b) => (b.lastMessageId ?? "").localeCompare(a.lastMessageId ?? ""));
    });
    messageHook?.(sent, true, true);
  } catch (error) {
    // A reaction that did not go out is simply undone; a message stays with "retry".
    if (reaction) setSocial((s) => {
      const t = s.threads[conversationId];
      if (t) t.items = t.items.filter((m) => m.id !== temp);
    });
    else upsertMessage({ ...optimistic, state: "failed" }, temp);
    toast((error as Error).message);
  }
}

/** Adds or takes back the own reaction `emoji` on a delivered message. */
export async function reactDm(message: DmMessage, emoji: string, reacted: boolean): Promise<void> {
  if (message.state || message.reaction || message.id.startsWith("~")) return;
  // Older apps show the content: the emoji itself reads well there; a removal stays blank.
  await sendDm(message.conversationId, reacted ? "" : emoji, [], null, { reaction: { to: message.id, emoji, add: !reacted } });
}

/** Every message's reactions, folded in order from the reaction messages of the thread. */
export function foldDmReactions(items: readonly DmMessage[]): Map<string, { emoji: string; userIds: string[] }[]> {
  const byTarget = new Map<string, Map<string, Set<string>>>();
  for (const m of items) {
    const r = m.reaction;
    if (!r || m.state === "failed" || m.state === "undecryptable") continue;
    let emojis = byTarget.get(r.to);
    if (!emojis) byTarget.set(r.to, (emojis = new Map()));
    let users = emojis.get(r.emoji);
    if (!users) emojis.set(r.emoji, (users = new Set()));
    if (r.add) users.add(m.senderId);
    else users.delete(m.senderId);
    if (!users.size) emojis.delete(r.emoji);
  }
  const folded = new Map<string, { emoji: string; userIds: string[] }[]>();
  for (const [target, emojis] of byTarget) if (emojis.size) folded.set(target, [...emojis].map(([emoji, users]) => ({ emoji, userIds: [...users] })));
  return folded;
}

export async function editDm(message: DmMessage, content: string): Promise<void> {
  // An edit can't add files to the message: new links get a small picture inside it.
  const previews = message.previewsOff || message.invite ? undefined : await makeDmPreviews(content, { kept: message.previews, files: 0, upload: null });
  await rewriteDm(message, content, previews, true);
}

/** Takes the link cards off an own message, for both people. */
export async function removeDmPreviews(message: DmMessage): Promise<void> {
  await rewriteDm({ ...message, previewsOff: true }, message.content, undefined, !!message.editedAt);
}

async function rewriteDm(message: DmMessage, content: string, previews: DmLinkPreview[] | undefined, textEdited: boolean): Promise<void> {
  const me = runtime.me;
  const other = recipientOf(message.conversationId);
  if (!me || !other || message.senderId !== me) return;
  const payload: DmPayload = { v: 1, content, ...(message.attachments.length && { attachments: message.attachments }), ...(message.replyTo && { replyTo: message.replyTo }), ...(message.integration && { integration: message.integration }), ...(message.invite && { invite: message.invite }), ...(message.previewsOff ? { previewsOff: true as const } : previews && { previews }), ...(!textEdited && { textEdited: false as const }) };
  const sealed = await dm.sealMessage(await keyFor(other), { conversationId: message.conversationId, senderId: me, clientId: message.clientId }, payload);
  const envelope = await cloud<Envelope>("chat", `/v1/dms/${message.conversationId}/messages/${message.id}`, { method: "PATCH", body: { device: cloudDevice(), clientId: message.clientId, ...sealed } });
  const stored = await local.getMessage(me, message.id);
  if (stored) await local.putMessages(me, [{ ...stored, nonce: sealed.nonce, ciphertext: sealed.ciphertext, editedAt: envelope.createdAt }]);
  upsertMessage({ ...message, content, editedAt: textEdited ? envelope.createdAt : null, previews: message.previewsOff ? undefined : previews });
}

export async function deleteDm(message: DmMessage): Promise<void> {
  const me = runtime.me;
  if (!me || message.senderId !== me) return;
  await cloudFetch("chat", `/v1/dms/${message.conversationId}/messages/${message.id}?device=${encodeURIComponent(cloudDevice())}&clientId=${message.clientId}`, { method: "DELETE" });
  await local.deleteMessage(me, message.id);
  setSocial((s) => {
    const t = s.threads[message.conversationId];
    if (t) {t.items = t.items.filter((m) => m.id !== message.id);t.pins=t.pins?.filter(p=>p.message.id!==message.id);}
  });
}

export function retryDm(message: DmMessage): void {
  setSocial((s) => {
    const t = s.threads[message.conversationId];
    if (t) t.items = t.items.filter((m) => m.id !== message.id);
  });
  void sendDm(message.conversationId, message.content, [], message.replyTo, { ...(message.previewsOff && { previewsOff: true }), ...((message.integration || message.invite) && { clientId: message.clientId, ...(message.integration && { integration: message.integration }), ...(message.invite && { invite: message.invite }) }) });
}

// --- Files --------------------------------------------------------------------------

/** Decrypted bytes of a DM file: the local copy first, then cdnannoy (saved locally after). */
export async function openAttachment(a: DmAttachment): Promise<Blob> {
  const me = runtime.me!;
  let data = await local.getFile(me, a.blobId);
  if (!data) {
    const res = await cloudFetch("cdn", `/v1/blobs/${a.blobId}`);
    data = new Uint8Array(await res.arrayBuffer());
    await local.putFile(me, a.blobId, data);
  }
  return new Blob([await dm.openFile(a.key, a.nonce, data)], { type: a.type });
}

// --- Receiving ----------------------------------------------------------------------

const pendingAcks = new Set<string>();
let ackTimer: ReturnType<typeof setTimeout> | null = null;

function ack(id?: string, delay = 400): void {
  if (id) pendingAcks.add(id);
  if (ackTimer || !pendingAcks.size) return;
  ackTimer = setTimeout(async () => {
    ackTimer = null;
    const ids = [...pendingAcks].slice(0, 500);
    try {
      await cloud("chat", "/v1/sync/ack", { body: { device: cloudDevice(), ids } });
      for (const done of ids) pendingAcks.delete(done);
      ack();
    } catch {
      // Still queued: the server keeps the envelopes until this device confirms them.
      ack(undefined, 10_000);
    }
  }, delay);
}

/** An envelope from the gateway or from /v1/sync: save it, show it, confirm it. */
export async function receiveEnvelope(envelope: Envelope, live: boolean): Promise<void> {
  const me = runtime.me;
  if (!me) return;
  if (!social().dms.some((d) => d.id === envelope.conversationId)) await loadDms().catch(() => undefined);
  if (envelope.kind === "message" && envelope.nonce && envelope.ciphertext) {
    const stored: local.StoredMessage = { id: envelope.messageId, conversationId: envelope.conversationId, senderId: envelope.senderId, clientId: envelope.clientId, nonce: envelope.nonce, ciphertext: envelope.ciphertext, createdAt: envelope.createdAt, editedAt: null };
    // Delivered before but not confirmed (app closed first): save nothing new, count nothing twice.
    const seen = await local.getMessage(me, envelope.messageId);
    if (seen) return ack(envelope.id);
    await local.putMessages(me, [stored]);
    const message = await decrypt(stored);
    // Files are fetched now: without "store" the server copy goes once every device confirmed.
    await Promise.all(
      [...message.attachments, ...previewFiles(message.previews)].map(async (a) => {
        if (await local.getFile(me, a.blobId)) return;
        const res = await cloudFetch("cdn", `/v1/blobs/${a.blobId}`).catch(() => null);
        if (res) await local.putFile(me, a.blobId, new Uint8Array(await res.arrayBuffer()));
      }),
    );
    if (social().threads[envelope.conversationId]?.loaded) upsertMessage(message);
    // A reaction neither reorders conversations, nor counts as unread, nor notifies.
    if (message.reaction) return ack(envelope.id);
    setSocial((s) => {
      const d = s.dms.find((x) => x.id === envelope.conversationId);
      if (d && (!d.lastMessageId || d.lastMessageId < envelope.messageId)) d.lastMessageId = envelope.messageId;
      s.dms.sort((a, b) => (b.lastMessageId ?? "").localeCompare(a.lastMessageId ?? ""));
      delete s.typing[envelope.senderId];
    });
    if (envelope.senderId !== me) arrived(envelope.conversationId, message, live);
    if (!message.state) messageHook?.(message, live, false);
  } else {
    // Edits and deletes count only from the original author, with the original client ID.
    const original = await local.getMessage(me, envelope.messageId);
    if (original && original.senderId === envelope.senderId && original.clientId === envelope.clientId) {
      if (envelope.kind === "delete") {
        await local.deleteMessage(me, envelope.messageId);
        setSocial((s) => {
          const t = s.threads[envelope.conversationId];
          if (t) {t.items = t.items.filter((m) => m.id !== envelope.messageId);t.pins=t.pins?.filter(p=>p.message.id!==envelope.messageId);}
        });
      } else if (envelope.nonce && envelope.ciphertext) {
        const stored = { ...original, nonce: envelope.nonce, ciphertext: envelope.ciphertext, editedAt: envelope.createdAt };
        await local.putMessages(me, [stored]);
        if (social().threads[envelope.conversationId]?.loaded) upsertMessage(await decrypt(stored));
      }
    }
  }
  ack(envelope.id);
}

function arrived(conversationId: string, message: DmMessage, live: boolean): void {
  const s = getState();
  const viewing = s.view.kind === "home" && s.view.dmId === conversationId && document.hasFocus();
  if (!viewing) setSocial((x) => void (x.unread[conversationId] = (x.unread[conversationId] ?? 0) + 1));
  if (!live || viewing || s.settings.manualPresence === "dnd" || s.settings.mutedChannels.includes(`annoy:${conversationId}`)) return;
  if (s.settings.messageSounds) playMessageFeedback();
  if (!s.settings.notifications) return;
  window.annoy?.flashWindow();
  if (!document.hasFocus() || s.view.kind === "service") {
    const sender = social().profiles[message.senderId];
    try {
      const n = new Notification(displayName(sender) || "Annoy", { body: message.state === "undecryptable" ? translate("social.newMessage") : plainText(message.content, { user: () => "@…", channel: () => "#…" }).slice(0, 140) || translate("social.sentAttachment"), silent: true });
      n.onclick = () => window.focus();
    } catch {
      /* the badge remains */
    }
  }
}

/** Everything that waited for this device while it was off. */
export async function syncPending(): Promise<void> {
  const generation = runtime.generation;
  for (let round = 0; round < 20; round++) {
    const page = await cloud<{ envelopes: Envelope[]; more: boolean }>("chat", `/v1/sync?device=${encodeURIComponent(cloudDevice())}`);
    for (const envelope of page.envelopes) {
      if (generation !== runtime.generation) return;
      await receiveEnvelope(envelope, false).catch(() => ack(envelope.id));
    }
    if (!page.more) return;
    // Let the acks land before asking for the next page.
    await new Promise((r) => setTimeout(r, 600));
  }
}

export function markDmRead(conversationId: string): void {
  if (social().unread[conversationId]) setSocial((s) => void delete s.unread[conversationId]);
}

let lastTyping = 0;
export function sendDmTyping(recipientId: string): void {
  if (Date.now() - lastTyping < 3000) return;
  lastTyping = Date.now();
  runtime.gateway?.send({ op: "typing", recipientId });
}
