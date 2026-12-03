import { personOf, useProfilesRevision } from "../social/profiles.ts";
import { IntegrationIcon } from "../features/integrations/Setup.tsx";
import { useComposerAttach } from "../lib/composer-attach.ts";
import { useCommandSuggestions } from "../features/integrations/CommandSuggestions.tsx";
import { useServerCommandChoices } from "../features/integrations/command-choices.ts";
import {rich} from "../lib/localization.ts";
import {localizationPreferences} from "../../../shared/localization/index.ts";
import {t as translate,counted} from "../../../shared/localization/index.ts";
import { SecureAttachment } from "./SecureAttachment.tsx";
import { REACTION_SHORTCUTS, ReactionChips } from "../features/expression/MessageReactions.tsx";
import { EmojiMenu, MediaPicker } from "../features/expression/MediaPicker.tsx";
import { ChannelDraftPreviews, ChannelLinkPreviews, useSendWithoutPreviews } from "../features/link-previews/LinkPreviews.tsx";
import { GiphyMessage } from "../features/expression/giphy.tsx";
import { isStickerLink, isStickerMessage, StickerMessage } from "../features/expression/AnnoySticker.tsx";
import { confirmAction } from "./ui/action-dialog.tsx";
import { LIMITS, type Message } from "@annoy/protocol";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type UIEvent,
  type WheelEvent,
} from "react";
import { annoyIdOf, apiFor, jumpToMessage, loadMessages, loadPinnedMessages, markChannelRead, returnToLatest, sendTyping, setMessagePinned } from "../client.ts";
import { fillSteamArgs } from "../../../shared/integration-commands.ts";
import { ownSteam, ownSteamOrFail, steamOfAnnoy } from "../features/integrations/steam-args.ts";
import { formatClock, formatDay, formatSize, formatTime, previewText, renderContent, type NameOf } from "../format.tsx";
import { toast, getState, setState, useStore } from "../store.ts";
import { act, Avatar, Icon, type IconName } from "./ui.tsx";
import { ChatSkeleton } from "./ui/skeleton.tsx";
import { ConnectionNotice } from "./ConnectionOverlay.tsx";
import { Button } from "./ui/button.tsx";
import { Textarea } from "./ui/textarea.tsx";
import { notificationKey } from "../lib/notification-preferences.ts";
import { UserProfile } from "./UserProfile.tsx";
import { EditBox, focusComposer } from "../features/messages/EditBox.tsx";
import { useCodeFiles } from "../features/messages/use-code-files.ts";
import { useFieldHeight } from "../features/messages/use-field-height.tsx";
import { useFormatting } from "../features/messages/use-formatting.tsx";
import { isShortcut, shortcutOf } from "../features/shortcuts/model.ts";
import { ReplyPreview } from "./ReplyPreview.tsx";
import { PendingFile } from "./PendingFile.tsx";
import { TypingIndicator } from "./TypingIndicator.tsx";
import { useRequestOwner } from "../lib/use-request-owner.ts";
import { isCancellation, RequestError } from "../../../shared/requests.ts";
import { readChatDraft, readPendingFiles, writeChatDraft, writePendingFiles, readChatAnchor, writeChatAnchor, clearChatAnchor, flushChatState, type ChatDraft } from "../chat-state.ts";

const ImageViewer = lazy(() => import("./ImageViewer.tsx"));
const MediaViewer = lazy(() => import("./MediaViewer.tsx"));
const isImage = (type: string) => /^image\/(png|jpe?g|gif|webp|avif)$/i.test(type);

const GROUP_WINDOW_MS = 7 * 60_000;
/** A row of the history and its distance from the top of the viewport (null: centred). */
type ChatScrollAnchor = { id: string; offset: number | null };
const EMPTY: Message[] = [];

export interface Mentionable {
  id: string;
  name: string;
  username: string;
}

interface ChatProps {
  accountId: string;
  channelId: string;
  title: string;
  icon: IconName | null;
  topic?: string;
  canSend: boolean;
  canAttach: boolean;
  canModerate: boolean;
  canPin?: boolean;
  serverId?: string | null;
  nameOf: NameOf;
  /** Resolves <#channel> mentions; DMs have none. */
  channelOf?: NameOf;
  mentionables: Mentionable[];
  headerExtra?: ReactNode;
  introduction?: ReactNode;
}

function Attachments({ accountId, message }: { accountId: string; message: Message }) {
  const api = apiFor(accountId);
  const [opened, setOpened] = useState<number | null>(null);
  const [media, setMedia] = useState<{ url: string; filename: string; contentType: string } | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const images = message.attachments
    .filter((a) => isImage(a.contentType))
    .map((a) => ({ id: a.id, url: api.resolve(a.url), filename: a.filename, size: a.size }));
  return (
    <div className="attachments">
      {message.attachments.map((a) =>
        a.url.startsWith("/api/uploads/") ? <SecureAttachment key={a.id} accountId={accountId} message={message} file={a}/> : isImage(a.contentType) ? (
          <button
            key={a.id}
            type="button"
            className="attachment-image"
            aria-label={translate("chat.5ed9aabafd14",{p0:(a.filename)})}
            onClick={(e) => {
              opener.current = e.currentTarget;
              setOpened(images.findIndex((image) => image.id === a.id));
            }}
          >
            <img src={api.resolve(a.url)} alt={a.filename} loading="lazy" decoding="async" />
            <span className="attachment-expand">
              <Icon name="maximize" size={16} />
            </span>
          </button>
        ) : /^(audio|video)\//.test(a.contentType) ? (
          <button
            key={a.id}
            className="attachment-media"
            onClick={(event) => {
              opener.current = event.currentTarget;
              setMedia({ url: api.resolve(a.url), filename: a.filename, contentType: a.contentType });
            }}
            aria-label={translate("chat.537a5bf35fe2",{p0:(a.filename)})}
          >
            <span className="attachment-play">
              <Icon name="play" size={21} />
            </span>
            <span>
              <strong>{a.filename}</strong>
              <small>
                {a.contentType.startsWith("video/") ? translate("common.bc10c86c24b5") : translate("common.195c60bb2325")} · {formatSize(a.size)}
              </small>
            </span>
            <Icon name={a.contentType.startsWith("video/") ? "film" : "music"} size={22} />
          </button>
        ) : (
          <a key={a.id} href={api.resolve(a.url)} target="_blank" rel="noreferrer" className="attachment-file">
            <Icon name="paperclip" size={20} />
            <span>
              <span className="attachment-name">{a.filename}</span>
              <span className="muted">{formatSize(a.size)}</span>
            </span>
          </a>
        ),
      )}
      {opened !== null && (
        <Suspense
          fallback={
            <div className="overlay-loading" role="status">{translate("chat.5552db7880c0")}</div>
          }
        >
          <ImageViewer
            images={images}
            initialIndex={opened}
            onClose={() => {
              setOpened(null);
              requestAnimationFrame(() => opener.current?.focus());
            }}
          />
        </Suspense>
      )}
      {media && (
        <Suspense
          fallback={
            <div className="overlay-loading" role="status">{translate("chat.5754e4c79e50")}</div>
          }
        >
          <MediaViewer
            media={media}
            onClose={() => {
              setMedia(null);
              requestAnimationFrame(() => opener.current?.focus());
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

function MessageRow({
  accountId,
  message,
  compact,
  me,
  replyTo,
  nameOf,
  channelOf,
  canModerate,
  serverId,
  canPin = canModerate,
  canReact,
  highlighted=false,
  editNow,
  onEditStarted,
  onReply,
}: {
  accountId: string;
  message: Message;
  compact: boolean;
  me: string;
  replyTo: Message | null | undefined;
  nameOf: NameOf;
  channelOf: NameOf | undefined;
  serverId?: string | null;
  canModerate: boolean;
  canPin?: boolean;
  canReact: boolean;
  highlighted?: boolean;
  editNow: boolean;
  onEditStarted: () => void;
  onReply: (m: Message) => void;
}) {
  // Names come from usersannoy: redraw when a profile arrives.
  useProfilesRevision();
  const reactionsEnabled = useStore((s) => s.instances[accountId]?.instance?.reactions === true);
  const stickerReactions = useStore((s) => s.instances[accountId]?.instance?.stickerReactions === true);
  const isPinned = useStore((s) => s.instances[accountId]?.messages[message.channelId]?.pins?.some(pin => pin.message.id === message.id) ?? false);
  const [pinning, setPinning] = useState(false);
  const pinningRef = useRef(false);
  const [reacting, setReacting] = useState(false);
  const react = async (emoji: string) => {
    if (reacting || !reactionsEnabled || !canReact) return;
    setReacting(true);
    try {
      const path = `/channels/${message.channelId}/messages/${message.id}/reactions/${encodeURIComponent(emoji)}`;
      const exists = message.reactions?.some((reaction) => reaction.emoji === emoji && reaction.userIds.includes(me));
      // Sticker links are too long for the path: they go in the body.
      const updated = isStickerLink(emoji)
        ? await apiFor(accountId).post<Message>(`/channels/${message.channelId}/messages/${message.id}/reactions`, { reaction: emoji, add: !exists })
        : exists ? await apiFor(accountId).del<Message>(path) : await apiFor(accountId).put<Message>(path);
      const latest = getState().instances[accountId]?.messages[message.channelId]?.items.find((item) => item.id === message.id);
      // A newer gateway update may already include reactions from another person.
      if (latest?.reactions === message.reactions) setState((s) => {
        const current = s.instances[accountId]?.messages[message.channelId]?.items.find((item) => item.id === message.id);
        if (current) current.reactions = updated.reactions ?? [];
      });
    } catch (error) { toast((error as Error).message); }
    finally { setReacting(false); }
  };
  const [editing, setEditing] = useState(false);
  const recent = useStore((s) => s.recentMessages[notificationKey(accountId, message.id)]);
  const arrival = recent && Date.now() - recent.at < 4000 ? (recent.own ? " message-sent" : " message-received") : "";
  const [draft, setDraft] = useState(message.content);
  const own = message.author.id === me;
  const mentioned = message.mentionsEveryone || message.mentionIds.includes(me);
  const name = nameOf(message.author.id) ?? personOf(message.author).displayName;

  const stopEditing = () => { setEditing(false); focusComposer(); };
  // Asked for from the composer ("edit my last message").
  useEffect(() => {
    if (!editNow) return;
    setDraft(message.content);
    setEditing(true);
    onEditStarted();
  }, [editNow]);
  const save = async () => {
    const content = draft.trim();
    if (content && content !== message.content) {
      const ok = await act(apiFor(accountId).patch(`/channels/${message.channelId}/messages/${message.id}`, { content }));
      if (!ok) return;
    }
    stopEditing();
  };

  const remove = async () => {
    if (await confirmAction(translate("chat.791408c2831d")))
      void act(apiFor(accountId).del(`/channels/${message.channelId}/messages/${message.id}`));
  };

  return (
    <div data-message-id={message.id} className={`message${arrival}${message.integration ? " integration-message" : ""}${compact ? " compact" : ""}${mentioned ? " mentioned" : ""}${isPinned ? " is-pinned" : ""}${highlighted?" search-highlight":""}`}>
      {message.replyToId && (
        <div className="reply-ref">
          <Icon name="reply" size={12} />
          {replyTo ? (
            <>
              <strong>{nameOf(replyTo.author.id) ?? personOf(replyTo.author).displayName}</strong>
              <span className="truncate">{previewText(replyTo.content, nameOf, channelOf) || translate("common.be9ae4ef7a22")}</span>
            </>
          ) : (
            <span className="muted">{translate("chat.aee2220f75f2")}</span>
          )}
        </div>
      )}
      <div className="message-main">
        <time className="message-stamp" dateTime={message.createdAt} title={formatTime(message.createdAt)}>
          {formatClock(message.createdAt)}
        </time>
        <div className="message-body">
          {isPinned && <div className="message-pin-label"><Icon name="pin" size={14} /><span>{translate("chat.pinnedLabel")}</span></div>}
          {message.sharedBy&&<small className="muted">{rich("common.4ed74142d755",{p0:(nameOf(message.sharedBy)??message.sharedBy)})}</small>}
          {!compact && (
            <div className="message-head">
              {message.integration ? (
                <>
                  <IntegrationIcon integration={{ icon: message.integration.iconUrl, name: message.integration.name }} size={22} />
                  <span className="message-author">{message.integration.name}</span>
                  <span className="integration-tag">{translate("integrations.tag")}</span>
                </>
              ) : (
                <>
                  <Avatar user={message.author} size={22} />
                  <UserProfile accountId={accountId} user={message.author}><span className="message-author">{name}</span></UserProfile>
                </>
              )}
            </div>
          )}
          {editing ? (
            <EditBox value={draft} onChange={setDraft} onSave={() => void save()} onCancel={stopEditing}>
              <span className="muted small">{translate("chat.057d64271e1c")}</span>
            </EditBox>
          ) : (
            message.content && !isStickerMessage(message.content) && (
              <div className="message-content">
                {renderContent(message.content, nameOf, me, channelOf)}
                {message.editedAt && <span className="edited">{translate("chat.9629ca339f1f")}</span>}
              </div>
            )
          )}
          <GiphyMessage accountId={accountId} content={message.content} />
          {message.content && <StickerMessage content={message.content} />}
          {message.attachments.length > 0 && <Attachments accountId={accountId} message={message} />}
          {!editing && <ChannelLinkPreviews accountId={accountId} serverId={serverId} message={message} canRemove={own || canModerate} />}
          <ReactionChips reactions={message.reactions ?? []} me={me} nameOf={nameOf} disabled={!reactionsEnabled || !canReact} busy={reacting} stickers={stickerReactions} onToggle={(emoji) => void react(emoji)} />
        </div>
      </div>
      {!editing && (
        <div className="message-actions">
          {reactionsEnabled && canReact && <>
            <div className="reaction-shortcuts" aria-label={translate("chat.d767e158a964")}>{REACTION_SHORTCUTS.map((emoji) => <button key={emoji} className="reaction-quick" aria-label={translate("chat.e113ea72ab1d",{p0:(emoji)})} aria-pressed={message.reactions?.some((reaction) => reaction.emoji === emoji && reaction.userIds.includes(me)) ?? false} title={translate("chat.e113ea72ab1d",{p0:(emoji)})} disabled={reacting} onClick={() => void react(emoji)}>{emoji}</button>)}</div>
            <EmojiMenu disabled={reacting} stickers={stickerReactions} onSelect={(emoji) => void react(emoji)} />
            <span className="message-action-divider" aria-hidden="true" />
          </>}
          {!reactionsEnabled && canReact && <button className="icon-btn tiny" aria-label={translate("expression.3fabbf2c1eb1")} title={translate("chat.25c010d1cb69")} onClick={() => toast(translate("chat.99b1109a32bd"))}><Icon name="smile" size={16} /></button>}
          <button className="icon-btn tiny" title={translate("chat.8630a0dc25e2")} onClick={() => onReply(message)}>
            <Icon name="reply" size={16} />
          </button>
          {canPin && <button className={`icon-btn tiny message-pin-button${isPinned?" on":""}`} title={isPinned ? translate("chat.39b764469fcf") : translate("chat.0cc3fad10ab0")} aria-label={isPinned ? translate("chat.39b764469fcf") : translate("chat.0cc3fad10ab0")} aria-pressed={isPinned} disabled={pinning} onClick={async () => {
            if(pinningRef.current)return;
            pinningRef.current=true;setPinning(true);
            try { await setMessagePinned(accountId,message.channelId,message.id,!isPinned); }
            catch(error){toast((error as Error).message);}
            finally{pinningRef.current=false;setPinning(false);}
          }}><Icon name={isPinned ? "pinOff" : "pin"} size={16} /></button>}
          {own && !message.integration && (
            <button
              className="icon-btn tiny"
              title={translate("chat.2eba946b2e1e")}
              onClick={() => {
                setDraft(message.content);
                setEditing(true);
              }}
            >
              <Icon name="edit" size={16} />
            </button>
          )}
          {(own || canModerate) && (
            <button className="icon-btn tiny danger" title={translate("common.8b19518ff49b")} onClick={remove}>
              <Icon name="trash" size={16} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function TypingLine({ accountId, channelId, me, nameOf }: { accountId: string; channelId: string; me: string; nameOf: NameOf }) {
  const typing = useStore((s) => s.instances[accountId]?.typing[channelId]);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const now = Date.now();
  const names = Object.entries(typing ?? {})
    .filter(([id, until]) => id !== me && until > now)
    .map(([id]) => nameOf(id) ?? translate("chat.ba005c2a5211"));
  if (names.length === 0) return <div className="typing" />;
  const text =
    names.length === 1
      ? translate("chat.29fa14c0a365",{p0:(names[0])})
      : names.length <= 3
        ? translate("chat.33fb983afa97",{p0:(names.join(", "))})
        : translate("chat.dfa9ad021e4b");
  return <div className="typing" aria-live="polite"><TypingIndicator text={text} /></div>;
}

function Composer({
  dropRef,
  accountId,
  serverId,
  channelId,
  placeholder,
  canSend,
  canAttach,
  mentionables,
  replyTo,
  replyToId,
  replyValid,
  replyStatus,
  draft,
  onDraftChange,
  onDiscard,
  onClearReply,
  onRetryReply,
  onEditLast,
  draftPersistenceFailed,
  nameOf,
  channelOf,
}: {
  dropRef: RefObject<((files: FileList) => void) | null>;
  accountId: string;
  serverId?: string | null;
  channelId: string;
  placeholder: string;
  canSend: boolean;
  canAttach: boolean;
  mentionables: Mentionable[];
  replyTo: Message | null;
  replyToId: string | null;
  replyValid: boolean;
  replyStatus: "checking" | "valid" | "unavailable" | null;
  draft: ChatDraft;
  onDraftChange: (patch: Partial<Omit<ChatDraft, "updatedAt">>) => void;
  onDiscard: () => void;
  onClearReply: () => void;
  onRetryReply: () => void;
  onEditLast: () => void;
  draftPersistenceFailed: boolean;
  nameOf: NameOf;
  channelOf?: NameOf;
}) {
  const text = draft.text;
  const [files, setFiles] = useState<File[]>(() => readPendingFiles(accountId, channelId));
  const [sending, setSending] = useState(false);
  const [previewsOff, setPreviewsOff] = useSendWithoutPreviews(text);
  const expiresIn = useMessageTtl(accountId, channelId);
  const requests = useRequestOwner(JSON.stringify([accountId, channelId]));
  const connected = useStore((s) => s.instances[accountId]?.status === "ready");
  const [picked, setPicked] = useState<Mentionable[]>([]);
  const [query, setQuery] = useState<string | null>(null);
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const format = useFormatting(input);
  const shortcuts = useStore((s) => s.settings.shortcuts);
  const commands = useServerCommandChoices(accountId, serverId, channelId, canSend && text.startsWith("/"));
  const slash = useCommandSuggestions(text, commands.choices, (value) => onDraftChange({ text: value }), input, commands.loading);

  useEffect(() => {
    if (replyTo) input.current?.focus();
  }, [replyTo]);

  const edge = useFieldHeight(input, text);

  const suggestions = useMemo(() => {
    if (query === null) return [];
    const q = query.toLowerCase();
    return mentionables.filter((m) => m.name.toLowerCase().includes(q) || m.username.toLowerCase().includes(q)).slice(0, 8);
  }, [query, mentionables]);

  const updateQuery = (value: string, caret: number) => {
    const match = /(?:^|\s)@([^\s@]{0,32})$/.exec(value.slice(0, caret));
    setQuery(match ? match[1]! : null);
    setSel(0);
  };

  const pick = (m: Mentionable) => {
    const el = input.current;
    const caret = el?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@([^\s@]{0,32})$/, `@${m.name} `);
    onDraftChange({ text: before + text.slice(caret) });
    setPicked((p) => (p.some((x) => x.id === m.id) ? p : [...p, m]));
    setQuery(null);
    requestAnimationFrame(() => el?.setSelectionRange(before.length, before.length));
  };

  const insertExpression = (value: string) => {
    const element = input.current, start = element?.selectionStart ?? text.length, end = element?.selectionEnd ?? text.length;
    const next = text.slice(0, start) + value + text.slice(end);
    if (next.length > LIMITS.messageMax) return toast(translate("chat.bad8a97bbd10"));
    onDraftChange({ text: next });
    requestAnimationFrame(() => { element?.focus(); element?.setSelectionRange(start + value.length, start + value.length); });
  };
  const addFiles = (list: FileList | File[]) => {
    if (!canAttach || !connected) return;
    const next = [...files, ...Array.from(list)].slice(0, LIMITS.attachmentsPerMessage);
    setFiles(next);
    writePendingFiles(accountId, channelId, next);
    onDraftChange({ attachmentCount: next.length });
  };
  const replaceFiles = (next: File[]) => {
    setFiles(next);
    writePendingFiles(accountId, channelId, next);
    onDraftChange({ attachmentCount: next.length });
  };
  const code = useCodeFiles({ text, setText: (value) => onDraftChange({ text: value }), enabled: canAttach && connected && !sending, room: LIMITS.attachmentsPerMessage - files.length, addFiles });
  dropRef.current = addFiles;
  useComposerAttach(canAttach && connected ? addFiles : null);

  const send = async () => {
    if (!connected || sending) return;
    // A long block still in the text becomes a file first: its name and format are chosen before sending.
    const rest = code.take(text, null);
    if (rest !== text) return onDraftChange({ text: rest });
    // Longest names first so "@Ana Maria" wins over "@Ana".
    let content = text;
    for (const m of [...picked].sort((a, b) => b.name.length - a.name.length)) content = content.split(`@${m.name}`).join(`<@${m.id}>`);
    content = content.trim();
    if ((!content && files.length === 0) || sending || (replyToId !== null && !replyValid) || draft.attachmentCount > files.length) return;
    setSending(true);
    const signal = requests.signal;
    try {
      // An integration that reads Steam profiles gets the Steam accounts behind mentions (and the sender's own when none is given).
      if (content.startsWith("/")) {
        const own = getState().instances[accountId]?.user?.id;
        content = await fillSteamArgs(content, commands.choices, {
          own: ownSteam,
          mention: (token) => {
            const id = token.slice(2, -1);
            return id === own ? ownSteamOrFail() : steamOfAnnoy(annoyIdOf(accountId, id), picked.find((m) => m.id === id)?.name ?? id, "channel");
          },
        });
      }
      await apiFor(accountId).sendMessage(channelId, content, files, replyToId, expiresIn ? new Date(Date.now() + expiresIn).toISOString() : null, signal, previewsOff || !getState().settings.linkPreviewsSend);
      signal.throwIfAborted();
      onDraftChange({ text: "", replyToId: null, attachmentCount: 0 });
      setFiles([]);
      writePendingFiles(accountId, channelId, []);
      setPicked([]);
    } catch (err) {
      if (!isCancellation(err)) toast((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  /** An Annoy sticker is its own message (the cdnannoy link); the draft and attachments stay. */
  const sendSticker = async (url: string) => {
    if (!connected || sending) return;
    setSending(true);
    const signal = requests.signal;
    try {
      await apiFor(accountId).sendMessage(channelId, url, [], null, expiresIn ? new Date(Date.now() + expiresIn).toISOString() : null, signal);
    } catch (err) {
      if (!isCancellation(err)) toast((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (slash.onKeyDown(e)) return;
    if (suggestions.length > 0) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setSel((i) => (i + (e.key === "ArrowDown" ? 1 : suggestions.length - 1)) % suggestions.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pick(suggestions[sel]!);
        return;
      }
      if (e.key === "Escape") return setQuery(null);
    }
    if (format.onKeyDown(e)) return;
    if (isShortcut(e.nativeEvent, shortcuts, "editLast") && (!text || shortcutOf(shortcuts, "editLast") !== "ArrowUp")) {
      e.preventDefault();
      return onEditLast();
    }
    if (e.key === "Escape" && replyToId) return onClearReply();
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (e.clipboardData.files.length > 0) {
      e.preventDefault();
      addFiles(e.clipboardData.files);
    } else if (code.onPaste(e)) updateQuery("", 0);
  };

  if (!canSend) return <div className="composer composer-locked">{translate("chat.0a2a9f69102b")}</div>;

  return (
    <div className="composer-wrap">
      {slash.menu}
      {suggestions.length > 0 && (
        <div className="suggestions">
          <div className="section-label">{translate("chat.d5fe73508340")}</div>
          {suggestions.map((m, i) => (
            <button key={m.id} className={i === sel ? "active" : ""} onMouseDown={(e) => (e.preventDefault(), pick(m))}>
              <strong>{m.name}</strong> <span className="muted">@{m.username}</span>
            </button>
          ))}
        </div>
      )}
      {replyTo && <ReplyPreview author={nameOf(replyTo.author.id) ?? personOf(replyTo.author).displayName} content={replyTo.content} attachmentNames={replyTo.attachments.map(file => file.filename)} nameOf={nameOf} channelOf={channelOf} onCancel={onClearReply} />}
      {replyToId && !replyTo && <div className="reply-bar" role="status">
        <span>{replyValid ? translate("chat.daa628ee773b") : replyStatus === "checking" ? translate("chat.32ece7067212") : translate("chat.555f78669b82")}</span>
        <button className="btn btn-ghost" disabled={replyValid || replyStatus === "checking"} onClick={onRetryReply}>{translate("chat.861c025f8735")}</button>
        <button className="icon-btn tiny" onClick={onClearReply} title={translate("chat.c5336a205266")}><Icon name="x" size={14} /></button>
      </div>}
      {draft.attachmentCount > files.length && <div className="draft-attachment-notice" role="status">
        <span>{rich("common.4802686b44c1",{p0:(draft.attachmentCount - files.length)})}</span>
        <button className="btn btn-ghost" type="button" onClick={() => fileInput.current?.click()}>{translate("chat.914cb0637e75")}</button>
        <button className="btn btn-ghost" type="button" onClick={() => { writePendingFiles(accountId, channelId, files); onDraftChange({ attachmentCount: files.length }); }}>{translate("chat.7704baaeda1c")}</button>
      </div>}
      {draftPersistenceFailed && <p className="draft-save-warning" role="alert">{translate("chat.d217cb945f73")}</p>}
      <ChannelDraftPreviews accountId={accountId} channelId={channelId} text={text} off={previewsOff} onOff={() => setPreviewsOff(true)} />
      {files.length > 0 && (
        <div className="pending-files">
          {files.map((f, i) => (
            <PendingFile key={`${f.name}-${f.lastModified}-${i}`} file={f} disabled={sending}
              onRemove={() => replaceFiles(files.filter((_, j) => j !== i))}
              onReplace={(next) => replaceFiles(files.map((old, j) => (j === i ? next : old)))}
              onText={() => { if (code.backToText(f)) replaceFiles(files.filter((_, j) => j !== i)); }} />
          ))}
        </div>
      )}
      <div className="composer">
        {edge}
        {format.bar}
        {canAttach && (
          <>
            <button className="icon-btn" disabled={!connected} title={translate("chat.0176661d7e81")} onClick={() => fileInput.current?.click()}>
              <Icon name="plus" size={20} />
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files) addFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </>
        )}
        <Textarea
          {...slash.inputProps}
          ref={input}
          aria-label={placeholder}
          rows={1}
          value={text}
          maxLength={LIMITS.messageMax}
          placeholder={connected ? placeholder : translate("common.e781a208e7bb")}
          disabled={!connected}
          onChange={(e) => {
            onDraftChange({ text: code.take(e.target.value, e.target.selectionStart) });
            updateQuery(e.target.value, e.target.selectionStart);
            if (e.target.value) sendTyping(accountId, channelId);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onSelect={(e) => { format.onSelect(e); code.onSelect(e); }}
          onBlur={() => { slash.inputProps.onBlur(); format.onBlur(); setQuery(null); }}
        />
        <MediaPicker accountId={accountId} canAttach={canAttach} disabled={sending || !connected} onEmoji={insertExpression} onFile={(file) => addFiles([file])} onLink={(link) => insertExpression(`${text.trim() ? " " : ""}${link}`)} onSticker={(url) => void sendSticker(url)} />
        <Button
          variant="ghost"
          size="icon"
          className="composer-send"
          loading={sending}
          disabled={!connected || sending || (!text.trim() && files.length === 0) || (replyToId !== null && !replyValid) || draft.attachmentCount > files.length}
          onClick={() => void send()}
          aria-label={translate("chat.56c57edf5258")}
        >
          <Icon name="send" size={19} />
        </Button>
        {(text.length > 0 || replyToId !== null || files.length > 0 || draft.attachmentCount > files.length) && <button className="icon-btn" type="button" disabled={sending} onClick={async () => {
          if (await confirmAction(translate("chat.62a896f8437b"), { title: translate("chat.a09075a45b43"), confirmLabel: translate("common.1a878a55c594") })) {
            onDiscard();
            setFiles([]);
            writePendingFiles(accountId, channelId, []);
            setPicked([]);
          }
        }} title={translate("chat.a09075a45b43")} aria-label={translate("chat.a09075a45b43")}><Icon name="trash" size={16} /></button>}
      </div>
    </div>
  );
}

/** How long new messages live in this channel, as set by the server admins (0: permanent). */
function useMessageTtl(accountId: string, channelId: string): number {
  return useStore((s) => {
    for (const server of Object.values(s.instances[accountId]?.serverStates ?? {})) {
      const channel = server.channels.find((c) => c.id === channelId);
      if (channel) return channel.messageTtlMs ?? 0;
    }
    return 0;
  });
}

const TTL_LABELS: Record<number, string> = { 3_600_000: "1 hora", 86_400_000: "1 dia", 604_800_000: "7 dias" };

/** Only a notice: the lifetime itself is a channel setting of the server admins. */
function RetentionNotice({ accountId, channelId }: { accountId: string; channelId: string }) {
  const ttl = useMessageTtl(accountId, channelId);
  if (!ttl) return null;
  return <div className="connection-notice" role="note"><Icon name="clock" size={14} /><span>{rich("common.bf4871117816",{p0:(TTL_LABELS[ttl] ?? Math.round(ttl / 3_600_000) + " horas")})}</span></div>;
}

const EMPTY_UNREAD={count:0,mention:false};

export function Chat(props: ChatProps) {
  const { accountId, channelId, nameOf } = props;
  const entry = useStore((s) => s.instances[accountId]?.messages[channelId]);
  useProfilesRevision();
  const me = useStore((s) => s.instances[accountId]?.user?.id ?? "");
  const connected = useStore((s) => s.instances[accountId]?.status === "ready");
  const items = entry?.items ?? EMPTY;
  const unread = useStore((s) => s.instances[accountId]?.unread[channelId] ?? EMPTY_UNREAD);
  const [draft, setDraft] = useState<ChatDraft>(() => readChatDraft(accountId, channelId));
  const [draftPersistenceFailed, setDraftPersistenceFailed] = useState(false);
  const [replyResolution, setReplyResolution] = useState<{ id: string; status: "checking" | "valid" | "unavailable"; message: Message | null } | null>(
    () => draft.replyToId ? { id: draft.replyToId, status: "checking", message: null } : null,
  );
  const [replyValidationAttempt, setReplyValidationAttempt] = useState(0);
  const [dragging, setDragging] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const virtualWindow=useRef<HTMLDivElement>(null);
  const [pinsOpen, setPinsOpen] = useState(false);
  const pinsButton=useRef<HTMLButtonElement>(null);
  const pinsSupported=useStore(s=>s.instances[accountId]?.instance?.messagePins===true);
  const readingIntent=useRef(false);
  // Space between the top of the scroll content and the virtual window (welcome, errors).
  const [scrollMargin,setScrollMargin]=useState(0);
  const virtualizer = useVirtualizer({ count: items.length, getScrollElement: () => scroller.current, estimateSize: () => 88, overscan: 12, scrollMargin, getItemKey: index => items[index]?.id ?? index, measureElement: element => element.getBoundingClientRect().height });
  // The view below owns every scroll correction; the virtualizer must not move scrollTop on its own.
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = () => false;
  /**
   * One scroll model for the whole history: either pinned to the newest message,
   * or anchored to the first visible row at a fixed distance from the top. After
   * every commit (new pages above or below, images growing, rows measured) the
   * anchor goes back to the same place before the browser paints, so loading
   * history never makes the conversation jump.
   */
  const view = useRef<{ pinned: boolean; anchor: ChatScrollAnchor | null; top: number; visit: string | null; ready: boolean }>({ pinned: true, anchor: null, top: 0, visit: null, ready: false });
  const entryRef = useRef(entry);
  entryRef.current = entry;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const chatRequests = useRequestOwner(JSON.stringify([accountId, channelId]));
  const navigation = useStore((s) => s.chatNavigation);
  const focus = useStore((s) =>
    s.messageFocus?.accountId === accountId && s.messageFocus.channelId === channelId ? s.messageFocus : null,
  );
  const messageLog = useRef<HTMLDivElement>(null);
  const changeDraft = (patch: Partial<Omit<ChatDraft, "updatedAt">>) => {
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    setDraft(next);
    setDraftPersistenceFailed(!writeChatDraft(accountId, channelId, next));
  };
  const localReply = draft.replyToId ? items.find((message) => message.id === draft.replyToId) ?? null : null;
  const replyTo = localReply ?? (replyResolution?.id === draft.replyToId && replyResolution.status === "valid" ? replyResolution.message : null);
  const replyValid = !draft.replyToId || !!localReply || (replyResolution?.id === draft.replyToId && replyResolution.status === "valid");
  const replyStatus = draft.replyToId && replyResolution?.id === draft.replyToId ? replyResolution.status : draft.replyToId ? "checking" : null;
  const setTop = (el: HTMLElement, value: number) => {
    el.scrollTop = value;
    view.current.top = el.scrollTop;
  };
  /** The reader moved: remember the first visible row, decide whether they follow the newest message. */
  const readerMoved = (el: HTMLElement) => {
    const state = view.current;
    state.top = el.scrollTop;
    const fromEnd = el.scrollHeight - el.scrollTop - el.clientHeight;
    state.pinned = fromEnd < 80 && !entryRef.current?.hasMoreAfter;
    const { top, bottom } = el.getBoundingClientRect();
    // Only a row actually on screen can be the anchor. After a long jump (scrollbar drag,
    // Home/End) the virtual window still holds the rows of the old position until the next
    // commit; anchoring to one of those would pull the reader back to where they left.
    const first = [...el.querySelectorAll<HTMLElement>(".virtual-message[data-row-id]")].find((row) => {
      const rect = row.getBoundingClientRect();
      return rect.bottom > top + 1 && rect.top < bottom;
    });
    if (!first) {
      state.anchor = null;
      return;
    }
    if (first.dataset.rowId) {
      state.anchor = { id: first.dataset.rowId, offset: first.getBoundingClientRect().top - top };
      if (state.pinned) clearChatAnchor(accountId, channelId);
      else writeChatAnchor(accountId, channelId, { messageId: state.anchor.id, offset: state.anchor.offset! });
    }
  };
  /** Loads the next page when the reader is close to an edge of what is loaded. */
  const pageNearEdges = (el: HTMLElement, towards: "both" | "older" | "newer" = "both") => {
    const current = entryRef.current;
    if (!current || current.loading || current.error || !view.current.ready) return;
    const edge = Math.max(400, el.clientHeight);
    if (towards !== "newer" && current.hasMore && el.scrollTop < edge) void loadMessages(accountId, channelId, true);
    else if (towards !== "older" && current.hasMoreAfter && el.scrollHeight - el.scrollTop - el.clientHeight < edge) void loadMessages(accountId, channelId, "newer");
  };
  /**
   * Runs after every commit, scroll and resize. Content that changed above the
   * reader is compensated through the anchor; scrolling the reader did since the
   * last call ("drift", e.g. wheel momentum while a page arrives) is kept on top.
   */
  const settle = () => {
    const el = scroller.current, state = view.current;
    if (!el || !state.ready) return;
    const drift = el.scrollTop - state.top;
    const moved = Math.abs(drift) > 1;
    if (state.pinned && drift > -1) {
      if (el.scrollHeight - el.clientHeight - el.scrollTop > 0.5) setTop(el, el.scrollHeight);
      else state.top = el.scrollTop;
      return;
    }
    const anchor = state.pinned ? null : state.anchor;
    const row = anchor && el.querySelector<HTMLElement>(`.virtual-message[data-row-id="${CSS.escape(anchor.id)}"]`);
    if (anchor && row) {
      const offset = anchor.offset ?? Math.max(0, (el.clientHeight - row.offsetHeight) / 2);
      if (anchor.offset === null && !moved) anchor.offset = offset;
      const target = row.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - offset + (moved ? drift : 0);
      if (Math.abs(target - el.scrollTop) > 0.5) setTop(el, target);
      else state.top = el.scrollTop;
    } else if (anchor && !moved) {
      const index = items.findIndex((message) => message.id === anchor.id);
      const start = index >= 0 ? virtualizer.measurementsCache[index]?.start : undefined;
      // Not drawn yet: go to its estimated place; the next commit draws it and corrects the rest.
      if (start !== undefined) { setTop(el, start - (anchor.offset ?? el.clientHeight / 3)); return; }
    }
    // The reader scrolled, or the anchored message left the window (deleted, evicted): start from what is on screen.
    if (moved || !row) {
      readerMoved(el);
      if (moved) pageNearEdges(el);
    }
  };

  useEffect(() => {
    const replyId = draft.replyToId;
    if (!replyId) { setReplyResolution(null); return; }
    const cached = items.find((message) => message.id === replyId);
    if (cached) { setReplyResolution({ id: replyId, status: "valid", message: cached }); return; }
    if (!entry || entry.loading) return;
    if (!connected) { setReplyResolution({ id: replyId, status: "unavailable", message: null }); return; }
    const controller = new AbortController();
    const signal = AbortSignal.any([chatRequests.signal, controller.signal]);
    setReplyResolution({ id: replyId, status: "checking", message: null });
    void (async () => {
      try {
        const page = await apiFor(accountId).get<Message[]>(`/channels/${encodeURIComponent(channelId)}/messages?around=${encodeURIComponent(replyId)}`, signal);
        if (signal.aborted || draft.replyToId !== replyId) return;
        const original = page.find((message) => message.id === replyId && message.channelId === channelId);
        if (original) setReplyResolution({ id: replyId, status: "valid", message: original });
        else {
          setReplyResolution(null);
          changeDraft({ replyToId: null });
          toast(translate("chat.8fb63d820c39"));
        }
      } catch (error) {
        if (signal.aborted || isCancellation(error) || draft.replyToId !== replyId) return;
        if (error instanceof RequestError && error.status === 404) {
          setReplyResolution(null);
          changeDraft({ replyToId: null });
          toast(translate("chat.8fb63d820c39"));
        } else setReplyResolution({ id: replyId, status: "unavailable", message: null });
      }
    })();
    return () => controller.abort();
  }, [accountId, channelId, draft.replyToId, entry, connected, items, replyValidationAttempt, chatRequests]);

  useEffect(() => () => flushChatState(), []);
  // A new visit ("return to latest", jump to a message) positions the history again.
  useLayoutEffect(()=>{
    readingIntent.current=false;
    view.current={pinned:!focus,anchor:null,top:scroller.current?.scrollTop??0,visit:null,ready:false};
  },[navigation]);

  // Opening position: a searched/pinned message centred, the saved reading place, the first unread, or the newest message.
  useLayoutEffect(()=>{
    const el=scroller.current,state=view.current;
    if(!el||!entry||entry.loading||entry.error||!items.length)return;
    const visit=JSON.stringify([navigation,focus?.messageId??null]);
    if(state.visit===visit)return;
    if(focus){
      if(!items.some(message=>message.id===focus.messageId))return;
      state.pinned=false;state.anchor={id:focus.messageId,offset:null};
    }else{
      const saved=readChatAnchor(accountId,channelId);
      const target=saved?.messageId??entry.initialPosition;
      if(target&&items.some(message=>message.id===target)){state.pinned=false;state.anchor={id:target,offset:saved?.offset??0};}
      else{if(saved)clearChatAnchor(accountId,channelId);state.pinned=true;state.anchor=null;}
    }
    state.visit=visit;state.ready=true;state.top=el.scrollTop;
    settle();
  },[navigation,focus,items,entry?.loading,entry?.error]);

  // After every commit: measure the space above the virtual window, then put the reader back in place.
  useLayoutEffect(()=>{
    const el=scroller.current,windowEl=virtualWindow.current;
    if(el&&windowEl){
      const margin=Math.round(windowEl.getBoundingClientRect().top-el.getBoundingClientRect().top+el.scrollTop);
      if(margin!==scrollMargin)setScrollMargin(margin);
    }
    settle();
  });

  // The viewport itself changes size (window, composer, reply bar): keep the same reading place.
  const settleRef = useRef(settle);
  settleRef.current = settle;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => settleRef.current());
    observer.observe(el);
    if (messageLog.current) observer.observe(messageLog.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    void loadMessages(accountId, channelId);
    void loadPinnedMessages(accountId, channelId);
  }, [accountId, channelId]);

  // A page that arrived while the reader still sits at its edge leads straight to the next one.
  useEffect(() => {
    const el = scroller.current;
    if (el && entry && !entry.loading && readingIntent.current) pageNearEdges(el);
  }, [entry?.loading, items.length]);

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    settle();
    if(event.nativeEvent.isTrusted)markVisibleRead();
  };

  const markVisibleRead=()=>{
    const el=scroller.current;if(!el||!readingIntent.current||!document.hasFocus()||document.querySelector(".dialog-overlay"))return;
    const viewport=el.getBoundingClientRect();
    const rows=[...(messageLog.current?.querySelectorAll<HTMLElement>("[data-message-id]")??[])].filter(row=>{const rect=row.getBoundingClientRect();return rect.bottom>viewport.top&&rect.top<viewport.bottom;});
    const id=rows.at(-1)?.dataset.messageId;if(id)void markChannelRead(accountId,channelId,id);
  };
  const startReading=()=>{readingIntent.current=true;requestAnimationFrame(markVisibleRead);};
  // At the very top (or bottom) the wheel no longer scrolls, so it asks for the next page itself.
  const onWheel=(event:WheelEvent<HTMLDivElement>)=>{
    startReading();
    const el=scroller.current;if(!el)return;
    if(event.deltaY<0)pageNearEdges(el,"older");else if(event.deltaY>0)pageNearEdges(el,"newer");
  };
  useEffect(()=>{
    const frame=requestAnimationFrame(markVisibleRead);
    window.addEventListener("focus",markVisibleRead);
    return()=>{cancelAnimationFrame(frame);window.removeEventListener("focus",markVisibleRead);};
  },[items,connected]);

  const byId = useMemo(() => new Map(items.map((m) => [m.id, m])), [items]);

  // "Edit my last message": the newest of mine that is loaded, brought into view and opened.
  const [editLast, setEditLast] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  useEffect(() => {
    if (!editLast || !entry || entry.loading || entry.hasMoreAfter) return;
    setEditLast(false);
    const last = items.findLast((m) => m.author.id === me && !m.integration && !!m.content && !isStickerMessage(m.content));
    if (!last) return;
    const el = scroller.current, row = el?.querySelector<HTMLElement>(`.virtual-message[data-row-id="${CSS.escape(last.id)}"]`);
    const box = el?.getBoundingClientRect(), place = row?.getBoundingClientRect();
    if (!box || !place || place.top < box.top || place.bottom > box.bottom + 1) {
      view.current.pinned = false;
      view.current.anchor = { id: last.id, offset: null };
    }
    setEditId(last.id);
  }, [editLast, entry, items, me]);

  const dropTarget = useRef<((files: FileList) => void) | null>(null);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (props.canAttach && e.dataTransfer.files.length) dropTarget.current?.(e.dataTransfer.files);
  };

  return (
    <section
      className="chat"
      onKeyDown={event=>{if(pinsOpen&&event.key==="Escape"){event.preventDefault();setPinsOpen(false);pinsButton.current?.focus();}}}
      onDragOver={(e) => {
        if (props.canAttach && e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={onDrop}
    >
      <header className="chat-header">
        {props.icon && <Icon name={props.icon} size={20} />}
        <h1 className="truncate">{props.title}</h1>
        {props.topic && <span className="chat-topic truncate">{props.topic}</span>}
        <span className="spacer" />
        <button ref={pinsButton} className={`icon-btn pin-summary${pinsOpen ? " on" : ""}${entry?.pins?.length ? " has-pins" : ""}`} aria-label={translate("chat.dd5705122a58")} aria-expanded={pinsOpen} title={translate("chat.dd5705122a58")} onClick={() => {if(!pinsSupported){toast(translate("chat.f752af7c401b"));return;}setPinsOpen(value=>!value);void loadPinnedMessages(accountId,channelId);}}><Icon name="pin" size={17} />{!!entry?.pins?.length && <span className="pins-count" aria-hidden="true">{entry.pins.length}</span>}</button>
        {props.headerExtra}
      </header>
      {pinsOpen && <div className="pins-panel" role="region" aria-label={translate("chat.dd5705122a58")}>
        <div className="pins-panel-title"><strong>{translate("chat.dd5705122a58")}</strong><button className="icon-btn tiny" aria-label={translate("chat.0f2cac634ffa")} onClick={()=>setPinsOpen(false)}><Icon name="x" size={15}/></button></div>
        {entry?.pinsLoading && <p role="status">{translate("chat.705ff05e88ed")}</p>}{entry?.pinsError && <p role="alert">{entry.pinsError} <button className="btn btn-ghost" onClick={()=>void loadPinnedMessages(accountId,channelId)}>{translate("common.b9e10688be01")}</button></p>}{!entry?.pinsLoading && !entry?.pinsError && !entry?.pins?.length ? <p className="muted small">{translate("chat.ccd83eb43bb7")}</p> : entry?.pins?.map(pin=><button className="pinned-message" key={pin.message.id} onClick={()=>{setPinsOpen(false);void jumpToMessage(accountId,channelId,pin.message.id,props.serverId??null).catch(error=>toast((error as Error).message));}}><span><strong>{personOf(pin.message.author).displayName}</strong><small>{new Date(pin.pinnedAt).toLocaleString(localizationPreferences().region,{hourCycle:localizationPreferences().hourCycle})}</small></span><span className="pinned-message-content">{previewText(pin.message.content, nameOf, props.channelOf) || translate("common.e186297c35aa")}</span></button>)}
        {entry?.pinsNextCursor&&<button className="btn btn-ghost" disabled={entry.pinsLoading} onClick={()=>void loadPinnedMessages(accountId,channelId,true)}>{translate("chat.d4d0696420fd")}</button>}
      </div>}
      {props.introduction}
      <ConnectionNotice accountId={accountId} />
      <RetentionNotice accountId={accountId} channelId={channelId} />
      <div className="messages" ref={scroller} onScroll={onScroll} tabIndex={0} onWheel={onWheel} onPointerDown={startReading} onKeyDown={startReading}>
        <div ref={messageLog} className="message-log">
          {entry && !entry.hasMore && (
            <div className="channel-start">
              <h2>{rich("common.57721d7e9cd7",{p0:(props.icon === "hash" ? `#${props.title}` : props.title)})}</h2>
              <p className="muted">{translate("chat.b5d86dab8396")}</p>
            </div>
          )}
          {entry?.loading &&
            (items.length === 0 ? (
              <ChatSkeleton />
            ) : (
              <div className="history-loading" role="status"><span>{translate("chat.d5818e7a4245")}</span></div>
            ))}
          {entry?.error && <div className="history-error" role="alert">
            <p>{entry.error}</p>
            <button className="btn btn-ghost" onClick={() => void loadMessages(accountId, channelId, items.length > 0)}>{translate("chat.7df4ee8299f8")}</button>
          </div>}
          <div ref={virtualWindow} className="message-window" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const i=virtualRow.index;
            const m=items[i]!;
            const prev = items[i - 1];
            const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
            const compact =
              !newDay &&
              !!prev &&
              !m.replyToId &&
              prev.author.id === m.author.id &&
              !m.integration && !prev.integration &&
              Date.parse(m.createdAt) - Date.parse(prev.createdAt) < GROUP_WINDOW_MS;
            return (
              <div key={m.id} data-index={i} data-row-id={m.id} ref={virtualizer.measureElement} className="virtual-message" style={{ transform: `translateY(${virtualRow.start-virtualizer.options.scrollMargin}px)` }}>
                {entry?.unreadBoundary && m.id > entry.unreadBoundary && (i===0 || items[i-1]!.id <= entry.unreadBoundary) && <div className="unread-divider" role="separator"><span>{translate("chat.6f263e8e0348")}</span></div>}
                {newDay && (
                  <div className="day-divider" role="separator">
                    <span>{formatDay(m.createdAt)}</span>
                  </div>
                )}
                <MessageRow
                  accountId={accountId}
                  message={m}
                  compact={compact}
                  me={me}
                  replyTo={m.replyToId ? byId.get(m.replyToId) : undefined}
                  nameOf={nameOf}
                  channelOf={props.channelOf}
                  canModerate={props.canModerate}
                  serverId={props.serverId}
                  canPin={pinsSupported && (props.canPin??props.canModerate)}
                  canReact={props.canSend}
                  highlighted={focus?.messageId===m.id}
                  editNow={editId===m.id}
                  onEditStarted={() => setEditId(null)}
                  onReply={(message) => { changeDraft({ replyToId: message.id }); setReplyResolution({ id: message.id, status: "valid", message }); }}
                />
              </div>
            );
          })}
          </div>
        </div>
      </div>
      {(focus || entry?.hasMoreAfter || unread.count>0) && (
        <button className="return-latest" onClick={() => returnToLatest(accountId, channelId)}>
          {focus ? translate("chat.d284ad0cf8d8") : unread.count?counted(unread.count,"counts.unread.one","counts.unread.other"):translate("common.ade822bf50f9")}
        </button>
      )}
      <Composer
        dropRef={dropTarget}
        accountId={accountId}
        serverId={props.serverId}
        channelId={channelId}
        placeholder={translate("chat.5b0d728f295a",{p0:(props.icon === "hash" ? "#" : ""),p1:(props.title)})}
        canSend={props.canSend}
        canAttach={props.canAttach}
        mentionables={props.mentionables}
        draft={draft}
        onDraftChange={changeDraft}
        replyTo={replyTo}
        replyToId={draft.replyToId}
        replyValid={replyValid}
        replyStatus={replyStatus}
        onClearReply={() => { changeDraft({ replyToId: null }); setReplyResolution(null); }}
        onEditLast={() => { if (entry?.hasMoreAfter) returnToLatest(accountId, channelId); setEditLast(true); }}
        onRetryReply={() => setReplyValidationAttempt((attempt) => attempt + 1)}
        draftPersistenceFailed={draftPersistenceFailed}
        onDiscard={() => {
          changeDraft({ text: "", replyToId: null, attachmentCount: 0 });
          setReplyResolution(null);
        }}
        nameOf={nameOf}
        channelOf={props.channelOf}
      />
      <TypingLine accountId={accountId} channelId={channelId} me={me} nameOf={nameOf} />
      {dragging && <div className="drop-overlay">{translate("chat.dc29e3aa63fe")}</div>}
    </section>
  );
}
