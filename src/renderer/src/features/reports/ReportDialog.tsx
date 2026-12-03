import { REPORT_EXISTS, REPORT_LIMITS, REPORT_REASONS, type ReportBody, type ReportKind, type ReportReason } from "@annoy/protocol";
import { useState, type FormEvent } from "react";
import { t as translate } from "../../../../shared/localization/index.ts";
import { isCancellation } from "../../../../shared/requests.ts";
import { RequestError } from "../../api.ts";
import { apiFor } from "../../client.ts";
import { toast } from "../../store.ts";
import { Field, Modal } from "../../components/ui.tsx";
import { RadioGroup } from "../../components/ui/radio-group.tsx";
import { Textarea } from "../../components/ui/textarea.tsx";

export interface ReportTarget { kind: ReportKind; itemId: string; name: string }

/** Reports a file or torrent of the room to its moderators and the server owner. */
export function ReportDialog({ accountId, channelId, target, onClose }: { accountId: string; channelId: string; target: ReportTarget; onClose: () => void }) {
  const [reason, setReason] = useState<ReportReason | "">("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!reason || busy) return;
    setBusy(true);
    setError(null);
    try {
      const body: ReportBody = { kind: target.kind, itemId: target.itemId, reason, details: details.trim() };
      await apiFor(accountId).post(`/channels/${encodeURIComponent(channelId)}/reports`, body);
      toast(translate("reports.sent"));
      onClose();
    } catch (e) {
      if (e instanceof RequestError && e.code === REPORT_EXISTS) { toast(translate("reports.exists")); onClose(); }
      else if (!isCancellation(e)) setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={translate("reports.title")} onClose={onClose} busy={busy} className="report-dialog">
      <form className="form" onSubmit={(event) => void submit(event)}>
        <p className="report-target truncate" title={target.name}>{target.name}</p>
        <div className="field">
          <span className="field-label">{translate("reports.reason")}</span>
          <RadioGroup label={translate("reports.reason")} value={reason} onValueChange={(value) => setReason(value as ReportReason)} options={REPORT_REASONS.map((value) => ({ value, label: translate(`reports.reasons.${value}`) }))} />
        </div>
        <Field label={translate("reports.details")}>
          <Textarea rows={3} value={details} maxLength={REPORT_LIMITS.detailsMax} onChange={(event) => setDetails(event.target.value)} />
        </Field>
        <p className="muted small">{translate("reports.notice")}</p>
        {error && <p className="error small" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>{translate("common.bb9dbb406dcb")}</button>
          <button className="btn btn-danger" disabled={!reason || busy}>{translate("reports.send")}</button>
        </div>
      </form>
    </Modal>
  );
}
