import { has, Permission, previewableLinks, type Channel, type LinkFact, type LinkPreview } from "@annoy/protocol";
import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { number, t as translate } from "../../../../shared/localization/index.ts";
import { apiFor } from "../../client.ts";
import { Button } from "../../components/ui/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu.tsx";
import { Icon } from "../../components/ui/icon.tsx";
import { channelPerms } from "../../perms.ts";
import { openAttachment } from "../../social/dms.ts";
import { previewFiles, type DmLinkPreview } from "../../social/link-previews.ts";
import type { DmMessage } from "../../social/types.ts";
import { toast, useStore } from "../../store.ts";
import { canReadLinks, previewCountry, readLink } from "./local.ts";

const ImageViewer = lazy(() => import("../../components/ImageViewer.tsx"));
const MediaViewer = lazy(() => import("../../components/MediaViewer.tsx"));

/** A card ready to draw: its pictures are addresses this app can show. */
export interface LinkCard { preview: LinkPreview; image: string | null; icon: string | null; frame?: string | null; background?: string | null }

function factText(fact: LinkFact): string {
  switch (fact.type) {
    case "stars": return `★ ${number(fact.value)}`;
    case "language": return fact.value;
    case "pull": return `${translate("linkPreviews.pull")} · ${translate(`linkPreviews.state.${fact.value}`)}`;
    case "issue": return `${translate("linkPreviews.issue")} · ${translate(`linkPreviews.state.${fact.value}`)}`;
    case "price": return fact.discount ? `${fact.value} · −${fact.discount}%` : fact.value;
    case "level": return translate("linkPreviews.level", { p0: number(fact.value) });
    case "since": return translate("linkPreviews.since", { p0: String(fact.value) });
    case "free": return translate("linkPreviews.free");
  }
}
const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
const open = (url: string) => window.open(url, "_blank", "noreferrer");

/** A page without a picture, or with one too small for a cover: a tile beside the text. */
const isSide = ({ preview, image }: LinkCard) => preview.kind === "page" && (!image || !!preview.small || !!preview.profile);

/** An animated photo stands still for who asked the system for less motion. */
function ProfilePhoto({ src }: { src: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [still] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    if (!still) return;
    const image = new Image();
    image.onload = () => {
      const el = canvas.current;
      if (!el) return;
      el.width = image.naturalWidth;
      el.height = image.naturalHeight;
      el.getContext("2d")!.drawImage(image, 0, 0);
    };
    image.src = src;
    return () => { image.onload = null; };
  }, [src, still]);
  return still ? <canvas ref={canvas} className="photo" aria-hidden="true" /> : <img className="photo" src={src} alt="" loading="lazy" decoding="async" />;
}

function Card({ card, actions }: { card: LinkCard; actions?: ReactNode }) {
  const { preview } = card;
  const [playing, setPlaying] = useState(false);
  const [viewer, setViewer] = useState(false);
  /** The cover takes the picture's own shape, so a wide one is not cut at the sides. */
  const [shape, setShape] = useState<number | null>(null);
  const host = hostOf(preview.url);
  const source = [preview.site || host, preview.author].filter(Boolean).join(" · ");
  const media = preview.kind === "video" || preview.kind === "audio";
  const name = preview.title || host;
  if (isSide(card)) return (
    <article className={`link-card link-card-side${preview.profile ? " profile" : ""}${card.background ? " backed" : ""}`} style={preview.color ? ({ "--link-color": preview.color } as CSSProperties) : undefined}>
      {card.background && <img className="link-card-background" src={card.background} alt="" loading="lazy" decoding="async" />}
      <span className={`link-card-tile${card.frame ? " framed" : ""}`}>{card.image ? <><ProfilePhoto src={card.image} />{card.frame && <img className="frame" src={card.frame} alt="" />}</> : card.icon ? <img src={card.icon} alt="" /> : <Icon name="globe" size={26} />}</span>
      <div className="link-card-text">
        <a className="link-card-title" href={preview.url} target="_blank" rel="noreferrer">{name}</a>
        <span className="link-card-source"><span className="truncate">{source}</span></span>
        {preview.description && <p className="link-card-description">{preview.description}</p>}
        {preview.facts.length > 0 && <div className="link-card-facts">{preview.facts.map((fact) => <span key={fact.type}>{factText(fact)}</span>)}</div>}
        {actions}
      </div>
    </article>
  );
  return (
    <article className={`link-card link-card-${preview.kind}`} style={preview.color ? ({ "--link-color": preview.color } as CSSProperties) : undefined}>
      {playing && preview.youtubeId ? (
        <iframe className="link-card-player" title={name} src={`https://www.youtube-nocookie.com/embed/${preview.youtubeId}?autoplay=1&playsinline=1&rel=0`}
          allow="autoplay; encrypted-media; fullscreen" allowFullScreen sandbox="allow-scripts allow-same-origin allow-popups allow-presentation" referrerPolicy="strict-origin-when-cross-origin" />
      ) : preview.kind === "youtube" || media ? (
        <button type="button" className={`link-card-cover${card.image ? "" : " empty"}`} aria-label={`${translate("common.13e746eb73b0")}: ${name}`} onClick={() => (media ? setViewer(true) : setPlaying(true))}>
          {card.image && <img src={card.image} alt="" loading="lazy" decoding="async" draggable={false} />}
          <span className="link-card-play"><Icon name="play" size={22} /></span>
        </button>
      ) : card.image && preview.kind === "image" ? (
        <button type="button" className="link-card-cover" aria-label={translate("chat.5ed9aabafd14", { p0: name })} onClick={() => setViewer(true)}>
          <img src={card.image} alt={name} loading="lazy" decoding="async" draggable={false} />
        </button>
      ) : card.image ? (
        <button type="button" className="link-card-cover" tabIndex={-1} aria-hidden="true" style={shape ? { aspectRatio: shape } : undefined} onClick={() => open(preview.url)}>
          <img src={card.image} alt="" loading="lazy" decoding="async" draggable={false} onLoad={({ currentTarget: img }) => setShape(Math.min(2.4, Math.max(1.6, img.naturalWidth / img.naturalHeight)))} />
        </button>
      ) : null}
      <div className="link-card-body">
        <span className="link-card-source">{card.icon ? <img src={card.icon} alt="" width={16} height={16} /> : <Icon name="globe" size={14} />}<span className="truncate">{source}</span></span>
        <a className="link-card-title" href={preview.url} target="_blank" rel="noreferrer">{name}</a>
        {preview.description && <p className="link-card-description">{preview.description}</p>}
        {preview.facts.length > 0 && <div className="link-card-facts">{preview.facts.map((fact) => <span key={fact.type}>{factText(fact)}</span>)}</div>}
        {actions}
      </div>
      {viewer && card.image && preview.kind === "image" && <Suspense fallback={null}><ImageViewer images={[{ id: preview.url, url: card.image, filename: name, size: 0 }]} initialIndex={0} onClose={() => setViewer(false)} /></Suspense>}
      {viewer && media && <Suspense fallback={null}><MediaViewer media={{ url: preview.url, filename: name, contentType: preview.contentType ?? `${preview.kind}/*` }} onClose={() => setViewer(false)} /></Suspense>}
    </article>
  );
}

/** Up to three cards side by side: scroll, swipe or use the arrows to go from one to the next. */
export function LinkCards({ cards, actions, onRemove, removeLabel, compact = false }: { cards: readonly LinkCard[]; actions?: (card: LinkCard) => ReactNode; onRemove?: () => void; removeLabel?: string; compact?: boolean }) {
  const strip = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  if (!cards.length) return null;
  const index = Math.min(current, cards.length - 1);
  const go = (next: number) => {
    const el = strip.current;
    el?.scrollTo({ left: el.clientWidth * next, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  return (
    <div className={`link-cards${compact ? " compact" : ""}${cards.length === 1 && isSide(cards[0]!) ? " fit" : ""}`}>
      <div className="link-cards-strip" ref={strip} onScroll={(event) => { const el = event.currentTarget; if (el.clientWidth) setCurrent(Math.round(el.scrollLeft / el.clientWidth)); }}>
        {cards.map((card) => <Card key={card.preview.url} card={card} actions={actions?.(card)} />)}
      </div>
      {onRemove && <button type="button" className="icon-btn tiny link-cards-remove" title={removeLabel} aria-label={removeLabel} onClick={onRemove}><Icon name="x" size={14} /></button>}
      {cards.length > 1 && (
        <div className="link-cards-nav">
          <button type="button" className="icon-btn tiny" disabled={index === 0} title={translate("expression.e4ce7c09d51e")} aria-label={translate("expression.e4ce7c09d51e")} onClick={() => go(index - 1)}><Icon name="left" size={16} /></button>
          <span>{index + 1}/{cards.length}</span>
          <button type="button" className="icon-btn tiny" disabled={index === cards.length - 1} title={translate("common.4a1772b0c06a")} aria-label={translate("common.4a1772b0c06a")} onClick={() => go(index + 1)}><Icon name="right" size={16} /></button>
        </div>
      )}
    </div>
  );
}

const NO_CHANNELS: Channel[] = [];

/** "Tocar na sala": puts the link in the queue of a theater or song room of the same server. */
function PlayInRoom({ accountId, serverId, url }: { accountId: string; serverId: string; url: string }) {
  const state = useStore((s) => s.instances[accountId]?.serverStates[serverId]);
  const me = useStore((s) => s.instances[accountId]?.user?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 2600);
    return () => clearTimeout(timer);
  }, [done]);
  const rooms = state?.channels.filter((c) => (c.type === "theater" || c.type === "song") && has(channelPerms(state, me, c), Permission.VIEW_CHANNEL | Permission.SEND_MESSAGES)) ?? NO_CHANNELS;
  if (!rooms.length) return null;
  const add = async (room: Channel) => {
    setBusy(true);
    try {
      await apiFor(accountId).post(`/channels/${room.id}/playback`, { op: "add", url });
      setDone(true);
    } catch (error) {
      toast((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="secondary" className="link-card-action" loading={busy} disabled={busy}><Icon name={done ? "check" : "play"} size={14} />{translate("linkPreviews.play")}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {rooms.map((room) => <DropdownMenuItem key={room.id} onSelect={() => void add(room)}><Icon name={room.type === "song" ? "song" : "theater"} />{room.name}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Channels: annoy-server reads the sites ---------------------------------------

const serverCard = (api: ReturnType<typeof apiFor>, preview: LinkPreview): LinkCard => {
  const at = (path: string | null | undefined) => (path ? api.resolve(path) : null);
  return { preview, image: at(preview.image), icon: at(preview.icon), frame: at(preview.frame), background: at(preview.background) };
};
const answers = new Map<string, Promise<LinkPreview[]>>();
const ANSWERS_MAX = 400;

export function ChannelLinkPreviews({ accountId, serverId, message, canRemove }: { accountId: string; serverId?: string | null; message: { id: string; channelId: string; content: string; previewsOff?: boolean }; canRemove: boolean }) {
  const show = useStore((s) => s.settings.linkPreviewsShow && s.instances[accountId]?.instance?.linkPreviews === true);
  const connected = useStore((s) => s.instances[accountId]?.status === "ready");
  const wanted = show && !message.previewsOff && previewableLinks(message.content).length > 0;
  const [previews, setPreviews] = useState<LinkPreview[]>([]);
  const key = `${accountId}\n${message.id}\n${message.content}`;
  useEffect(() => {
    if (!wanted) return setPreviews([]);
    let live = true;
    let answer = answers.get(key);
    if (!answer) {
      if (!connected) return;
      const country = previewCountry();
      answer = apiFor(accountId).get<LinkPreview[]>(`/channels/${message.channelId}/messages/${message.id}/previews${country ? `?country=${country}` : ""}`);
      if (answers.size >= ANSWERS_MAX) answers.delete(answers.keys().next().value!);
      answers.set(key, answer);
      // Asked again the next time the message is drawn.
      answer.catch(() => answers.delete(key));
    }
    answer.then((list) => { if (live) setPreviews(list); }, () => undefined);
    return () => { live = false; };
  }, [key, wanted, connected]);
  if (!wanted || !previews.length) return null;
  const api = apiFor(accountId);
  const remove = () => void api.del(`/channels/${message.channelId}/messages/${message.id}/previews`).catch((error) => toast((error as Error).message));
  return (
    <LinkCards
      cards={previews.map((preview) => serverCard(api, preview))}
      onRemove={canRemove ? remove : undefined}
      removeLabel={translate("linkPreviews.remove")}
      actions={({ preview }) => (serverId && preview.kind !== "page" && preview.kind !== "image" ? <PlayInRoom accountId={accountId} serverId={serverId} url={preview.url} /> : null)}
    />
  );
}

// DMs: the sender's app made them; older messages are read by this computer ------

/** Cards of this computer's own reads. Object URLs live as long as the component. */
function useLocalCards(links: readonly string[]): LinkCard[] {
  const [cards, setCards] = useState<LinkCard[]>([]);
  const key = links.join("\n");
  useEffect(() => {
    if (!key || !canReadLinks()) return setCards([]);
    let live = true;
    const made: string[] = [];
    void Promise.all(key.split("\n").map(readLink)).then((found) => {
      if (!live) return;
      setCards(found.flatMap((link) => {
        if (!link) return [];
        const show = (picture: Blob | null) => {
          if (!picture) return null;
          const url = URL.createObjectURL(picture);
          made.push(url);
          return url;
        };
        return [{ preview: link.preview, image: show(link.picture), icon: link.icon, frame: show(link.frame), background: show(link.background) }];
      }));
    });
    return () => { live = false; for (const url of made) URL.revokeObjectURL(url); };
  }, [key]);
  return cards;
}

/** Cards that came inside the message: their pictures are its encrypted files. */
function useSentCards(previews: readonly DmLinkPreview[] | undefined): LinkCard[] {
  const [images, setImages] = useState<Record<string, string>>({});
  const files = previewFiles(previews);
  const key = files.map((file) => file.blobId).join("\n");
  useEffect(() => {
    let live = true;
    const made: string[] = [];
    for (const file of files) openAttachment(file).then((blob) => {
      if (!live) return;
      const url = URL.createObjectURL(blob);
      made.push(url);
      setImages((all) => ({ ...all, [file.blobId]: url }));
    }).catch(() => undefined);
    return () => { live = false; for (const url of made) URL.revokeObjectURL(url); };
  }, [key]);
  return (previews ?? []).map((preview) => ({ preview, image: typeof preview.picture === "string" ? preview.picture : preview.picture ? images[preview.picture.blobId] ?? null : null, icon: preview.icon, frame: preview.framePicture && images[preview.framePicture.blobId], background: preview.backgroundPicture && images[preview.backgroundPicture.blobId] }));
}

export function DmLinkPreviews({ message, onRemove }: { message: DmMessage; onRemove?: () => void }) {
  const show = useStore((s) => s.settings.linkPreviewsShow) && !message.previewsOff;
  const settled = !message.state;
  const sent = useSentCards(show ? message.previews : undefined);
  const local = useLocalCards(show && settled && !message.previews && !message.invite ? previewableLinks(message.content) : []);
  return <LinkCards cards={message.previews ? sent : local} onRemove={settled ? onRemove : undefined} removeLabel={translate("linkPreviews.remove")} />;
}

// The composer ------------------------------------------------------------------

const TYPING_MS = 700;

/** The links of a draft once typing pauses. */
function useDraftLinks(text: string, enabled: boolean): string[] {
  const [key, setKey] = useState("");
  const now = enabled ? previewableLinks(text).join("\n") : "";
  useEffect(() => {
    if (!now) return setKey("");
    const timer = setTimeout(() => setKey(now), TYPING_MS);
    return () => clearTimeout(timer);
  }, [now]);
  return key && now ? key.split("\n") : [];
}

/** Whether the draft goes without cards; a draft without links starts over. */
export function useSendWithoutPreviews(text: string): [boolean, (off: boolean) => void] {
  const [off, setOff] = useState(false);
  const linked = previewableLinks(text).length > 0;
  useEffect(() => { if (!linked) setOff(false); }, [linked]);
  return [off && linked, setOff];
}

export function ChannelDraftPreviews({ accountId, channelId, text, off, onOff }: { accountId: string; channelId: string; text: string; off: boolean; onOff: () => void }) {
  const enabled = useStore((s) => s.settings.linkPreviewsSend && s.instances[accountId]?.instance?.linkPreviews === true && s.instances[accountId]?.status === "ready");
  const links = useDraftLinks(text, enabled && !off);
  const [found, setFound] = useState<Record<string, LinkPreview | null>>({});
  const key = links.join("\n");
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const country = previewCountry();
    for (const url of key.split("\n")) if (!(url in found)) void apiFor(accountId).post<{ preview: LinkPreview | null }>(`/channels/${channelId}/link-preview`, { url, ...(country && { country }) }, controller.signal)
      .then(({ preview }) => setFound((all) => ({ ...all, [url]: preview })), () => { if (!controller.signal.aborted) setFound((all) => ({ ...all, [url]: null })); });
    return () => controller.abort();
  }, [key, accountId, channelId]);
  const api = apiFor(accountId);
  // All at once: cards that arrive out of order would move the carousel.
  const cards = links.some((url) => !(url in found)) ? [] : links.flatMap((url) => { const preview = found[url]; return preview ? [serverCard(api, preview)] : []; });
  return <LinkCards compact cards={cards} onRemove={onOff} removeLabel={translate("linkPreviews.sendWithout")} />;
}

export function DmDraftPreviews({ text, off, onOff }: { text: string; off: boolean; onOff: () => void }) {
  const enabled = useStore((s) => s.settings.linkPreviewsSend);
  const cards = useLocalCards(useDraftLinks(text, enabled && !off));
  return <LinkCards compact cards={cards} onRemove={onOff} removeLabel={translate("linkPreviews.sendWithout")} />;
}
