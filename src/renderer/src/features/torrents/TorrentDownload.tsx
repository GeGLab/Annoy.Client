import type { Torrent } from "@annoy/protocol";
import { number, t as translate } from "../../../../shared/localization/index.ts";
import { Icon } from "../../components/ui.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Switch } from "../../components/ui/switch.tsx";
import { formatSize } from "../../format.tsx";
import { toast, type Settings } from "../../store.ts";
import { cancelTorrent, startTorrent, useTorrentDownload, useTorrentFolder } from "./downloads.ts";

const percent = (progress: number) => Math.floor(progress * 100);

/** "Baixar" in a torrent's details, then its progress. Absent in the web app. */
export function TorrentDownloadAction({ accountId, torrent }: { accountId: string; torrent: Torrent }) {
  const download = useTorrentDownload(torrent.infoHash);
  if (!window.annoy?.torrents) return null;
  if (!download || download.state === "error")
    return (
      <>
        <button type="button" className="btn btn-small" disabled={!torrent.infoHash} title={torrent.infoHash ? undefined : translate("torrents.error.unsupported")} onClick={() => void startTorrent(accountId, torrent)}><Icon name="download" size={15} /> {translate("torrents.downloadHere")}</button>
        {download?.error && (
          <span className="torrent-download" role="alert">
            <span className="error small">{translate(`torrents.error.${download.error}`)}</span>
            <button type="button" className="icon-btn tiny" aria-label={translate("torrents.cancelDownload")} title={translate("torrents.cancelDownload")} onClick={() => void cancelTorrent(download)}><Icon name="x" size={14} /></button>
          </span>
        )}
      </>
    );
  if (download.state === "done")
    return <button type="button" className="btn btn-small" onClick={() => void window.annoy?.torrents?.show(download.infoHash).then((shown) => { if (!shown) { toast(translate("torrents.fileGone")); void cancelTorrent(download); } })}><Icon name="folderOpen" size={15} /> {translate("torrents.showFolder")}</button>;
  return (
    <span className="torrent-download">
      <progress max={1} value={download.state === "starting" ? undefined : download.progress} aria-label={translate("torrents.downloading")} />
      <span className="small">{download.state === "starting" ? translate("torrents.connecting") : `${percent(download.progress)}% · ${formatSize(download.speed)}/s · ${number(download.peers)} peers`}</span>
      <button type="button" className="icon-btn tiny" aria-label={translate("torrents.cancelDownload")} title={translate("torrents.cancelDownload")} onClick={() => void cancelTorrent(download)}><Icon name="x" size={14} /></button>
    </span>
  );
}

/** Beside the name, in the lists. */
export function TorrentDownloadMark({ infoHash }: { infoHash: string | null }) {
  const download = useTorrentDownload(infoHash);
  if (!download || download.state === "error") return null;
  return <span className="torrent-mark">{download.state === "done" ? <Icon name="check" size={14} /> : <><Icon name="download" size={13} />{percent(download.progress)}%</>}</span>;
}

export function TorrentSettings({ settings, update, disabled }: { settings: Settings; update: (patch: Partial<Settings>) => void; disabled: boolean }) {
  const folder = useTorrentFolder();
  if (!window.annoy?.torrents) return null;
  return (
    <section className="settings-section">
      <h3>{translate("torrents.kind")}</h3>
      <div className="torrent-folder">
        <span><strong>{translate("torrents.folder")}</strong><small className="muted">{folder}</small></span>
        <Button variant="secondary" size="sm" onClick={() => void window.annoy?.torrents?.chooseFolder()}>{translate("torrents.changeFolder")}</Button>
      </div>
      <label className="switch-setting">
        <span><strong>{translate("torrents.warnSetting")}</strong></span>
        <Switch aria-label={translate("torrents.warnSetting")} checked={settings.torrentWarning} disabled={disabled} onCheckedChange={(torrentWarning) => update({ torrentWarning })} />
      </label>
    </section>
  );
}
