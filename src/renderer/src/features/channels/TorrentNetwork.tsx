import { TORRENT_NETWORKS, type TorrentNetwork } from "@annoy/protocol";
import { t as translate } from "../../../../shared/localization/index.ts";
import { RadioGroup } from "../../components/ui/radio-group.tsx";

/** How far the server talks to the torrent network for a room: its address is visible there. */
export function TorrentNetworkChoice({ value, onChange, disabled }: { value: TorrentNetwork; onChange: (value: TorrentNetwork) => void; disabled?: boolean }) {
  const text = {
    full: { label: translate("torrents.networkFull"), hint: translate("torrents.networkFullHint") },
    trackers: { label: translate("torrents.networkTrackers"), hint: translate("torrents.networkTrackersHint") },
    off: { label: translate("torrents.networkOff"), hint: translate("torrents.networkOffHint") },
  };
  return (
    <div className="field torrent-network">
      <span className="field-label">{translate("torrents.network")}</span>
      <span className="field-hint">{translate("torrents.networkWarning")}</span>
      <RadioGroup
        cards
        label={translate("torrents.network")}
        value={value}
        onValueChange={(next) => onChange(next as TorrentNetwork)}
        options={TORRENT_NETWORKS.map((network) => ({
          value: network,
          disabled,
          label: <span><strong>{text[network].label}</strong><span className="muted small">{text[network].hint}</span></span>,
        }))}
      />
    </div>
  );
}
