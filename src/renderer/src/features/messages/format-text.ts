/** Markdown marks around the selection of a text field: pure, so each result can be checked. */
export type FormatAction = "bold" | "italic" | "underline" | "strike" | "code" | "codeBlock" | "spoiler" | "quote" | "list";
const MARK: Partial<Record<FormatAction, string>> = { bold: "**", italic: "*", underline: "__", strike: "~~", code: "`", spoiler: "||" };
const LINE: Partial<Record<FormatAction, string>> = { quote: "> ", list: "- " };

/** Replace `from`..`to` with `insert`, then select `start`..`end`. */
export interface TextChange { from: number; to: number; insert: string; start: number; end: number }

export function formatText(text: string, start: number, end: number, action: FormatAction): TextChange {
  const prefix = LINE[action];
  if (prefix) {
    const from = text.lastIndexOf("\n", start - 1) + 1;
    const lineEnd = text.indexOf("\n", end), to = lineEnd < 0 ? text.length : lineEnd;
    const lines = text.slice(from, to).split("\n");
    const insert = lines.every((line) => line.startsWith(prefix)) ? lines.map((line) => line.slice(prefix.length)).join("\n") : lines.map((line) => prefix + line).join("\n");
    return start === end ? { from, to, insert, start: from + insert.length, end: from + insert.length } : { from, to, insert, start: from, end: from + insert.length };
  }
  if (action === "codeBlock") {
    const before = start > 0 && text[start - 1] !== "\n" ? "\n" : "", after = end < text.length && text[end] !== "\n" ? "\n" : "";
    const at = start + before.length + 4;
    return { from: start, to: end, insert: `${before}\`\`\`\n${text.slice(start, end)}\n\`\`\`${after}`, start: at, end: at + end - start };
  }
  const mark = MARK[action]!, size = mark.length;
  // Spaces at the edges stay outside: "** a **" is not bold.
  while (start < end && /\s/.test(text[start]!)) start++;
  while (end > start && /\s/.test(text[end - 1]!)) end--;
  const run = (from: number, step: 1 | -1) => { let n = 0; while (text[from + n * step] === mark[0]) n++; return n; };
  // "**bold**" holds no single mark of its own; "***both***" holds both.
  const holds = (n: number) => (mark === "*" ? n === 1 || n >= 3 : n >= size);
  if (holds(Math.min(run(start - 1, -1), run(end, 1)))) return { from: start - size, to: end + size, insert: text.slice(start, end), start: start - size, end: end - size };
  if (end - start > 2 * size && holds(Math.min(run(start, 1), run(end - 1, -1)))) return { from: start, to: end, insert: text.slice(start + size, end - size), start, end: end - 2 * size };
  return { from: start, to: end, insert: mark + text.slice(start, end) + mark, start: start + size, end: end + size };
}
