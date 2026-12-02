import { t as translate } from "../../../shared/localization/index.ts";
import { useEffect, useState } from "react";
import { formatSize } from "../format.tsx";
import { Icon } from "./ui.tsx";
import { Button } from "./ui/button.tsx";
import { Input } from "./ui/input.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu.tsx";
import { FORMATS, type LongBlock } from "../features/messages/code-files.ts";
import { blockFile, blockOf } from "../features/messages/use-code-files.ts";

/** An attachment waiting in a composer (channels and DMs): a real preview for images, video and audio. */
const cleanName = (name: string) => name.replace(/[\u0000-\u001f\u007f/\\:*?"<>|\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 100);

/** A code block that left the text: name and format can still change, or it goes back. */
function PendingCode({ file, block, disabled, onRemove, onReplace, onText }: { file: File; block: LongBlock; disabled: boolean; onRemove: () => void; onReplace: (file: File) => void; onText: () => void }) {
  const [name, setName] = useState(file.name);
  const rename = (value: string) => {
    const next = cleanName(value);
    setName(next || file.name);
    if (next && next !== file.name) onReplace(blockFile(block, next));
  };
  const dot = file.name.lastIndexOf(".");
  return (
    <div className="pending-file pending-code">
      <div className="pending-preview"><pre aria-hidden="true">{block.code.split("\n", 6).map((line) => line.slice(0, 80)).join("\n")}</pre></div>
      <div className="pending-file-details">
        <Input className="pending-code-name" value={name} maxLength={100} spellCheck={false} disabled={disabled} aria-label={translate("messages.fileName")} onChange={(e) => setName(e.target.value)} onBlur={() => rename(name)} onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); rename(name); }
        }} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="secondary" size="sm" disabled={disabled} aria-label={translate("messages.fileFormat")}>{dot > 0 ? file.name.slice(dot) : "—"}<Icon name="chevron" size={13} /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top" className="pending-code-formats">
            {FORMATS.map((format) => <DropdownMenuItem key={format} onSelect={() => rename(`${dot > 0 ? file.name.slice(0, dot) : file.name}.${format}`)}>.{format}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
        <button className="icon-btn tiny" disabled={disabled} onClick={onRemove} aria-label={translate("expression.82e85db7347e",{p0:(file.name)})}><Icon name="x" size={14} /></button>
        <span className="pending-file-size">{formatSize(file.size)}</span>
        <button type="button" className="link-btn" disabled={disabled} onClick={onText}>{translate("messages.backToText")}</button>
      </div>
    </div>
  );
}

export function PendingFile(props: { file: File; onRemove: () => void; disabled: boolean; onReplace: (file: File) => void; onText: () => void }) {
  const block = blockOf(props.file);
  return block ? <PendingCode {...props} block={block} /> : <PendingMedia {...props} />;
}

function PendingMedia({ file, onRemove, disabled }: { file: File; onRemove: () => void; disabled: boolean }) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  const media = /^(image|video|audio)\//.test(file.type);
  useEffect(() => {
    if (!media) return;
    const source = URL.createObjectURL(file);
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [file, media]);
  return (
    <div className="pending-file">
      {media && !failed ? (
        <div className="pending-preview">
          {file.type.startsWith("image/") ? <img src={url} alt={translate("chat.2cefb830f434",{p0:(file.name)})} onError={() => setFailed(true)} />
            : file.type.startsWith("video/") ? <video src={url} controls muted playsInline preload="metadata" aria-label={translate("chat.2cefb830f434",{p0:(file.name)})} onError={() => setFailed(true)} />
            : <><Icon name="music" size={24} /><audio src={url} controls preload="metadata" aria-label={translate("chat.2cefb830f434",{p0:(file.name)})} onError={() => setFailed(true)} /></>}
        </div>
      ) : <div className="pending-preview pending-preview-file"><Icon name="paperclip" size={24} /><span>{failed ? translate("chat.03d8e08e0311") : translate("chat.f9c6a1bb7ec8")}</span></div>}
      <div className="pending-file-details">
        <span className="truncate" title={file.name}>{file.name}</span>
        <span className="pending-file-size">{formatSize(file.size)}</span>
        <button className="icon-btn tiny" disabled={disabled} onClick={onRemove} aria-label={translate("expression.82e85db7347e",{p0:(file.name)})}><Icon name="x" size={14} /></button>
      </div>
    </div>
  );
}
