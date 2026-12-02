import { useState, type KeyboardEvent, type RefObject, type SyntheticEvent } from "react";
import { LIMITS } from "@annoy/protocol";
import { t as translate } from "../../../../shared/localization/index.ts";
import { Icon, type IconName } from "../../components/ui/icon.tsx";
import { toast, useStore } from "../../store.ts";
import { isShortcut, shortcutOf, type ShortcutId } from "../shortcuts/model.ts";
import { formatText, type FormatAction } from "./format-text.ts";

const BUTTONS: [FormatAction, IconName][] = [["bold", "bold"], ["italic", "italic"], ["underline", "underline"], ["strike", "strike"], ["code", "code"], ["codeBlock", "codeBlock"], ["spoiler", "eyeOff"], ["quote", "quote"], ["list", "list"]];
const KEYED = ["bold", "italic", "underline", "strike", "code", "codeBlock"] as const satisfies (FormatAction & ShortcutId)[];

/** Formatting keys of a message field and the bar over a selection. */
export function useFormatting(input: RefObject<HTMLTextAreaElement | null>) {
  const changes = useStore((s) => s.settings.shortcuts);
  const [selected, setSelected] = useState(false);
  const apply = (action: FormatAction) => {
    const el = input.current;
    if (!el) return;
    const change = formatText(el.value, el.selectionStart, el.selectionEnd, action);
    if (el.value.length - (change.to - change.from) + change.insert.length > LIMITS.messageMax) return toast(translate("chat.bad8a97bbd10"));
    el.focus();
    el.setSelectionRange(change.from, change.to);
    // Like typing, so Ctrl+Z undoes it.
    document.execCommand(change.insert ? "insertText" : "delete", false, change.insert);
    el.setSelectionRange(change.start, change.end);
  };
  return {
    onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      const action = KEYED.find((id) => isShortcut(event.nativeEvent, changes, id));
      if (!action) return false;
      event.preventDefault();
      event.stopPropagation();
      apply(action);
      return true;
    },
    onSelect: (event: SyntheticEvent<HTMLTextAreaElement>) => setSelected(event.currentTarget.selectionStart !== event.currentTarget.selectionEnd),
    onBlur: () => setSelected(false),
    bar: selected && (
      <div className="format-bar" role="toolbar" aria-label={translate("shortcuts.format")} onMouseDown={(event) => event.preventDefault()}>
        {BUTTONS.map(([action, icon]) => {
          const name = translate(`shortcuts.${action}`), key = KEYED.find((id) => id === action);
          return <button key={action} type="button" tabIndex={-1} className="icon-btn tiny" aria-label={name} title={key ? `${name} (${shortcutOf(changes, key)})` : name} onClick={() => apply(action)}><Icon name={icon} size={15} /></button>;
        })}
      </div>
    ),
  };
}
