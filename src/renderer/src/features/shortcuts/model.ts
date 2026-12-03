/** The app's keyboard shortcuts: what they are by default and what the person changed (kept in the Annoy account). */
export const SHORTCUTS = {
  editLast: "ArrowUp",
  bold: "Ctrl+B",
  italic: "Ctrl+I",
  underline: "Ctrl+U",
  strike: "Ctrl+Shift+X",
  code: "Ctrl+E",
  codeBlock: "Ctrl+Shift+E",
  search: "Ctrl+K",
  shortcuts: "Ctrl+/",
} as const;
export type ShortcutId = keyof typeof SHORTCUTS;
export const SHORTCUT_IDS = Object.keys(SHORTCUTS) as ShortcutId[];
export type ShortcutChanges = Partial<Record<ShortcutId, string>>;

type Keys = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"> & { getModifierState?: (key: string) => boolean };

/** "Ctrl+Shift+X" of a key press; null for a modifier alone or AltGr, which writes characters. */
export function comboOf(event: Keys): string | null {
  if (["Control", "Shift", "Alt", "Meta", "AltGraph", "Dead", "Process", "Unidentified", "CapsLock"].includes(event.key) || event.getModifierState?.("AltGraph")) return null;
  const key = event.key === " " ? "Space" : event.key === "+" ? "Plus" : event.key.length === 1 ? event.key.toUpperCase() : event.key;
  return [(event.ctrlKey || event.metaKey) && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", key].filter(Boolean).join("+");
}

/** Keys of the text field and the system that no shortcut may take. */
const RESERVED = new Set(["Ctrl+A", "Ctrl+C", "Ctrl+V", "Ctrl+X", "Ctrl+Z", "Ctrl+Y", "Ctrl+Shift+Z", "Ctrl+Shift+V", "Ctrl+S", "Alt+F4"]);
const COMBO = /^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?([^\s+]|[A-Z][A-Za-z0-9]{1,20})$/u;
export function allowedCombo(combo: string): boolean {
  const key = COMBO.exec(combo)?.[1];
  if (!key || RESERVED.has(combo) || /^(Enter|Escape|Tab|Backspace|Delete|Home|End)$/.test(key)) return false;
  if (combo.startsWith("Ctrl+") || combo.startsWith("Alt+")) return !/^Arrow(Left|Right)$/.test(key);
  // Without Ctrl or Alt only keys that write nothing.
  return combo === "ArrowUp" || /^(Shift\+)?F([1-9]|1\d|2[0-4])$/.test(combo);
}

/** Only known actions with allowed keys, different from the default and from each other. */
export function normalizeShortcuts(raw: unknown): ShortcutChanges {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: ShortcutChanges = {};
  for (const id of SHORTCUT_IDS) if (typeof r[id] === "string" && allowedCombo(r[id]) && r[id] !== SHORTCUTS[id]) out[id] = r[id];
  // Two actions on one key: neither change is kept.
  const taken = SHORTCUT_IDS.map((id) => shortcutOf(out, id));
  return new Set(taken).size === taken.length ? out : {};
}

export const shortcutOf = (changes: ShortcutChanges | undefined, id: ShortcutId): string => changes?.[id] ?? SHORTCUTS[id];
export const shortcutTaken = (changes: ShortcutChanges, id: ShortcutId, combo: string): ShortcutId | null => SHORTCUT_IDS.find((other) => other !== id && shortcutOf(changes, other) === combo) ?? null;
export const isShortcut = (event: Keys, changes: ShortcutChanges | undefined, id: ShortcutId): boolean => comboOf(event) === shortcutOf(changes, id);

const SYMBOL: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", Plus: "+", Escape: "Esc", Space: "␣" };
/** The keys as drawn: one label each. */
export const keysOf = (combo: string): string[] => combo.split("+").map((key) => SYMBOL[key] ?? key);
