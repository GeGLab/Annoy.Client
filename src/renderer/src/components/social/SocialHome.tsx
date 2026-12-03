import { FriendsDashboard, PersonalHeading } from "../../features/redesign/LiveExperience.tsx";
import { useLocalization } from "../../lib/localization.ts";
import { useComposerAttach } from "../../lib/composer-attach.ts";
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from "react";
import { DmDraftPreviews, DmLinkPreviews, useSendWithoutPreviews } from "../../features/link-previews/LinkPreviews.tsx";
import { isStickerMessage, StickerMessage } from "../../features/expression/AnnoySticker.tsx";
import { t as translate } from "../../../../shared/localization/index.ts";
import { navigate } from "../../client.ts";
import { formatClock, formatDay, formatTime, previewText, renderContent } from "../../format.tsx";
import { setState, toast, useStore } from "../../store.ts";
import { ActivityStack } from "../../features/activity/ActivityCard.tsx";
import { GameInviteCard, sendGameInvite, useCurrentGame } from "../../features/game-invite.tsx";
import { startDirectCall } from "../../features/direct-calls.ts";
import { acceptFriend, addFriend, displayName, ensureProfiles, removeFriend, setFriendNickname } from "../../social/index.ts";
import { deleteDm, editDm, foldDmReactions, loadDmPins, loadThread, markDmRead, openAttachment, openDmWith, reactDm, removeDmPreviews, retryDm, sendDm, sendDmTyping, setStore, setDmPinned } from "../../social/dms.ts";
import { REACTION_SHORTCUTS, ReactionChips } from "../../features/expression/MessageReactions.tsx";
import { EmojiMenu } from "../../features/expression/MediaPicker.tsx";
import { cloudUser } from "../../social/profile.ts";
import { CLOUD_ACCOUNT, type CloudPresence, type CloudRelationship, type DmAttachment, type DmMessage } from "../../social/types.ts";
import { ResizablePanel } from "../layout/ResizablePanel.tsx";
import { UserPanel } from "../TopBar.tsx";
import { Button } from "../ui/button.tsx";
import { confirmAction, promptText } from "../ui/action-dialog.tsx";
import { Input } from "../ui/input.tsx";
import { Textarea } from "../ui/textarea.tsx";
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog.tsx";
import { Avatar, Icon } from "../ui.tsx";
import { WelcomeMain } from "../Home.tsx";
import { EditBox, focusComposer } from "../../features/messages/EditBox.tsx";
import { useCodeFiles } from "../../features/messages/use-code-files.ts";
import { useFieldHeight } from "../../features/messages/use-field-height.tsx";
import { useFormatting } from "../../features/messages/use-formatting.tsx";
import { isShortcut, shortcutOf } from "../../features/shortcuts/model.ts";
import { TextFile } from "../../features/messages/CodeBlock.tsx";
import { isTextFile } from "../../features/messages/code-files.ts";
import { ReplyPreview } from "../ReplyPreview.tsx";
import { PendingFile } from "../PendingFile.tsx";
import { TypingIndicator } from "../TypingIndicator.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../ui/dropdown-menu.tsx";
import { EntryContextMenu, type MenuEntry } from "../ui/entry-menu.tsx";
import { DmIntegrationsDialog, DmIntegrationRequests } from "../../features/integrations/DmIntegrations.tsx";
import { IntegrationIcon } from "../../features/integrations/Setup.tsx";
import { answerDmIntegration, controlText } from "../../features/integrations/dm.ts";
import type { DmLink } from "../../features/integrations/state.ts";
import { useDmLinks } from "../../features/integrations/dm-links.ts";
import { useCommandSuggestions } from "../../features/integrations/CommandSuggestions.tsx";
import { useDmCommandChoices } from "../../features/integrations/command-choices.ts";
import { fillSteamArgs } from "../../../../shared/integration-commands.ts";
import { ownSteam, steamOfAnnoy } from "../../features/integrations/steam-args.ts";

const ImageViewer = lazy(() => import("../ImageViewer.tsx"));

/**
 * Home of the Annoy account (TODO item 1): friends and DMs from the Annoy
 * cloud. Works with no server open; servers never see any of this.
 */

const isOnline = (p: CloudPresence | undefined) => !!p && p.status !== "offline";
const GROUP_WINDOW_MS = 7 * 60_000;
const EMPTY: DmMessage[] = [];
type DmReactions = { emoji: string; userIds: string[] }[];
const NO_REACTIONS: DmReactions = [];

function presenceLabel(p: CloudPresence | undefined): string {
  if (!p || p.status === "offline") return translate("social.offline");
  if (p.status === "idle") return translate("social.idle");
  if (p.status === "dnd") return translate("social.dnd");
  return translate("social.online");
}

function WhereLine({ presence }: { presence: CloudPresence | undefined }) {
  if (!presence?.where) return null;
  return (
    <small className="muted truncate">
      {presence.where.channel ? translate("social.whereChannel", { p0: presence.where.server, p1: presence.where.channel }) : translate("social.whereServer", { p0: presence.where.server })}
    </small>
  );
}

function FriendRow({ rel }: { rel: CloudRelationship }) {
  const presence = useStore((s) => s.social.presences[rel.user.id]);
  const game = useCurrentGame();
  const ready = useStore((s) => s.social.status === "ready");
  const user = cloudUser(rel.user);
  const online = isOnline(presence);
  const run = async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (error) {
      toast((error as Error).message);
    }
  };
  const message = async () => {
    try {
      const dm = await openDmWith(rel.user.id);
      navigate({ kind: "home", accountId: null, dmId: dm.id });
    } catch (error) {
      toast((error as Error).message);
    }
  };
  const friend = rel.status === "friend";
  const name = rel.nickname || user.displayName;
  // The whole row opens the conversation; its own buttons and links keep their action.
  const openFromRow = (event: MouseEvent<HTMLDivElement>) => {
    if (!friend || (event.target as HTMLElement).closest("button, a, input, [role='button'], [role='menu']")) return;
    void message();
  };
  const editNickname = async () => {
    const nickname = await promptText(translate("common.91e4e0317865"), rel.nickname ?? "");
    if (nickname !== null) await run(() => setFriendNickname(rel.user.id, nickname.trim().slice(0, 64) || null));
  };
  const unfriend = async () => {
    if (!(await confirmAction(translate("social.removeFriendConfirm", { p0: user.displayName })))) return;
    void run(() => removeFriend(rel.user.id));
  };
  // Everything about a friend, in one place: the ⋯ button and a right click open the same menu.
  // Unfriending sits last and apart, so it is never one stray click away.
  const entries: MenuEntry[] = friend ? [
    { kind: "item", id: "message", text: translate("social.message"), icon: "message", run: () => void message() },
    { kind: "item", id: "voice", text: translate("social.voiceCall", { p0: user.displayName }), icon: "phone", disabled: !ready || !online, run: () => void startDirectCall(CLOUD_ACCOUNT, rel.user.id, false) },
    { kind: "item", id: "video", text: translate("social.videoCall", { p0: user.displayName }), icon: "camera", disabled: !ready || !online, run: () => void startDirectCall(CLOUD_ACCOUNT, rel.user.id, true) },
    ...(game && online ? [{ kind: "item" as const, id: "invite", text: translate("invite.actionTo", { p0: user.displayName, p1: game.name }), icon: "play" as const, disabled: !ready, run: () => void sendGameInvite({ userId: rel.user.id }) }] : []),
    { kind: "separator" },
    // Private friend nickname: only you see it (not the server nickname).
    { kind: "item", id: "nickname", text: translate("social.editNickname", { p0: user.displayName }), icon: "edit", disabled: !ready, run: () => void editNickname() },
    { kind: "separator" },
    { kind: "item", id: "unfriend", text: translate("social.removeFriend"), icon: "trash", destructive: true, disabled: !ready, run: () => void unfriend() },
  ] : [];
  const row = (
    <div className={`friend${friend ? " friend-openable" : ""}`} onClick={openFromRow}>
      <Avatar user={user} size={36} presence={friend ? (presence?.status ?? "offline") : undefined} />
      <div className="friend-names">
        {friend ? (
          <button type="button" className="friend-name-link" aria-label={translate("social.messageTo", { p0: name })} title={translate("social.messageTo", { p0: name })} onClick={() => void message()}>
            <strong>{name}</strong>
          </button>
        ) : <strong>{name}</strong>}
        <span className="muted">
          {rel.status === "incoming" ? translate("social.incoming") : rel.status === "outgoing" ? translate("social.outgoing") : presenceLabel(presence)}
          {rel.user.username && <> · @{rel.user.username}</>}
        </span>
        {friend && <WhereLine presence={presence} />}
        {friend && presence && <ActivityStack activities={presence.activities} compact />}
      </div>
      <span className="spacer" />
      {friend && (
        <>
          {game && online && <button className="icon-btn" disabled={!ready} aria-label={translate("invite.actionTo", { p0: user.displayName, p1: game.name })} title={translate("invite.actionTo", { p0: user.displayName, p1: game.name })} onClick={() => void sendGameInvite({ userId: rel.user.id })}>
            <Icon name="play" />
          </button>}
          <button className="icon-btn" disabled={!ready || !online} aria-label={translate("social.voiceCall", { p0: user.displayName })} title={translate("social.voiceCall", { p0: user.displayName })} onClick={() => void startDirectCall(CLOUD_ACCOUNT, rel.user.id, false)}>
            <Icon name="phone" />
          </button>
          <button className="icon-btn" disabled={!ready || !online} aria-label={translate("social.videoCall", { p0: user.displayName })} title={translate("social.videoCall", { p0: user.displayName })} onClick={() => void startDirectCall(CLOUD_ACCOUNT, rel.user.id, true)}>
            <Icon name="camera" />
          </button>
          <button className="icon-btn" title={translate("social.message")} aria-label={translate("social.message")} onClick={() => void message()}>
            <Icon name="message" />
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="icon-btn friend-more" aria-label={translate("social.friendOptions", { p0: name })} title={translate("social.friendOptions", { p0: name })}>
                <Icon name="more" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" aria-label={translate("social.friendOptions", { p0: name })}>
              {entries.map((entry, index) => entry.kind === "separator" ? <DropdownMenuSeparator key={`separator-${index}`} />
                : entry.kind === "item" ? <DropdownMenuItem key={entry.id} destructive={entry.destructive} disabled={entry.disabled} onSelect={entry.run}>{entry.icon && <Icon name={entry.icon} />}{entry.text}</DropdownMenuItem>
                : null)}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
      {rel.status === "incoming" && (
        <button className="icon-btn ok" disabled={!ready} title={translate("social.accept")} aria-label={translate("social.accept")} onClick={() => void run(() => acceptFriend(rel.user.id))}>
          <Icon name="check" />
        </button>
      )}
      {!friend && (
        <button className="icon-btn danger" disabled={!ready} title={translate("social.cancelRequest")} aria-label={translate("social.cancelRequest")} onClick={() => void run(() => removeFriend(rel.user.id))}>
          <Icon name="x" />
        </button>
      )}
    </div>
  );
  return friend ? <EntryContextMenu label={translate("social.friendOptions", { p0: name })} entries={entries}>{row}</EntryContextMenu> : row;
}

type Tab = "online" | "all" | "pending" | "add";

function Friends({ initialTab = "online" }: { initialTab?: Tab }) {
  const rels = useStore((s) => s.social.relationships);
  const presences = useStore((s) => s.social.presences);
  const me = useStore((s) => s.social.me);
  const status = useStore((s) => s.social.status);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = rels.filter((r) => r.status !== "friend");
  const incoming = pending.filter((r) => r.status === "incoming").length;
  const list = tab === "online" ? rels.filter((r) => r.status === "friend" && isOnline(presences[r.user.id])) : tab === "all" ? rels.filter((r) => r.status === "friend") : pending;
  // Friends in a game first, like a "playing now" shelf; then the rest online, then offline.
  const playing = (r: CloudRelationship) => isOnline(presences[r.user.id]) && !!presences[r.user.id]?.activities?.some((a) => a.kind === "game");
  const sections = [
    { key: "playing", label: translate("invite.playingNow"), rels: list.filter(playing) },
    { key: "online", label: translate("social.online"), rels: list.filter((r) => !playing(r) && isOnline(presences[r.user.id])) },
    { key: "offline", label: translate("social.offline"), rels: list.filter((r) => !isOnline(presences[r.user.id])) },
  ];
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await addFriend(name);
      toast(translate("social.requestSent"));
      setName("");
    } catch (error) {
      toast((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="chat">
      <header className="chat-header">
        <Icon name="users" size={20} />
        <h1>{translate("social.friends")}</h1>

      </header>
      {status !== "ready" && <div className="connection-notice" role="status">{status === "connecting" ? translate("social.connecting") : translate("social.cloudOffline")}</div>}
      <div className="friends">
        <FriendsDashboard onAddFriend={() => setTab("add")}/>
        <div className="tabs inline live-friends-filters">
          {(["online", "all", "pending"] as const).map((t) => (
            <button key={t} className={tab === t ? "tab active" : "tab"} onClick={() => setTab(t)}>
              {t === "online" ? translate("social.online") : t === "all" ? translate("social.all") : translate("social.pending")}
              {t === "pending" && incoming > 0 && <span className="badge">{incoming}</span>}
            </button>
          ))}
          <button className={tab === "add" ? "tab tab-add active" : "tab tab-add"} onClick={() => setTab("add")}>
            {translate("social.addFriend")}
          </button>
        </div>
        {tab === "add" ? (
          <form className="add-friend" onSubmit={submit}>
            <h3>{translate("social.addFriend")}</h3>
            <p className="muted">{translate("social.addFriendHelp", { p0: me ? `@${me.username}` : "", p1: me?.id ?? "" })}</p>
            <div className="add-friend-row">
              <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={translate("social.addFriendPlaceholder")} />
              <button className="btn" disabled={busy || status !== "ready" || !name.trim()}>
                {translate("social.sendRequest")}
              </button>
            </div>
          </form>
        ) : list.length === 0 ? (
          <div className="friends-empty">
            <Icon name={tab === "pending" ? "check" : "users"} size={40} />
            <h2>{tab === "pending" ? translate("social.noPending") : tab === "online" ? translate("social.nobodyOnline") : translate("social.noFriends")}</h2>
            {tab !== "pending" && (
              <Button variant="secondary" onClick={() => setTab(tab === "online" ? "all" : "add")}>
                {tab === "online" ? translate("social.seeAll") : translate("social.addFriend")}
              </Button>
            )}
          </div>
        ) : tab === "pending" ? (
          list.map((r) => <FriendRow key={r.user.id} rel={r} />)
        ) : (
          sections.filter((section) => section.rels.length).map((section) => (
            <section className="friends-section" key={section.key} aria-label={section.label}>
              <h3 className="friends-section-title">{section.label} · {section.rels.length}</h3>
              {section.rels.map((r) => <FriendRow key={r.user.id} rel={r} />)}
            </section>
          ))
        )}
      </div>
    </section>
  );
}

function AttachmentView({ attachment }: { attachment: DmAttachment }) {
  const [url, setUrl] = useState<string | null>(null);
  const [zoom, setZoom] = useState(false);
  const [failed, setFailed] = useState(false);
  const image = attachment.type.startsWith("image/") && attachment.size <= 10 * 1024 * 1024;
  useEffect(() => {
    if (!image) return;
    let revoked = false, made: string | null = null;
    openAttachment(attachment)
      .then((blob) => {
        if (revoked) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      })
      .catch(() => setFailed(true));
    return () => {
      revoked = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [attachment.blobId, image]);
  const download = async () => {
    try {
      const blob = await openAttachment(attachment);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = attachment.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    } catch (error) {
      toast((error as Error).message);
    }
  };
  // Same as in server channels: the image opens in the viewer, not as a download.
  if (image && url) return <>
    <button type="button" className="attachment-image" aria-label={translate("chat.5ed9aabafd14", { p0: attachment.name })} onClick={() => setZoom(true)}>
      <img src={url} alt={attachment.name} decoding="async" />
      <span className="attachment-expand"><Icon name="maximize" size={16} /></span>
    </button>
    {zoom && <Suspense fallback={null}><ImageViewer images={[{ id: attachment.blobId, url, filename: attachment.name, size: attachment.size }]} initialIndex={0} onClose={() => setZoom(false)} /></Suspense>}
  </>;
  const card = (
    <button className="attachment-file" onClick={() => void download()}>
      <Icon name="file" size={18} />
      <span className="truncate">{attachment.name}</span>
      <small className="muted">{failed ? translate("social.fileGone") : `${Math.max(1, Math.round(attachment.size / 1024))} KB`}</small>
    </button>
  );
  return isTextFile(attachment.name, attachment.type, attachment.size)
    ? <TextFile id={attachment.blobId} name={attachment.name} size={attachment.size} keep load={() => openAttachment(attachment).then((blob) => blob.arrayBuffer())} onDownload={() => void download()}>{card}</TextFile>
    : card;
}

/** Memoized: typing in the composer must not draw the whole conversation again. Its props stay the same between keys. */
const DmRow = memo(function DmRow({ message, compact, me, nameOf, replyTo, onReply, integrationLink, reactions = NO_REACTIONS, editNow = false, onEditStarted }: { message: DmMessage; compact: boolean; me: string; nameOf: (id: string) => string | undefined; replyTo: DmMessage | undefined; onReply: (message: DmMessage) => void; integrationLink?: DmLink; reactions?: DmReactions; editNow?: boolean; onEditStarted?: () => void }) {
  useLocalization();
  const profile = useStore((s) => s.social.profiles[message.senderId]);
  const isPinned=useStore(s=>s.social.threads[message.conversationId]?.pins?.some(p=>p.message.id===message.id)??false);
  const connected=useStore(s=>s.social.status==="ready");
  const [pinning,setPinning]=useState(false);
  const pinningRef=useRef(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const stopEditing = () => { setEditing(false); focusComposer(); };
  // Asked for from the composer ("edit my last message").
  useEffect(() => {
    if (!editNow) return;
    setDraft(message.content);
    setEditing(true);
    onEditStarted?.();
  }, [editNow]);
  const own = message.senderId === me;
  const recipientId = useStore((s) => s.social.dms.find((d) => d.id === message.conversationId)?.recipientId);
  const meta = message.integration;
  const link = integrationLink;
  const [answering, setAnswering] = useState(false);
  const [reacting, setReacting] = useState(false);
  const reactable = connected && !message.state && !message.id.startsWith("~");
  const react = async (emoji: string) => {
    if (reacting || !reactable) return;
    setReacting(true);
    try {
      await reactDm(message, emoji, reactions.some((r) => r.emoji === emoji && r.userIds.includes(me)));
    } catch (error) {
      toast((error as Error).message);
    } finally {
      setReacting(false);
    }
  };
  if (meta && meta.op !== "reply") {
    const pending = meta.op === "request" && link?.status === "pending" && link.owner === message.senderId && !message.state;
    const canAnswer = pending && !own;
    const answer = async (accept: boolean) => {
      setAnswering(true);
      try { await answerDmIntegration(message.conversationId, meta.id, meta.name, accept); }
      catch (error) { toast((error as Error).message); }
      finally { setAnswering(false); }
    };
    return (
      <div data-message-id={message.id} className="message integration-event" role="note">
        <Icon name="cable" size={15} />
        <span>{controlText(meta, message.senderId)}</span>
        <time className="muted small" dateTime={message.createdAt} title={formatTime(message.createdAt)}>{formatClock(message.createdAt)}</time>
        {pending && own && <span>{translate("integrations.pending", { p0: (recipientId && nameOf(recipientId)) || translate("social.unknownUser") })}</span>}
        {canAnswer && (
          <span className="integration-event-actions">
            <Button size="sm" loading={answering} disabled={answering} onClick={() => void answer(true)}>{translate("integrations.accept")}</Button>
            <Button size="sm" variant="secondary" disabled={answering} onClick={() => void answer(false)}>{translate("integrations.decline")}</Button>
          </span>
        )}
      </div>
    );
  }
  const reply = meta?.op === "reply" ? meta : null;
  const save = async () => {
    const content = draft.trim();
    try {
      if (content && content !== message.content) await editDm(message, content);
      stopEditing();
    } catch (error) {
      toast((error as Error).message);
    }
  };
  return (
    <div data-message-id={message.id} className={`message${reply ? " integration-message" : ""}${compact ? " compact" : ""}${isPinned ? " is-pinned" : ""}${message.state ? ` message-${message.state}` : ""}`}>
      {message.replyTo && (
        <div className="reply-ref">
          <Icon name="reply" size={12} />
          {replyTo ? (
            <>
              <strong>{nameOf(replyTo.senderId)}</strong>
              <span className="truncate">{previewText(replyTo.content, nameOf)}</span>
            </>
          ) : (
            <span className="muted">{translate("social.replyMissing")}</span>
          )}
        </div>
      )}
      <div className="message-main">
        <time className="message-stamp" dateTime={message.createdAt} title={formatTime(message.createdAt)}>
          {formatClock(message.createdAt)}
        </time>
        <div className="message-body">
          {isPinned && <div className="message-pin-label"><Icon name="pin" size={14} /><span>{translate("chat.pinnedLabel")}</span></div>}
          {!compact && (
            <div className="message-head">
              {reply ? <IntegrationIcon integration={{ icon: reply.icon, name: reply.name }} size={22} /> : <Avatar user={cloudUser(profile, message.senderId)} size={22} />}
              <span className="message-author">{reply ? reply.name : nameOf(message.senderId)}</span>
              {reply && <span className="integration-tag">{translate("integrations.tag")}</span>}
            </div>
          )}
          {message.state === "undecryptable" ? (
            <div className="message-content muted">{translate("social.undecryptable")}</div>
          ) : editing ? (
            <EditBox value={draft} onChange={setDraft} onSave={() => void save()} onCancel={stopEditing} />
          ) : message.invite ? (
            <GameInviteCard message={message} mine={own} />
          ) : (
            message.content && (isStickerMessage(message.content) ? <StickerMessage content={message.content} /> : (
              <div className="message-content">
                {renderContent(message.content, nameOf, me)}
                {message.editedAt && <span className="edited">{translate("social.edited")}</span>}
              </div>
            ))
          )}
          {message.attachments.length > 0 && (
            <div className="attachments">
              {message.attachments.map((a) => (
                <AttachmentView key={a.blobId} attachment={a} />
              ))}
            </div>
          )}
          {!editing && <DmLinkPreviews message={message} onRemove={own ? () => void removeDmPreviews(message).catch((error) => toast((error as Error).message)) : undefined} />}
          <ReactionChips reactions={reactions} me={me} nameOf={nameOf} disabled={!reactable} busy={reacting} stickers={false} onToggle={(emoji) => void react(emoji)} />
          {message.state === "sending" && <small className="muted">{translate("social.sending")}</small>}
          {message.state === "failed" && (
            <small className="danger-text">
              {translate("social.failed")}{" "}
              <button className="link-btn" onClick={() => retryDm(message)}>
                {translate("social.retry")}
              </button>
            </small>
          )}
        </div>
      </div>
      {!editing && !message.state && (
        <div className="message-actions">
          {reactable && <>
            <div className="reaction-shortcuts" aria-label={translate("chat.d767e158a964")}>{REACTION_SHORTCUTS.map((emoji) => <button key={emoji} className="reaction-quick" aria-label={translate("chat.e113ea72ab1d", { p0: emoji })} aria-pressed={reactions.some((r) => r.emoji === emoji && r.userIds.includes(me))} title={translate("chat.e113ea72ab1d", { p0: emoji })} disabled={reacting} onClick={() => void react(emoji)}>{emoji}</button>)}</div>
            <EmojiMenu disabled={reacting} onSelect={(emoji) => void react(emoji)} />
            <span className="message-action-divider" aria-hidden="true" />
          </>}
          <button className={`icon-btn tiny message-pin-button${isPinned?" on":""}`} title={translate(isPinned?"chat.39b764469fcf":"chat.0cc3fad10ab0")} aria-label={translate(isPinned?"chat.39b764469fcf":"chat.0cc3fad10ab0")} aria-pressed={isPinned} disabled={pinning||!connected} onClick={async()=>{
            if(pinningRef.current)return;
            pinningRef.current=true;setPinning(true);
            try{await setDmPinned(message,!isPinned);}catch(error){toast((error as Error).message);}
            finally{pinningRef.current=false;setPinning(false);}
          }}><Icon name={isPinned ? "pinOff" : "pin"} size={16}/></button>
          <button className="icon-btn tiny" title={translate("social.reply")} aria-label={translate("social.reply")} onClick={() => onReply(message)}>
            <Icon name="reply" size={16} />
          </button>
          {own && !reply && (
            <button
              className="icon-btn tiny"
              title={translate("social.edit")}
              aria-label={translate("social.edit")}
              onClick={() => {
                setDraft(message.content);
                setEditing(true);
              }}
            >
              <Icon name="edit" size={16} />
            </button>
          )}
          {own && (
            <button
              className="icon-btn tiny danger"
              title={translate("social.delete")}
              aria-label={translate("social.delete")}
              onClick={async () => {
                if (await confirmAction(translate("social.deleteConfirm"))) deleteDm(message).catch((error) => toast((error as Error).message));
              }}
            >
              <Icon name="trash" size={16} />
            </button>
          )}
        </div>
      )}
    </div>
  );
});

function DmConversation({ dmId }: { dmId: string }) {
  const integrationLinks = useDmLinks(dmId);
  const conversation = useStore((s) => s.social.dms.find((d) => d.id === dmId));
  const thread = useStore((s) => s.social.threads[dmId]);
  const me = useStore((s) => s.social.me);
  const other = useStore((s) => (conversation ? s.social.profiles[conversation.recipientId] : undefined));
  const nickname = useStore((s) => s.social.relationships.find((r) => r.user.id === conversation?.recipientId)?.nickname);
  const presence = useStore((s) => (conversation ? s.social.presences[conversation.recipientId] : undefined));
  const typingUntil = useStore((s) => (conversation ? s.social.typing[conversation.recipientId] ?? 0 : 0));
  const [, setTypingTick] = useState(0);
  const typing = typingUntil > Date.now();
  // The typing state expires by time alone: redraw when it does, so the dots never linger.
  useEffect(() => {
    const left = typingUntil - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => setTypingTick((n) => n + 1), left + 50);
    return () => clearTimeout(timer);
  }, [typingUntil]);
  const ready = useStore((s) => s.social.status === "ready");
  const muted = useStore((s) => s.settings.mutedChannels.includes(`annoy:${dmId}`));
  const [text, setText] = useState("");
  const [previewsOff, setPreviewsOff] = useSendWithoutPreviews(text);
  const [files, setFiles] = useState<File[]>([]);
  useComposerAttach(ready ? (picked) => setFiles((current) => [...current, ...picked].slice(0, 10)) : null);
  const [replyTo, setReplyTo] = useState<DmMessage | null>(null);
  const [pinsOpen,setPinsOpen]=useState(false);
  const [integrationsOpen, setIntegrationsOpen] = useState(false);
  const [previewPin,setPreviewPin]=useState<string|null>(null);
  const pinsButton=useRef<HTMLButtonElement>(null);
  const preview=thread?.pins?.find(pin=>pin.message.id===previewPin)?.message;
  const fileInput = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const edge = useFieldHeight(input, text);
  const format = useFormatting(input);
  const shortcuts = useStore((s) => s.settings.shortcuts);
  const code = useCodeFiles({ text, setText, enabled: ready, room: 10 - files.length, addFiles: (added) => setFiles((current) => [...current, ...added].slice(0, 10)) });
  const commands = useDmCommandChoices(dmId, text.startsWith("/"));
  const slash = useCommandSuggestions(text, commands, setText, input);
  const scroller = useRef<HTMLDivElement>(null);
  const game = useCurrentGame();
  const items = thread?.items ?? EMPTY;
  const byId = useMemo(() => new Map(items.map((m) => [m.id, m])), [items]);
  // Reaction messages only feed the chips of the message they point at.
  const visible = useMemo(() => items.filter((m) => !m.reaction), [items]);
  const reactions = useMemo(() => foldDmReactions(items), [items]);
  const hasOlder = !!(thread?.hasMoreLocal || thread?.hasMoreRemote);

  useEffect(() => {
    void loadThread(dmId);
    markDmRead(dmId);
    if (conversation) void ensureProfiles([conversation.recipientId]).catch(() => undefined);
  }, [dmId, conversation?.recipientId]);

  /**
   * The conversation follows its newest message while the reader is at the end;
   * otherwise the first visible row keeps its place through older pages, edits
   * and images growing above it. Older pages load before the reader reaches the top.
   */
  const view = useRef<{ pinned: boolean; anchor: { id: string; offset: number } | null; top: number }>({ pinned: true, anchor: null, top: 0 });
  const setTop = (el: HTMLElement, value: number) => {
    el.scrollTop = value;
    view.current.top = el.scrollTop;
  };
  const loadOlderNearTop = (el: HTMLElement) => {
    if (el.scrollTop < Math.max(400, el.clientHeight)) void loadThread(dmId, true);
  };
  const readerMoved = (el: HTMLElement) => {
    const state = view.current;
    state.top = el.scrollTop;
    state.pinned = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    const top = el.getBoundingClientRect().top;
    const first = [...el.querySelectorAll<HTMLElement>("[data-row-id]")].find((row) => row.getBoundingClientRect().bottom > top + 1);
    state.anchor = first?.dataset.rowId ? { id: first.dataset.rowId, offset: first.getBoundingClientRect().top - top } : null;
  };
  const settle = () => {
    const el = scroller.current, state = view.current;
    if (!el) return;
    const drift = el.scrollTop - state.top;
    const moved = Math.abs(drift) > 1;
    if (state.pinned && drift > -1) {
      if (el.scrollHeight - el.clientHeight - el.scrollTop > 0.5) setTop(el, el.scrollHeight);
      else state.top = el.scrollTop;
      return;
    }
    const anchor = state.pinned ? null : state.anchor;
    const row = anchor && el.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(anchor.id)}"]`);
    if (anchor && row) {
      const target = row.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - anchor.offset + (moved ? drift : 0);
      if (Math.abs(target - el.scrollTop) > 0.5) setTop(el, target);
      else state.top = el.scrollTop;
    }
    if (moved || !row) {
      readerMoved(el);
      if (moved) loadOlderNearTop(el);
    }
  };
  const settleRef = useRef(settle);
  settleRef.current = settle;
  useLayoutEffect(() => {
    settle();
  });
  useLayoutEffect(() => {
    markDmRead(dmId);
  }, [items.length, dmId]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => settleRef.current());
    observer.observe(el);
    const log = el.querySelector(".message-log");
    if (log) observer.observe(log);
    return () => observer.disconnect();
  }, [!!conversation && !!me]);
  // A page that arrived while the reader still sits near the top leads straight to the next one.
  useEffect(() => {
    const el = scroller.current;
    if (el && !thread?.loadingOlder && !view.current.pinned && hasOlder) loadOlderNearTop(el);
  }, [thread?.loadingOlder, hasOlder]);

  const title = nickname || displayName(other) || translate("social.unknownUser");
  const myId = me?.id, myName = displayName(me), otherId = conversation?.recipientId;
  const nameOf = useCallback((id: string) => (id === myId ? myName : id === otherId ? title : undefined), [myId, myName, otherId, title]);

  const [editId, setEditId] = useState<string | null>(null);
  const editStarted = useCallback(() => setEditId(null), []);
  const editLast = () => {
    const last = visible.findLast((m) => m.senderId === myId && !m.state && !m.integration && !m.invite && !!m.content && !isStickerMessage(m.content));
    if (!last) return;
    scroller.current?.querySelector(`[data-row-id="${CSS.escape(last.clientId)}"]`)?.scrollIntoView({ block: "nearest" });
    setEditId(last.id);
  };

  // Kept between keys too: the draft lives in this component.
  const { language, region, hourCycle } = useLocalization();
  const rows = useMemo(() => visible.map((m, i) => {
    const prev = visible[i - 1];
    const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
    const compact = !newDay && !!prev && !m.replyTo && prev.senderId === m.senderId && !m.integration && !prev.integration && Date.parse(m.createdAt) - Date.parse(prev.createdAt) < GROUP_WINDOW_MS;
    return (
      <div key={m.clientId} data-row-id={m.clientId}>
        {newDay && (
          <div className="day-divider" role="separator">
            <span>{formatDay(m.createdAt)}</span>
          </div>
        )}
        <DmRow message={m} compact={compact} me={myId ?? ""} nameOf={nameOf} replyTo={m.replyTo ? byId.get(m.replyTo) : undefined} integrationLink={integrationLinks[m.integration?.id ?? ""]} reactions={reactions.get(m.id)} onReply={setReplyTo} editNow={editId === m.id} onEditStarted={editStarted} />
      </div>
    );
  }), [visible, byId, reactions, integrationLinks, nameOf, myId, language, region, hourCycle, editId]);

  if (!conversation || !me) return <div className="empty-main" />;
  const stored = conversation.store.mine || conversation.store.theirs;

  const send = async () => {
    // A long block still in the text becomes a file first: its name and format are chosen before sending.
    const rest = code.take(text, null);
    if (rest !== text) return setText(rest);
    let content = text.trim();
    if (!content && !files.length) return;
    // An integration that reads Steam profiles: "@name" is the other person's Steam (if they show it), nothing is mine.
    if (content.startsWith("/")) {
      const aliases: [string, string][] = [[`@${title}`, "<@other>"], ...(other?.username ? [[`@${other.username}`, "<@other>"] as [string, string]] : [])];
      try { content = await fillSteamArgs(content, commands, { own: ownSteam, mention: () => steamOfAnnoy(conversation.recipientId, title, "dm") }, aliases); }
      catch (error) { return void toast((error as Error).message); }
    }
    const picked = files, reply = replyTo?.id ?? null, withoutPreviews = previewsOff;
    setText("");
    setFiles([]);
    setReplyTo(null);
    await sendDm(dmId, content, picked, reply, { previewsOff: withoutPreviews });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || slash.onKeyDown(e) || format.onKeyDown(e)) return;
    if (isShortcut(e.nativeEvent, shortcuts, "editLast") && (!text || shortcutOf(shortcuts, "editLast") !== "ArrowUp")) {
      e.preventDefault();
      return editLast();
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };
  const toggleStore = async () => {
    const next = !conversation.store.mine;
    if (!next && conversation.store.theirs) toast(translate("social.storeStillOn", { p0: title }));
    else if (!(await confirmAction(next ? translate("social.storeOnConfirm") : translate("social.storeOffConfirm")))) return;
    setStore(dmId, next).catch((error) => toast((error as Error).message));
  };

  return (
    <section
      className="chat"
      onKeyDown={event=>{if(pinsOpen&&event.key==="Escape"){event.preventDefault();setPinsOpen(false);pinsButton.current?.focus();}}}
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) setFiles((f) => [...f, ...Array.from(e.dataTransfer.files)].slice(0, 10));
      }}
    >
      <header className="chat-header">
        <Avatar user={cloudUser(other, conversation.recipientId)} size={28} presence={presence?.status ?? "offline"} />
        <h1 className="truncate">{title}</h1>
        <span className="chat-topic truncate">{presenceLabel(presence)}</span>
        <span className="spacer" />
        <button ref={pinsButton} className={`icon-btn pin-summary${pinsOpen?" on":""}${thread?.pins?.length?" has-pins":""}`} aria-label={translate("chat.dd5705122a58")} title={translate("chat.dd5705122a58")} aria-expanded={pinsOpen} onClick={()=>{setPinsOpen(value=>!value);void loadDmPins(dmId);}}><Icon name="pin"/>{!!thread?.pins?.length&&<span className="pins-count" aria-hidden="true">{thread.pins.length}</span>}</button>
        <button className={`icon-btn${stored ? " on" : ""}`} aria-pressed={conversation.store.mine} title={stored ? translate("social.storeOnTitle") : translate("social.storeOffTitle")} aria-label={translate("social.store")} onClick={() => void toggleStore()}>
          <Icon name="save" />
        </button>
        <button className="icon-btn" disabled={!ready || !isOnline(presence)} aria-label={translate("social.voiceCall", { p0: title })} onClick={() => void startDirectCall(CLOUD_ACCOUNT, conversation.recipientId, false)}>
          <Icon name="phone" />
        </button>
        <button className="icon-btn" disabled={!ready || !isOnline(presence)} aria-label={translate("social.videoCall", { p0: title })} onClick={() => void startDirectCall(CLOUD_ACCOUNT, conversation.recipientId, true)}>
          <Icon name="camera" />
        </button>
        <button
          className="icon-btn"
          aria-label={muted ? translate("social.unmute") : translate("social.mute")}
          onClick={() =>
            setState((s) => {
              const key = `annoy:${dmId}`;
              s.settings.mutedChannels = s.settings.mutedChannels.includes(key) ? s.settings.mutedChannels.filter((k) => k !== key) : [...s.settings.mutedChannels, key];
            })
          }
        >
          <Icon name={muted ? "bellOff" : "bell"} />
        </button>
        {game && <Button size="sm" className="game-invite-action" disabled={!ready} onClick={() => void sendGameInvite({ conversationId: dmId })}>
          <Icon name="play" size={14} />{translate("invite.action")}
        </Button>}
      </header>
      <DmIntegrationRequests conversationId={dmId} me={me.id} otherName={title} ready={ready} />
      {pinsOpen&&<div className="pins-panel" role="region" aria-label={translate("chat.dd5705122a58")}>
        <div className="pins-panel-title"><strong>{translate("chat.dd5705122a58")}</strong><button className="icon-btn tiny" aria-label={translate("chat.0f2cac634ffa")} onClick={()=>setPinsOpen(false)}><Icon name="x" size={15}/></button></div>
        <p className="muted small">{translate("social.sharedPins")}</p>
        {thread?.pinsLoading&&<p role="status">{translate("chat.705ff05e88ed")}</p>}
        {thread?.pinsError&&<p role="alert">{thread.pinsError} <button className="btn btn-ghost" onClick={()=>void loadDmPins(dmId)}>{translate("common.b9e10688be01")}</button></p>}
        {!thread?.pinsLoading&&!thread?.pinsError&&!thread?.pins?.length&&<p className="muted small">{translate("chat.ccd83eb43bb7")}</p>}
        {thread?.pins?.map(pin=><button className="pinned-message" key={pin.message.id} onClick={()=>{
          const row=scroller.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(pin.message.id)}"]`);
          setPinsOpen(false);
          if(row){row.scrollIntoView({block:"center"});row.tabIndex=-1;row.focus({preventScroll:true});}
          else setPreviewPin(pin.message.id);
        }}><span><strong>{nameOf(pin.message.senderId)}</strong><small>{formatTime(pin.pinnedAt)}</small></span><span className="pinned-message-content">{pin.message.state==="undecryptable"?translate("social.undecryptable"):previewText(pin.message.content,nameOf)||translate("common.e186297c35aa")}</span></button>)}
      </div>}
      <Dialog open={!!preview} onOpenChange={open=>{if(!open)setPreviewPin(null);}}><DialogContent aria-describedby={undefined}><DialogTitle>{translate("chat.dd5705122a58")}</DialogTitle>{preview&&<DmRow message={preview} compact={false} me={me.id} nameOf={nameOf} replyTo={preview.replyTo?byId.get(preview.replyTo):undefined} integrationLink={integrationLinks[preview.integration?.id ?? ""]} reactions={reactions.get(preview.id)} onReply={()=>{setReplyTo(preview);setPreviewPin(null);}}/>}</DialogContent></Dialog>
      <div
        className="messages"
        ref={scroller}
        onScroll={() => settle()}
        onWheel={(event) => {
          const el = scroller.current;
          // At the very top the wheel no longer scrolls, so it asks for the older page itself.
          if (el && event.deltaY < 0) loadOlderNearTop(el);
        }}
      >
        <div className="message-log">
          {thread?.loadingOlder && <div className="history-loading" role="status"><span>{translate("chat.d5818e7a4245")}</span></div>}
          {thread?.loaded && !hasOlder && (
            <div className="channel-start">
              <h2>{title}</h2>
            </div>
          )}
          {rows}
        </div>
      </div>
      {replyTo && <ReplyPreview author={nameOf(replyTo.senderId) ?? ""} content={replyTo.content} attachmentNames={replyTo.attachments.map(file => file.name)} nameOf={nameOf} onCancel={() => setReplyTo(null)} />}
      {files.length > 0 && (
        <div className="pending-files">
          {files.map((f, i) => (
            <PendingFile key={`${f.name}-${f.lastModified}-${i}`} file={f} disabled={false}
              onRemove={() => setFiles((current) => current.filter((_, j) => j !== i))}
              onReplace={(next) => setFiles((current) => current.map((old, j) => (j === i ? next : old)))}
              onText={() => { if (code.backToText(f)) setFiles((current) => current.filter((_, j) => j !== i)); }} />
          ))}
        </div>
      )}
      <div className="composer-wrap dm-composer-wrap">
      {slash.menu}
      <DmDraftPreviews text={text} off={previewsOff} onOff={() => setPreviewsOff(true)} />
      <div className="composer">
        {edge}
        {format.bar}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="icon-btn" disabled={!ready} title={translate("social.attach")} aria-label={translate("social.attach")}>
              <Icon name="plus" size={20} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top">
            <DropdownMenuItem onSelect={() => setIntegrationsOpen(true)}><Icon name="cable" />{translate("integrations.addMenu")}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => fileInput.current?.click()}><Icon name="paperclip" />{translate("integrations.attachMenu")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {integrationsOpen && <DmIntegrationsDialog conversationId={dmId} me={me.id} otherName={title} onClose={() => setIntegrationsOpen(false)} />}
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) setFiles((f) => [...f, ...Array.from(e.target.files!)].slice(0, 10));
            e.target.value = "";
          }}
        />
        <Textarea
          {...slash.inputProps}
          ref={input}
          rows={1}
          value={text}
          maxLength={4000}
          aria-label={translate("social.messageTo", { p0: title })}
          placeholder={ready ? translate("social.messageTo", { p0: title }) : translate("social.connecting")}
          onChange={(e) => {
            setText(code.take(e.target.value, e.target.selectionStart));
            if (e.target.value) sendDmTyping(conversation.recipientId);
          }}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            const pasted = Array.from(e.clipboardData.files);
            if (pasted.length) setFiles((f) => [...f, ...pasted].slice(0, 10));
            else code.onPaste(e);
          }}
          onSelect={(e) => { format.onSelect(e); code.onSelect(e); }}
          onBlur={() => { slash.inputProps.onBlur(); format.onBlur(); }}
        />
        <Button variant="ghost" size="icon" className="composer-send" disabled={!text.trim() && !files.length} onClick={() => void send()} aria-label={translate("social.send")}>
          <Icon name="send" size={19} />
        </Button>
      </div>
      </div>
      <div className="typing-line" aria-live="polite">{typing ? <TypingIndicator text={translate("social.typing", { p0: title })} /> : null}</div>
    </section>
  );
}

export function SocialHome({ dmId }: { dmId: string | null }) {
  const dms = useStore((s) => s.social.dms);
  const profiles = useStore((s) => s.social.profiles);
  const presences = useStore((s) => s.social.presences);
  const unread = useStore((s) => s.social.unread);
  const rels = useStore((s) => s.social.relationships);
  const incoming = rels.filter((r) => r.status === "incoming").length;
  const hasServers = useStore((s) => s.accounts.length > 0);
  const [friendsOpened, setFriendsOpened] = useState(false);
  // First run: no friend, conversation or server yet. The welcome stays, with "Adicionar amigo".
  const firstRun = !friendsOpened && !rels.length && !dms.length && !hasServers;
  useEffect(() => {
    const missing = dms.map((d) => d.recipientId).filter((id) => !profiles[id]);
    if (missing.length) void ensureProfiles(missing).catch(() => undefined);
  }, [dms]);
  const current = dmId && dms.some((d) => d.id === dmId) ? dmId : null;
  return (
    <div className="server-view">
      <ResizablePanel panel="channels">
        <PersonalHeading/>
        <header className="channels-header static">
          <span className="truncate">{translate("social.homeTitle")}</span>
          <Icon name="message" size={18} />
        </header>
        <ul className="channel-scroll">
          <li>
            <div className={`channel${!current ? " active" : ""}`} onClick={() => { setFriendsOpened(true); navigate({ kind: "home", accountId: null, dmId: null }); }}>
              <Icon name="users" size={18} />
              <span className="channel-name">{translate("social.friends")}</span>
              {incoming > 0 && <span className="badge">{incoming}</span>}
            </div>
          </li>
          <li className="section-label padded">{translate("social.dms")}</li>
          {dms.map((d) => {
            const p = profiles[d.recipientId];
            const nick = rels.find((r) => r.user.id === d.recipientId)?.nickname;
            const n = unread[d.id];
            return (
              <li key={d.id}>
                <div className={`channel dm${current === d.id ? " active" : ""}${n ? " unread" : ""}`} onClick={() => navigate({ kind: "home", accountId: null, dmId: d.id })}>
                  <Avatar user={cloudUser(p, d.recipientId)} size={28} presence={presences[d.recipientId]?.status ?? "offline"} />
                  <span className="channel-name">{nick || displayName(p) || translate("social.unknownUser")}</span>
                  {n ? <span className="badge">{n}</span> : null}
                </div>
              </li>
            );
          })}
          {dms.length === 0 && <li className="muted padded small">{translate("social.noDms")}</li>}
        </ul>
        <UserPanel />
      </ResizablePanel>
      {current ? <DmConversation key={current} dmId={current} /> : firstRun ? <WelcomeMain onAddFriend={() => setFriendsOpened(true)} /> : <Friends initialTab={friendsOpened && !rels.length ? "add" : "online"} />}
    </div>
  );
}
