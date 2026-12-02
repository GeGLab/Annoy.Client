import { useEffect, useState } from "react";
import { t as translate, type MessageKey } from "../../../../shared/localization/index.ts";
import { Button } from "../../components/ui/button.tsx";
import { Icon, Modal, openModal } from "../../components/ui.tsx";
import { getState, useStore, type Settings } from "../../store.ts";
import { allowedCombo, comboOf, isShortcut, keysOf, SHORTCUT_IDS, shortcutOf, shortcutTaken, type ShortcutChanges, type ShortcutId } from "./model.ts";

export const Keys = ({ combo }: { combo: string }) => <span className="shortcut-keys">{keysOf(combo).map((key) => <kbd key={key}>{key}</kbd>)}</span>;

/** Ctrl+/ from anywhere. */
export function useShortcutList() {
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const state = getState();
      if (event.defaultPrevented || state.modal || state.view.kind === "service" || !isShortcut(event, state.settings.shortcuts, "shortcuts")) return;
      event.preventDefault();
      openModal({ kind: "shortcuts" });
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
}

const pttLabel = (code: string) => code.replace(/^(Key|Digit)/, "").replace("Backquote", "`");

export function ShortcutsModal() {
  const settings = useStore((s) => s.settings);
  // The keys that belong to one place and do not change.
  const fixed: [MessageKey, [string, MessageKey][]][] = [
    ["shortcuts.group.writing", [["Enter", "shortcuts.send"], ["Shift+Enter", "shortcuts.newLine"], ["Escape", "shortcuts.cancel"]]],
    ...(settings.inputMode === "ptt" ? [["shortcuts.group.voice", [[pttLabel(settings.pttKey), "shortcuts.ptt"]]] as [MessageKey, [string, MessageKey][]]] : []),
    ["shortcuts.group.images", [["←", "shortcuts.previous"], ["→", "shortcuts.next"], ["Plus", "shortcuts.zoomIn"], ["-", "shortcuts.zoomOut"], ["Ctrl+C", "shortcuts.copyImage"], ["Ctrl+S", "shortcuts.saveImage"], ["Ctrl+Z", "shortcuts.undo"], ["Ctrl+Shift+Z", "shortcuts.redo"]]],
    ["shortcuts.group.code", [["Ctrl+S", "shortcuts.saveCode"]]],
  ];
  return (
    <Modal title={translate("shortcuts.title")} className="shortcuts-modal" footer={<Button variant="secondary" onClick={() => openModal({ kind: "userSettings", section: "shortcuts" })}><Icon name="edit" size={15} />{translate("shortcuts.change")}</Button>}>
      <dl className="shortcut-list">
        {SHORTCUT_IDS.map((id) => <div key={id}><dt>{translate(`shortcuts.${id}`)}</dt><dd><Keys combo={shortcutOf(settings.shortcuts, id)} /></dd></div>)}
      </dl>
      {fixed.map(([group, rows]) => (
        <section key={group}>
          <h3>{translate(group)}</h3>
          <dl className="shortcut-list">{rows.map(([combo, label]) => <div key={label}><dt>{translate(label)}</dt><dd><Keys combo={combo} /></dd></div>)}</dl>
        </section>
      ))}
    </Modal>
  );
}

/** Configurações → Atalhos: click a key, press the new one. Saved with the other settings, in the Annoy account. */
export function ShortcutSettings({ settings, update, disabled }: { settings: Settings; update: (patch: Partial<Settings>) => void; disabled: boolean }) {
  const [capturing, setCapturing] = useState<ShortcutId | null>(null);
  const [problem, setProblem] = useState<{ id: ShortcutId; text: string } | null>(null);
  const set = (id: ShortcutId, combo: string | null) => {
    const { [id]: _, ...rest } = settings.shortcuts;
    update({ shortcuts: (combo ? { ...rest, [id]: combo } : rest) as ShortcutChanges });
  };
  useEffect(() => {
    if (!capturing) return;
    const key = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") return setCapturing(null);
      const combo = comboOf(event);
      if (!combo) return;
      const taken = shortcutTaken(settings.shortcuts, capturing, combo);
      if (!allowedCombo(combo)) return setProblem({ id: capturing, text: translate("shortcuts.notAllowed", { p0: keysOf(combo).join(" + ") }) });
      if (taken) return setProblem({ id: capturing, text: translate("shortcuts.taken", { p0: translate(`shortcuts.${taken}`) }) });
      setProblem(null);
      set(capturing, combo === shortcutOf({}, capturing) ? null : combo);
      setCapturing(null);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [capturing, settings.shortcuts]);
  return (
    <section className="settings-section">
      <h3><Icon name="keyboard" size={24} /> {translate("shortcuts.title")}</h3>
      <dl className="shortcut-list">
        {SHORTCUT_IDS.map((id) => {
          const changed = !!settings.shortcuts[id], defaultTaken = shortcutTaken(settings.shortcuts, id, shortcutOf({}, id));
          return (
            <div key={id}>
              <dt>{translate(`shortcuts.${id}`)}{problem?.id === id && <small className="error" role="alert">{problem.text}</small>}</dt>
              <dd>
                {changed && <button type="button" className="icon-btn tiny" disabled={disabled || !!defaultTaken} title={defaultTaken ? translate("shortcuts.taken", { p0: translate(`shortcuts.${defaultTaken}`) }) : translate("voice.filters.reset")} aria-label={translate("voice.filters.reset")} onClick={() => { setProblem(null); set(id, null); }}><Icon name="reset" size={14} /></button>}
                <Button variant="secondary" size="sm" disabled={disabled} aria-label={`${translate(`shortcuts.${id}`)}: ${shortcutOf(settings.shortcuts, id)}`} onClick={() => { setProblem(null); setCapturing(capturing === id ? null : id); }}>
                  {capturing === id ? translate("shortcuts.press") : <Keys combo={shortcutOf(settings.shortcuts, id)} />}
                </Button>
              </dd>
            </div>
          );
        })}
      </dl>
      <Button variant="ghost" disabled={disabled || !Object.keys(settings.shortcuts).length} onClick={() => { setProblem(null); update({ shortcuts: {} }); }}>{translate("shortcuts.resetAll")}</Button>
    </section>
  );
}
