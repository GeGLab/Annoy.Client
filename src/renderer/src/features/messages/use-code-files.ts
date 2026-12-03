import { useEffect, useRef, type ClipboardEvent, type SyntheticEvent } from "react";
import { LIMITS } from "@annoy/protocol";
import { t as translate } from "../../../../shared/localization/index.ts";
import { toast } from "../../store.ts";
import { asBlock, extensionOf, hasOpenFence, takeLongBlocks, type LongBlock } from "./code-files.ts";

/** Pending files that came out of the text: they can be renamed and go back. */
const blocks = new WeakMap<File, LongBlock>();
export const blockOf = (file: File): LongBlock | undefined => blocks.get(file);

export function blockFile(block: LongBlock, name = `${translate("messages.codeFile")}.${extensionOf(block.language)}`): File {
  // Always text/plain: whatever its extension, it is only ever shown as text.
  const file = new File([block.code], name, { type: "text/plain" });
  blocks.set(file, block);
  return file;
}

/** A code block over 500 characters becomes an attachment once it is closed, before sending. */
export function useCodeFiles({ text, setText, enabled, room, addFiles }: { text: string; setText: (text: string) => void; enabled: boolean; room: number; addFiles: (files: File[]) => void }) {
  // "Back to text" holds until the draft is empty again.
  const keep = useRef(false);
  useEffect(() => { if (!text) keep.current = false; }, [text]);
  const take = (value: string, caret: number | null): string => {
    if (!enabled || keep.current || !value.includes("```")) return value;
    const found = takeLongBlocks(value, caret, room);
    if (found.blocks.length) addFiles(found.blocks.map((block) => blockFile(block)));
    return found.text;
  };
  return {
    take,
    /** The caret left a block that grew too long. */
    onSelect: (event: SyntheticEvent<HTMLTextAreaElement>) => {
      const { selectionStart, selectionEnd, value } = event.currentTarget;
      if (selectionStart !== selectionEnd || value !== text) return;
      const rest = take(value, selectionStart);
      if (rest !== value) setText(rest);
    },
    /** True when the paste was handled here: a block too long for the field would lose its end. */
    onPaste: (event: ClipboardEvent<HTMLTextAreaElement>): boolean => {
      const pasted = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
      if (!enabled || keep.current || !pasted || !(text + pasted).includes("```")) return false;
      const { selectionStart, selectionEnd } = event.currentTarget;
      let value = text.slice(0, selectionStart) + pasted + text.slice(selectionEnd);
      let caret: number | null = selectionStart + pasted.length;
      if (value.length > LIMITS.messageMax) {
        caret = null;
        if (hasOpenFence(value)) value += "\n```";
      }
      const found = takeLongBlocks(value, caret, room);
      if (!found.blocks.length) return false;
      event.preventDefault();
      if (found.text.length > LIMITS.messageMax) toast(translate("chat.bad8a97bbd10"));
      else {
        addFiles(found.blocks.map((block) => blockFile(block)));
        setText(found.text);
      }
      return true;
    },
    /** Puts the block back in the text; false when it does not fit. */
    backToText: (file: File): boolean => {
      const block = blocks.get(file), code = block && asBlock(block);
      const next = code && (text.trim() ? `${text.replace(/\n+$/, "")}\n${code}` : code);
      if (!next || next.length > LIMITS.messageMax) {
        toast(translate("chat.bad8a97bbd10"));
        return false;
      }
      keep.current = true;
      setText(next);
      return true;
    },
  };
}
