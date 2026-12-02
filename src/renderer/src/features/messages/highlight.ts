import { useEffect, useState } from "react";
import { useStore } from "../../store.ts";

const COLOR_MAX = 100_000;
/** Monaco's id of a language name, alias or file extension; null when it knows none. */
async function colorize(code: string, language: string): Promise<string[] | null> {
  // The editor of the code channels, loaded only when a block with a language shows up.
  const { monaco, editorTheme } = await import("../channels/monaco.ts");
  const name = language.toLowerCase();
  const known = monaco.languages.getLanguages().find((entry) => entry.id === name || entry.aliases?.some((alias) => alias.toLowerCase() === name) || entry.extensions?.includes(`.${name}`));
  if (!known || known.id === "plaintext") return null;
  monaco.editor.setTheme(editorTheme());
  // Monaco escapes the code; its no-break spaces would be copied with a selection.
  const html = await monaco.editor.colorize(code, known.id, { tabSize: 2 });
  return html.replace(/&#160;|\u00a0/g, " ").replace(/<br\/?>$/, "").split(/<br\/?>/);
}

/** The lines of a code as Monaco's HTML, or null while there is none (plain text is shown). */
export function useColors(code: string, language: string): string[] | null {
  const theme = useStore((s) => `${s.settings.theme} ${s.settings.themePreset} ${s.settings.surfaceColor}`);
  const [colored, setColored] = useState<{ code: string; language: string; lines: string[] } | null>(null);
  useEffect(() => {
    if (!language || code.length > COLOR_MAX) return;
    let current = true;
    // After the app applied a theme that just changed.
    const frame = requestAnimationFrame(() => void colorize(code, language).then((lines) => { if (current && lines) setColored({ code, language, lines }); }, (error: Error) => console.warn("code colors", error.message)));
    return () => { current = false; cancelAnimationFrame(frame); };
  }, [code, language, theme]);
  return colored?.code === code && colored.language === language ? colored.lines : null;
}
