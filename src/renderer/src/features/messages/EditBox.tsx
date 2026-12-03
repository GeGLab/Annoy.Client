import { useRef, type ReactNode } from "react";
import { LIMITS } from "@annoy/protocol";
import { Textarea } from "../../components/ui/textarea.tsx";
import { useFieldHeight } from "./use-field-height.tsx";
import { useFormatting } from "./use-formatting.tsx";

/** The field of a message being edited, in channels and DMs. */
export function EditBox({ value, onChange, onSave, onCancel, children }: { value: string; onChange: (value: string) => void; onSave: () => void; onCancel: () => void; children?: ReactNode }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const edge = useFieldHeight(input, value);
  const format = useFormatting(input);
  return (
    <div className="edit-box">
      {edge}
      {format.bar}
      <Textarea
        ref={input}
        autoFocus
        value={value}
        maxLength={LIMITS.messageMax}
        onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
        onChange={(e) => onChange(e.target.value)}
        onSelect={format.onSelect}
        onBlur={format.onBlur}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || format.onKeyDown(e)) return;
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            onSave();
          } else if (e.key === "Escape") onCancel();
        }}
      />
      {children}
    </div>
  );
}

/** Back to writing once an edit ends. */
export const focusComposer = () => requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(".chat .composer textarea")?.focus());
