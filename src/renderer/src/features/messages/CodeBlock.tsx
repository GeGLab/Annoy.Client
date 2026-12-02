import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { t as translate } from "../../../../shared/localization/index.ts";
import { Icon } from "../../components/ui/icon.tsx";
import { formatSize } from "../../format.tsx";
import { toast } from "../../store.ts";
import { useColors } from "./highlight.ts";

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const label = translate(done ? "messages.copied" : "messages.copy");
  return (
    <button type="button" className="icon-btn tiny" title={label} aria-label={label} onClick={() => void navigator.clipboard.writeText(text).then(() => {
      setDone(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setDone(false), 2000);
    }, () => toast(translate("common.d778ec87c370")))}>
      <Icon name={done ? "check" : "copy"} size={14} />
    </button>
  );
}

const line = (html: string | undefined, text: string) => (html === undefined ? <>{text}</> : <span dangerouslySetInnerHTML={{ __html: html }} />);

export function CodeBlock({ language, code }: { language: string; code: string }) {
  const colors = useColors(code, language);
  return (
    <div className="code-block">
      <div className="code-block-bar"><span className="truncate">{language}</span><CopyButton text={code} /></div>
      <pre>{colors ? colors.map((html, i) => <span key={i}>{line(html, "")}{i < colors.length - 1 && "\n"}</span>) : code}</pre>
    </div>
  );
}

const FIRST_LINES = 8;
const KEPT = 20;
/** Text already read, so scrolling back does not ask for it again. Never of a message that expires. */
const texts = new Map<string, string>();

/** A small text attachment: its first lines, and the rest on demand. `children` is the ordinary card, until (or unless) it can be read. */
export function TextFile({ id, name, size, load, onDownload, keep, children }: { id: string; name: string; size: number; load: () => Promise<ArrayBuffer>; onDownload: () => void; keep: boolean; children: ReactNode }) {
  const [text, setText] = useState<string | null>(() => texts.get(id) ?? null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (text !== null) return;
    let current = true;
    load().then((bytes) => {
      const read = new TextDecoder().decode(bytes);
      // Not text after all, whatever its name says.
      if (!current || read.includes("\0")) return;
      const value = read.replace(/\r\n?/g, "\n").replace(/\n$/, "");
      if (keep) {
        texts.set(id, value);
        if (texts.size > KEPT) texts.delete(texts.keys().next().value!);
      }
      setText(value);
    }, () => undefined);
    return () => { current = false; };
  }, [id]);
  const lines = useMemo(() => text?.split("\n") ?? [], [text]);
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1] ?? "";
  const shown = open ? lines : lines.slice(0, FIRST_LINES).map((value) => value.slice(0, 400));
  const colors = useColors(shown.join("\n"), text === null || extension === "txt" ? "" : extension);
  if (text === null) return <>{children}</>;
  const cut = lines.length > FIRST_LINES || lines.slice(0, FIRST_LINES).some((value) => value.length > 400);
  return (
    <div className="text-file">
      <div className="code-block-bar">
        <Icon name="file" size={15} />
        <span className="truncate text-file-name" title={name}>{name}</span>
        <span className="text-file-size">{formatSize(size)}</span>
        <CopyButton text={text} />
        <button type="button" className="icon-btn tiny" title={translate("expression.b45ae836a031")} aria-label={translate("expression.b45ae836a031")} onClick={onDownload}><Icon name="download" size={14} /></button>
      </div>
      <pre className={open ? "open" : undefined} tabIndex={open ? 0 : undefined}>{shown.map((value, i) => <span className="text-file-line" key={i}>{line(colors?.[i], value)}{"\n"}</span>)}</pre>
      {cut && <button type="button" className="text-file-more" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="chevron" size={14} />{translate(open ? "activity.2225d4a9a607" : "activity.e095e6d5592b")}</button>}
    </div>
  );
}
