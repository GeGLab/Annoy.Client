import { REPORT_LIMITS, type ReportedItem, type ReportList, type ReportResolveBody, type ServerState } from "@annoy/protocol";
import { useState } from "react";
import { t as translate } from "../../../../shared/localization/index.ts";
import { apiFor } from "../../client.ts";
import { formatDay, formatSize } from "../../format.tsx";
import { personOf } from "../../social/profiles.ts";
import { act, Icon } from "../../components/ui.tsx";
import { confirmAction } from "../../components/ui/action-dialog.tsx";
import { Input } from "../../components/ui/input.tsx";
import { setReportList, useReports } from "./reports.ts";

/** Community settings page: reported files and torrents of the rooms this person moderates. */
export function ReportsSettings({ accountId, state, canThreshold }: { accountId: string; state: ServerState; canThreshold: boolean }) {
  const serverId = state.server.id;
  const list = useReports(accountId, serverId, true);
  const [threshold, setThreshold] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const api = apiFor(accountId);
  const nameOf = (user: ReportedItem["author"]) => {
    if (!user) return translate("reports.someone");
    const member = state.members.find((m) => m.user.id === user.id);
    return member?.nick || personOf(user).displayName;
  };
  const resolve = async (item: ReportedItem, action: ReportResolveBody["action"]) => {
    if (action === "remove" && !(await confirmAction(translate("reports.removeConfirm", { p0: item.name }), { title: translate("reports.remove"), confirmLabel: translate("reports.remove") }))) return;
    const body: ReportResolveBody = { kind: item.kind, itemId: item.itemId, action };
    setBusy(true);
    await act(api.post(`/servers/${encodeURIComponent(serverId)}/reports/resolve`, body));
    setBusy(false);
  };
  const saveThreshold = async (value: number) => {
    setBusy(true);
    try {
      const next = await api.put<ReportList>(`/servers/${encodeURIComponent(serverId)}/reports/threshold`, { threshold: value });
      setReportList(accountId, serverId, next);
      setThreshold(null);
    } catch (e) { await act(Promise.reject(e)); }
    finally { setBusy(false); }
  };
  if (!list) return <p className="muted">{translate("common.6cc1bbba0f84")}</p>;
  const value = threshold ?? String(list.threshold);
  const parsed = Number(value);
  const valid = Number.isInteger(parsed) && parsed >= REPORT_LIMITS.thresholdMin && parsed <= REPORT_LIMITS.thresholdMax;
  return (
    <div className="reports-settings">
      <p className="muted">{translate("reports.hint")}</p>
      <form className="reports-threshold" onSubmit={(event) => { event.preventDefault(); if (valid && canThreshold) void saveThreshold(parsed); }}>
        <label className="field">
          <span className="field-label">{translate("reports.threshold")}</span>
          <span className="reports-threshold-row">
            <Input type="number" min={REPORT_LIMITS.thresholdMin} max={REPORT_LIMITS.thresholdMax} value={value} disabled={!canThreshold || busy} onChange={(event) => setThreshold(event.target.value)} />
            {canThreshold && threshold !== null && <button className="btn" disabled={!valid || busy}>{translate("reports.save")}</button>}
          </span>
          <span className="field-hint">{translate("reports.thresholdHint")}</span>
        </label>
      </form>
      {list.items.length === 0 ? <p className="muted reports-empty">{translate("reports.empty")}</p> : (
        <div className="reports-list">
          {list.items.map((item) => (
            <article key={`${item.kind}:${item.itemId}`} className="report-item">
              <header>
                <Icon name={item.kind === "file" ? "file" : "magnet"} size={20} />
                <span className="report-item-title">
                  <strong className="truncate" title={item.name}>{item.name}</strong>
                  <small className="muted">{[`#${item.channelName}`, item.size !== null && formatSize(item.size), translate("reports.sharedBy", { p0: nameOf(item.author) }), formatDay(item.addedAt)].filter(Boolean).join(" · ")}</small>
                </span>
                {item.hidden && <span className="report-hidden"><Icon name="eyeOff" size={14} />{translate("reports.hidden")}</span>}
              </header>
              <ul className="report-reasons">
                {item.reports.map((report, index) => (
                  <li key={index}>
                    <strong>{nameOf(report.reporter)}</strong> · {translate(`reports.reasons.${report.reason}`)} <span className="muted">· {formatDay(report.createdAt)}</span>
                    {report.details && <p>{report.details}</p>}
                  </li>
                ))}
              </ul>
              <div className="report-actions">
                {item.url && <button type="button" className="btn btn-small btn-ghost" onClick={() => void act(api.downloadLegacy({ id: item.itemId, filename: item.name, size: item.size ?? 0, contentType: "application/octet-stream", url: item.url! }))}><Icon name="download" size={15} /> {translate("reports.open")}</button>}
                <button type="button" className="btn btn-small btn-ghost" disabled={busy} onClick={() => void resolve(item, "keep")}><Icon name="check" size={15} /> {translate("reports.keep")}</button>
                <button type="button" className="btn btn-small btn-ghost danger-text" disabled={busy} onClick={() => void resolve(item, "remove")}><Icon name="trash" size={15} /> {translate("reports.remove")}</button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
