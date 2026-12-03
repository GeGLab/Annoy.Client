import { has, Permission, TORRENT_LIMITS, TORRENT_PRIVATE, type Channel, type ServerState, type Torrent, type TorrentFile, type TorrentFilePage, type TorrentPage } from "@annoy/protocol";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import { number, t as translate } from "../../../../shared/localization/index.ts";
import { isCancellation } from "../../../../shared/requests.ts";
import { RequestError } from "../../api.ts";
import { apiFor } from "../../client.ts";
import { formatDay, formatSize } from "../../format.tsx";
import { displayNameOf } from "../../perms.ts";
import { personOf } from "../../social/profiles.ts";
import { setState, toast, useStore } from "../../store.ts";
import { act, Field, Icon, Modal } from "../../components/ui.tsx";
import { confirmAction } from "../../components/ui/action-dialog.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Select } from "../../components/ui/select.tsx";
import { Textarea } from "../../components/ui/textarea.tsx";
import { useRequestOwner } from "../../lib/use-request-owner.ts";
import { TorrentDownloadAction, TorrentDownloadMark } from "../torrents/TorrentDownload.tsx";
import { onRoomEvent } from "./events.ts";
import { ReportDialog } from "../reports/ReportDialog.tsx";

type Sort = "recent" | "name" | "size" | "seeders";
const PAGE = 50;
const count = (value: number | null) => (value === null ? "–" : number(value));
const isTorrentFile = (file: File) => /\.torrent$/i.test(file.name) || file.type === "application/x-bittorrent";

/** Dialogs before a passkey becomes visible to the room (decided 2026-12-03: two of them). */
async function confirmPrivate(): Promise<boolean> {
  return (await confirmAction(translate("torrents.privateBody"), { title: translate("torrents.privateTitle"), confirmLabel: translate("torrents.privateContinue") }))
    && confirmAction(translate("torrents.privateAgainBody"), { title: translate("torrents.privateAgainTitle"), confirmLabel: translate("torrents.privatePublish") });
}

function AddTorrent({ accountId, channelId, initial, onClose, onAdded }: { accountId: string; channelId: string; initial: File | null; onClose: () => void; onAdded: (torrent: Torrent) => void }) {
  const [magnet, setMagnet] = useState("");
  const [file, setFile] = useState<File | null>(initial);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || (!file && !magnet.trim())) return;
    setBusy(true);
    setError(null);
    const send = (confirmed: boolean) => apiFor(accountId).addTorrent<Torrent>(channelId, { file, magnet: magnet.trim(), description, confirmPrivate: confirmed });
    try {
      let added: Torrent;
      try {
        added = await send(false);
      } catch (e) {
        if (!(e instanceof RequestError) || e.code !== TORRENT_PRIVATE) throw e;
        if (!(await confirmPrivate())) return;
        added = await send(true);
      }
      onAdded(added);
    } catch (e) {
      if (!isCancellation(e)) setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={translate("torrents.add")} onClose={onClose} busy={busy}>
      <form className="form" onSubmit={(event) => void submit(event)}>
        <div className="field">
          <span className="field-label" id="torrent-source">{translate("torrents.source")}</span>
          <div className="torrent-source">
            {file ? <span className="torrent-file truncate">{file.name}</span> : <Input autoFocus aria-labelledby="torrent-source" value={magnet} maxLength={TORRENT_LIMITS.magnetMax} placeholder="magnet:?xt=…" onChange={(event) => setMagnet(event.target.value)} />}
            <button type="button" className="icon-btn" aria-label={file ? translate("torrents.removeFile") : translate("torrents.chooseFile")} title={file ? translate("torrents.removeFile") : translate("torrents.chooseFile")} onClick={() => (file ? setFile(null) : picker.current?.click())}><Icon name={file ? "x" : "upload"} /></button>
            <input ref={picker} type="file" accept=".torrent,application/x-bittorrent" hidden onChange={(event) => { setFile(event.target.files?.[0] ?? null); event.target.value = ""; }} />
          </div>
        </div>
        <Field label={translate("torrents.description")}>
          <Textarea rows={3} value={description} maxLength={TORRENT_LIMITS.descriptionMax} onChange={(event) => setDescription(event.target.value)} />
        </Field>
        {error && <p className="error small" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>{translate("common.bb9dbb406dcb")}</button>
          <button className="btn" disabled={busy || (!file && !magnet.trim())}>{translate("torrents.add")}</button>
        </div>
      </form>
    </Modal>
  );
}

function Copyable({ label, value }: { label: string; value: string | null }) {
  return (
    <div><dt>{label}</dt><dd>{value ? <><code>{value}</code><button type="button" className="icon-btn tiny" aria-label={`${translate("torrents.copy")} ${label}`} title={translate("torrents.copy")} onClick={() => void navigator.clipboard.writeText(value).then(() => toast(translate("torrents.copied")))}><Icon name="copy" size={14} /></button></> : "–"}</dd></div>
  );
}

function Details({ accountId, torrent, canDelete, onReport }: { accountId: string; torrent: Torrent; canDelete: boolean; onReport?: () => void }) {
  const [files, setFiles] = useState<TorrentFile[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const requests = useRequestOwner(JSON.stringify([accountId, torrent.id, "torrent-files"]));
  const path = `/channels/${torrent.channelId}/torrents/${torrent.id}`;
  const load = useCallback(async (offset: number) => {
    setFailed(false);
    try {
      const page = await apiFor(accountId).get<TorrentFilePage>(`${path}/files?offset=${offset}`, requests.signal);
      setFiles((list) => (offset ? [...list, ...page.files] : page.files));
      setNext(page.nextOffset);
    } catch (e) {
      if (!isCancellation(e)) setFailed(true);
    }
  }, [accountId, path, requests]);
  useEffect(() => { if (torrent.metadata === "ready") void load(0); }, [torrent.metadata, load]);
  const open = async () => {
    if (!window.annoy) { location.href = torrent.magnet; return; }
    if (!(await window.annoy.openMagnet(torrent.magnet))) toast(translate("torrents.noProgram"));
  };
  const remove = async () => {
    if (await confirmAction(translate("torrents.deleteConfirm", { p0: torrent.name }), { title: translate("torrents.delete"), confirmLabel: translate("torrents.delete") })) void act(apiFor(accountId).del(path));
  };
  return (
    <div className="torrent-details">
      {torrent.hidden && <p className="report-hidden-note"><Icon name="eyeOff" size={14} />{translate("reports.hiddenHint")}</p>}
      {torrent.description && <p className="torrent-description">{torrent.description}</p>}
      <div className="torrent-actions">
        <TorrentDownloadAction accountId={accountId} torrent={torrent} />
        <button type="button" className={`btn btn-small${window.annoy?.torrents ? " btn-ghost" : ""}`} onClick={() => void open()}><Icon name="magnet" size={15} /> {translate("torrents.openMagnet")}</button>
        <button type="button" className="btn btn-small btn-ghost" onClick={() => void navigator.clipboard.writeText(torrent.magnet).then(() => toast(translate("torrents.copied")))}><Icon name="copy" size={15} /> {translate("torrents.copyMagnet")}</button>
        {torrent.hasFile && <button type="button" className="btn btn-small btn-ghost" onClick={() => void act(apiFor(accountId).saveTorrent(path, `${torrent.name}.torrent`))}><Icon name="download" size={15} /> {translate("torrents.download")}</button>}
        {onReport && <button type="button" className="btn btn-small btn-ghost" onClick={onReport}><Icon name="flag" size={15} /> {translate("reports.action")}</button>}
        {canDelete && <button type="button" className="btn btn-small btn-ghost danger-text" onClick={() => void remove()}><Icon name="trash" size={15} /> {translate("torrents.delete")}</button>}
      </div>
      <dl>
        <Copyable label="Hash v1" value={torrent.infoHash} />
        <Copyable label="Hash v2" value={torrent.infoHashV2} />
        {torrent.pieceLength !== null && <div><dt>{translate("torrents.pieces")}</dt><dd>{formatSize(torrent.pieceLength)} × {count(torrent.pieceCount)}</dd></div>}
        {(torrent.createdAt || torrent.createdBy) && <div><dt>{translate("torrents.created")}</dt><dd>{[torrent.createdAt && formatDay(torrent.createdAt), torrent.createdBy].filter(Boolean).join(" · ")}</dd></div>}
        {torrent.comment && <div><dt>{translate("torrents.comment")}</dt><dd>{torrent.comment}</dd></div>}
        {torrent.private && <div><dt>{translate("torrents.private")}</dt><dd><Icon name="lock" size={14} /></dd></div>}
        {torrent.completed !== null && <div><dt>{translate("torrents.completed")}</dt><dd>{count(torrent.completed)}</dd></div>}
        {torrent.checkedAt && <div><dt>{translate("torrents.checked")}</dt><dd>{formatDay(torrent.checkedAt)}</dd></div>}
        <div><dt>Trackers ({torrent.trackers.length})</dt><dd><ul>{torrent.trackers.map((tracker) => <li key={tracker}><code>{tracker}</code></li>)}</ul></dd></div>
      </dl>
      {torrent.metadata === "ready" ? (
        <section className="torrent-files" aria-label={translate("torrents.files", { p0: count(torrent.fileCount) })}>
          <h3>{translate("torrents.files", { p0: count(torrent.fileCount) })}</h3>
          <ul>{files.map((file, index) => <li key={index}><span>{file.path}</span><span className="muted">{formatSize(file.size)}</span></li>)}</ul>
          {failed && <button type="button" className="btn btn-small btn-ghost" onClick={() => void load(files.length)}>{translate("common.6bb3150b9757")}</button>}
          {next !== null && !failed && <button type="button" className="btn btn-small btn-ghost" onClick={() => void load(next)}>{translate("torrents.more", { p0: number((torrent.fileCount ?? files.length) - files.length) })}</button>}
        </section>
      ) : <p className="muted small" role="status">{translate(torrent.metadata === "pending" ? "torrents.pending" : "torrents.missing")}</p>}
    </div>
  );
}

/** A torrent room: members share .torrent files and magnet links; the server reads what they describe. */
export function TorrentsView({ accountId, state, channel, perms }: { accountId: string; state: ServerState; channel: Channel; perms: number }) {
  const me = useStore((s) => s.instances[accountId]?.user?.id ?? "");
  const view = useStore((s) => s.settings.torrentView);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("recent");
  const [page, setPage] = useState<TorrentPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ file: File | null } | null>(null);
  const [dragging, setDragging] = useState(false);
  const loaded = useRef(PAGE);
  const request = useRef<AbortController | null>(null);
  const requests = useRequestOwner(JSON.stringify([accountId, channel.id, "torrents"]));
  const canAdd = has(perms, Permission.ADD_TORRENTS);
  const isAdmin = has(perms, Permission.ADMINISTRATOR);
  const canReport = useStore((s) => s.instances[accountId]?.instance?.contentReports === true);
  const [reporting, setReporting] = useState<Torrent | null>(null);
  const hiddenMark = (t: Torrent) => t.hidden && <span className="report-hidden" title={translate("reports.hiddenHint")}><Icon name="eyeOff" size={13} />{translate("reports.hidden")}</span>;
  const names = useMemo(() => new Map(state.members.map((m) => [m.user.id, displayNameOf(m)])), [state.members]);
  const authorOf = (t: Torrent) => (t.author ? names.get(t.author.id) ?? personOf(t.author).displayName : "–");

  /** Reads again everything on screen, so an update never throws the person back to the first page. */
  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const signal = AbortSignal.any([controller.signal, requests.signal]);
    try {
      const torrents: Torrent[] = [];
      let offset: number | null = 0, total = 0;
      while (offset !== null && torrents.length < loaded.current) {
        const search = new URLSearchParams({ limit: String(PAGE), offset: String(offset), q: query.trim(), sort });
        const next: TorrentPage = await apiFor(accountId).get<TorrentPage>(`/channels/${channel.id}/torrents?${search}`, signal);
        torrents.push(...next.torrents);
        offset = next.nextOffset;
        total = next.total;
      }
      if (signal.aborted) return;
      setPage({ torrents, nextOffset: offset, total });
      setError(null);
    } catch (e) {
      if (!signal.aborted && !isCancellation(e)) setError((e as Error).message);
    }
  }, [accountId, channel.id, query, sort, requests]);

  useEffect(() => {
    loaded.current = PAGE;
    const timer = setTimeout(() => void load(), query.trim() ? 220 : 0);
    return () => { clearTimeout(timer); request.current?.abort(); };
  }, [load, query]);
  useEffect(() => onRoomEvent(accountId, channel.id, (event) => { if (event.t === "TORRENTS_UPDATE") void load(); }), [accountId, channel.id, load]);

  const torrents = page?.torrents ?? [];
  const shown = torrents.find((t) => t.id === selected) ?? (view === "panel" ? torrents[0] : undefined);
  const details = (t: Torrent) => <Details key={t.id} accountId={accountId} torrent={t} canDelete={isAdmin || t.author?.id === me} onReport={canReport ? () => setReporting(t) : undefined} />;
  const numbers = (t: Torrent) => <span className="torrent-numbers"><span className="torrent-seeders" title={translate("torrents.seeders")}><Icon name="up" size={13} />{count(t.seeders)}</span><span title={translate("torrents.leechers")}><Icon name="down" size={13} />{count(t.leechers)}</span></span>;
  const more = page && page.nextOffset !== null && (
    <button type="button" className="btn btn-ghost files-more" onClick={() => { loaded.current = torrents.length + PAGE; void load(); }}>{translate("torrents.more", { p0: number(page.total - torrents.length) })}</button>
  );
  const setView = (next: "table" | "panel") => setState((s) => { s.settings.torrentView = next; });
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const file = [...event.dataTransfer.files].find(isTorrentFile);
    if (file && canAdd) setAdding({ file });
  };

  return (
    <section
      className={`chat torrents-room${dragging ? " dragging" : ""}`}
      onDragOver={(event) => { if (canAdd && !adding && event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={drop}
    >
      <header className="chat-header"><Icon name="magnet" size={20} /><h1 className="truncate">{channel.name}</h1><span className="chat-topic">{channel.topic}</span></header>
      <div className="files-toolbar">
        <label className="files-search"><Icon name="search" size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={translate("torrents.search")} aria-label={translate("torrents.search")} /></label>
        <Select className="files-sort" value={sort} onChange={(event) => setSort(event.target.value as Sort)} aria-label={translate("common.39f93451ee48")}>
          <option value="recent">{translate("torrents.recent")}</option>
          <option value="name">{translate("common.5086900635fe")}</option>
          <option value="size">{translate("common.21bed0eaf1e5")}</option>
          <option value="seeders">{translate("torrents.seeders")}</option>
        </Select>
        <div className="torrent-views" role="group" aria-label={translate("torrents.view")}>
          <button type="button" className={`icon-btn${view === "table" ? " active" : ""}`} aria-pressed={view === "table"} aria-label={translate("torrents.viewTable")} title={translate("torrents.viewTable")} onClick={() => setView("table")}><Icon name="list" /></button>
          <button type="button" className={`icon-btn${view === "panel" ? " active" : ""}`} aria-pressed={view === "panel"} aria-label={translate("torrents.viewPanel")} title={translate("torrents.viewPanel")} onClick={() => setView("panel")}><Icon name="panelRight" /></button>
        </div>
        {canAdd && <button type="button" className="btn" onClick={() => setAdding({ file: null })}><Icon name="plus" size={16} /> {translate("torrents.add")}</button>}
      </div>

      {error && !page ? (
        <div className="files-load-error" role="alert"><Icon name="wifiOff" size={22} /><span>{error}</span><button type="button" className="btn btn-ghost" onClick={() => void load()}>{translate("common.6bb3150b9757")}</button></div>
      ) : !page ? (
        <div className="files-loading" role="status"><span /><span /><span /><span /></div>
      ) : !torrents.length ? (
        <div className="files-empty"><Icon name="magnet" size={40} /><h2>{translate(query.trim() ? "common.ec58f70ee770" : "torrents.empty")}</h2></div>
      ) : view === "table" ? (
        <div className="torrents-scroll">
          <table className="torrents-table">
            <thead><tr><th>{translate("common.5086900635fe")}</th><th className="num">{translate("common.21bed0eaf1e5")}</th><th className="num">{translate("torrents.seeders")}</th><th className="num">{translate("torrents.leechers")}</th><th className="by">{translate("torrents.by")}</th></tr></thead>
            <tbody>
              {torrents.map((t) => {
                const open = shown?.id === t.id;
                return (
                  <Fragment key={t.id}>
                    <tr className={open ? "open" : undefined} onClick={() => setSelected(open ? null : t.id)}>
                      <td><button type="button" className="torrent-name" aria-expanded={open}><Icon name={open ? "chevron" : "right"} size={15} /><span className="truncate" title={t.name}>{t.name}</span>{hiddenMark(t)}<TorrentDownloadMark infoHash={t.infoHash} /></button></td>
                      <td className="num">{t.size === null ? "–" : formatSize(t.size)}</td><td className="num torrent-seeders">{count(t.seeders)}</td><td className="num">{count(t.leechers)}</td><td className="by truncate">{authorOf(t)}</td>
                    </tr>
                    {open && <tr className="torrent-open"><td colSpan={5}>{details(t)}</td></tr>}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          {more}
        </div>
      ) : (
        <div className="torrents-panel">
          <div className="torrents-list">
            {torrents.map((t) => (
              <button type="button" key={t.id} className={`torrent-item${shown?.id === t.id ? " active" : ""}`} aria-current={shown?.id === t.id || undefined} onClick={() => setSelected(t.id)}>
                <strong className="truncate" title={t.name}>{t.name}</strong>
                {hiddenMark(t)}
                <small className="muted">{t.size === null ? "–" : formatSize(t.size)}{numbers(t)} <TorrentDownloadMark infoHash={t.infoHash} /></small>
              </button>
            ))}
            {more}
          </div>
          {shown && <div className="torrents-side"><h2>{shown.name}</h2><p className="muted small">{[shown.size !== null && formatSize(shown.size), authorOf(shown), formatDay(shown.addedAt)].filter(Boolean).join(" · ")}{numbers(shown)}</p>{details(shown)}</div>}
        </div>
      )}
      {dragging && <div className="files-drop" aria-hidden><Icon name="upload" size={36} /><strong>{translate("torrents.add")}</strong></div>}
      {reporting && <ReportDialog accountId={accountId} channelId={channel.id} target={{ kind: "torrent", itemId: reporting.id, name: reporting.name }} onClose={() => setReporting(null)} />}
      {adding && <AddTorrent accountId={accountId} channelId={channel.id} initial={adding.file} onClose={() => setAdding(null)} onAdded={(t) => { setAdding(null); setSelected(t.id); void load(); }} />}
    </section>
  );
}
