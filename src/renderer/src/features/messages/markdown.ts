/** The Markdown of messages as a tree: no HTML, no remote images, no browser. Drawn by Markdown.tsx. */
export type Inline =
  | { type: "text"; text: string }
  | { type: "br" }
  | { type: "code"; text: string }
  | { type: "strong" | "em" | "u" | "s" | "spoiler"; children: Inline[] }
  | { type: "link"; url: string; children: Inline[] | null }
  | { type: "user" | "channel"; id: string }
  | { type: "everyone"; text: string };
export type Align = "left" | "center" | "right" | null;
export interface ListItem { checked: boolean | null; blocks: Block[] }
export type Block =
  | { type: "text"; children: Inline[] }
  | { type: "heading"; level: number; children: Inline[] }
  | { type: "quote"; blocks: Block[] }
  | { type: "list"; start: number | null; items: ListItem[] }
  | { type: "code"; language: string; text: string }
  | { type: "table"; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  | { type: "hr" };

const MAX_DEPTH = 8;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(\S.*)$/;
const RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const ITEM = /^( {0,12})([-*+]|\d{1,9}[.)])[ \t]+(\S.*)$/;
const QUOTE = /^ {0,3}>(?: |$)/;
const TASK = /^\[([ xX])\][ \t]+(?=\S)/;
/** A fence closes anywhere, as before ("```code```" on one line is a block too). */
export const FENCE = /```(?:([A-Za-z0-9_+#.-]{1,24})[ \t]*\n)?([\s\S]*?)```/g;

// Inline ----------------------------------------------------------------------

const URL_AT = /https?:\/\/[^\s<]+/y;
const LINK_AT = /\[([^\[\]\n]{1,500})\]\(<?(https?:\/\/[^\s<>]{1,2000}?)>?(?:[ \t]+"[^"\n]{0,200}")?\)(?!\))/y;
const MENTION_AT = /<([@#])([0-9a-z]+)>/y;
const EVERYONE_AT = /@(?:everyone|here)/y;
const ANGLE_AT = /<(https?:\/\/[^\s<>]+)>/y;
const PUNCTUATION = /[!-/:-@[-`{-~]/;
const WORD = /[\p{L}\p{N}_]/u;
const SPACE = /\s/;
/** Text that reads like an address: it may not hide a different one. */
const LOOKS_LIKE_ADDRESS = /:\/\/|(?:^|[\s@.])[\w-]+\.[a-z]{2,}(?:$|[\s/:?#])/i;

const MARKS = [["||", "spoiler"], ["**", "strong"], ["__", "u"], ["~~", "s"], ["*", "em"], ["_", "em"]] as const;

function closing(source: string, mark: string, from: number): number {
  for (let at = source.indexOf(mark, from); at >= 0; at = source.indexOf(mark, at + 1)) {
    // One mark is not part of a pair of them: skip the whole pair.
    if (mark.length === 1 && source[at + 1] === mark && source[at + 2] !== mark) { at++; continue; }
    if (SPACE.test(source[at - 1]!) && mark !== "||") continue;
    if (mark.length === 1) {
      if (mark === "_" && WORD.test(source[at + 1] ?? " ")) continue;
      return source[at + 1] === mark ? at + 2 : at;
    }
    // "***both***": the inner mark closes first.
    while (mark !== "||" && source[at + 2] === mark[0] && source[at + 3] !== mark[0]) at++;
    return at;
  }
  return -1;
}

export function parseInline(source: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let text = "";
  const push = (node: Inline) => {
    if (text) out.push({ type: "text", text });
    text = "";
    out.push(node);
  };
  const at = (pattern: RegExp, index: number) => ((pattern.lastIndex = index), pattern.exec(source));
  // A mark with no closing ahead has none further on either: a hostile text is not searched again and again.
  const open = new Set<string>();
  let i = 0;
  scan: while (i < source.length) {
    const ch = source[i]!;
    if (ch === "\n") { push({ type: "br" }); i++; continue; }
    if (ch === "\\" && PUNCTUATION.test(source[i + 1] ?? "")) { text += source[i + 1]; i += 2; continue; }
    if (ch === "`") {
      const ticks = source[i + 1] === "`" ? "``" : "`";
      const end = open.has(ticks) ? -1 : source.indexOf(ticks, i + ticks.length);
      const code = end > i + ticks.length ? source.slice(i + ticks.length, end) : "";
      if (end < 0) open.add(ticks);
      if (code && !code.includes("\n")) { push({ type: "code", text: ticks === "``" ? code.trim() : code }); i = end + ticks.length; continue; }
    } else if (ch === "h") {
      const match = at(URL_AT, i);
      if (match) {
        // Trailing punctuation is almost never part of the URL.
        const url = match[0].replace(/[),.;:!?*~]+$/, "");
        push({ type: "link", url, children: null });
        i += url.length;
        continue;
      }
    } else if (ch === "<") {
      const mention = at(MENTION_AT, i);
      if (mention) { push({ type: mention[1] === "@" ? "user" : "channel", id: mention[2]! }); i += mention[0].length; continue; }
      const link = at(ANGLE_AT, i);
      if (link) { push({ type: "link", url: link[1]!, children: null }); i += link[0].length; continue; }
    } else if (ch === "@") {
      const match = at(EVERYONE_AT, i);
      if (match) { push({ type: "everyone", text: match[0] }); i += match[0].length; continue; }
    } else if (ch === "[" || (ch === "!" && source[i + 1] === "[")) {
      // An image is a link too: loading it would tell its owner who reads the message.
      const match = depth < MAX_DEPTH ? at(LINK_AT, ch === "!" ? i + 1 : i) : null;
      if (match && !LOOKS_LIKE_ADDRESS.test(match[1]!)) {
        push({ type: "link", url: match[2]!, children: [{ type: "text", text: match[1]! }] });
        i = match.index + match[0].length;
        continue;
      }
    } else if (depth < MAX_DEPTH && "*_~|".includes(ch)) {
      for (const [mark, type] of MARKS) {
        if (!source.startsWith(mark, i) || open.has(mark)) continue;
        const start = i + mark.length, next = source[start];
        if (next === undefined || (SPACE.test(next) && mark !== "||")) continue;
        if (mark === "_" && i > 0 && WORD.test(source[i - 1]!)) continue;
        const end = closing(source, mark, start + 1);
        if (end < 0) { open.add(mark); continue; }
        push({ type, children: parseInline(source.slice(start, end), depth + 1) });
        i = end + mark.length;
        continue scan;
      }
      // A run of marks that opens nothing stays as typed.
      do text += source[i++]; while (source[i] === ch);
      continue;
    }
    text += ch;
    i++;
  }
  if (text) out.push({ type: "text", text });
  return out;
}

// Blocks ----------------------------------------------------------------------

function cells(line: string): string[] {
  const out: string[] = [];
  let cell = "";
  const body = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\" && body[i + 1] === "|") { cell += "|"; i++; }
    else if (body[i] === "|") { out.push(cell.trim()); cell = ""; }
    else cell += body[i];
  }
  out.push(cell.trim());
  return out;
}
const tableAlign = (line: string | undefined): Align[] | null => {
  if (!line || !line.includes("-") || !line.includes("|")) return null;
  const parts = cells(line);
  if (parts.length > 20 || !parts.every((part) => /^:?-+:?$/.test(part))) return null;
  return parts.map((part) => (part.startsWith(":") ? (part.endsWith(":") ? "center" : "left") : part.endsWith(":") ? "right" : null));
};

function parseLines(lines: string[], depth: number): Block[] {
  const out: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    // Blank lines between two texts stay as typed; next to a block its own margin does it.
    while (paragraph.length && !paragraph[0]!.trim()) paragraph.shift();
    while (paragraph.length && !paragraph.at(-1)!.trim()) paragraph.pop();
    if (paragraph.length) {
      // A mark never runs across a blank line.
      const children = paragraph.join("\n").split(/(\n{2,})/).flatMap((part): Inline[] => (/^\n{2,}$/.test(part) ? Array.from(part, () => ({ type: "br" })) : parseInline(part)));
      out.push({ type: "text", children });
    }
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      out.push({ type: "heading", level: heading[1]!.length, children: parseInline(heading[2]!.replace(/[ \t]+#+[ \t]*$/, "")) });
      continue;
    }
    if (RULE.test(line)) { flush(); out.push({ type: "hr" }); continue; }
    if (depth < MAX_DEPTH && QUOTE.test(line)) {
      flush();
      const inner: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]!); i++) inner.push(lines[i]!.replace(/^ {0,3}> ?/, ""));
      i--;
      out.push({ type: "quote", blocks: parseLines(inner, depth + 1) });
      continue;
    }
    const first = depth < MAX_DEPTH ? ITEM.exec(line) : null;
    if (first) {
      flush();
      const indent = first[1]!.length, ordered = /\d/.test(first[2]!);
      const list: Extract<Block, { type: "list" }> = { type: "list", start: ordered ? Number.parseInt(first[2]!, 10) : null, items: [] };
      let body: string[] = [];
      let checked: boolean | null = null;
      const close = () => list.items.push({ checked, blocks: parseLines(body, depth + 1) });
      let started = false;
      for (; i < lines.length; i++) {
        const item = ITEM.exec(lines[i]!);
        if (item && item[1]!.length < indent + 2) {
          if (item[1]!.length < indent || /\d/.test(item[2]!) !== ordered) break;
          if (started) close();
          started = true;
          const task = TASK.exec(item[3]!);
          checked = task ? task[1] !== " " : null;
          body = [task ? item[3]!.slice(task[0].length) : item[3]!];
        } else if (lines[i]!.trim() && /^ +/.exec(lines[i]!)?.[0].length! >= indent + 2) body.push(lines[i]!.slice(indent + 2));
        else break;
      }
      i--;
      close();
      out.push(list);
      continue;
    }
    const align = line.includes("|") ? tableAlign(lines[i + 1]) : null;
    if (align && cells(line).length === align.length) {
      flush();
      const head = cells(line).map((cell) => parseInline(cell));
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && lines[i]!.includes("|") && lines[i]!.trim(); i++) {
        const row = cells(lines[i]!);
        rows.push(align.map((_, column) => parseInline(row[column] ?? "")));
      }
      i--;
      out.push({ type: "table", align, head, rows });
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return out;
}

export function parseMarkdown(source: string): Block[] {
  const text = source.replace(/\r\n?/g, "\n");
  const out: Block[] = [];
  let last = 0;
  const lines = (part: string) => { if (part) out.push(...parseLines(part.split("\n"), 0)); };
  for (const match of text.matchAll(FENCE)) {
    if (!match[2]!.trim()) continue;
    lines(text.slice(last, match.index));
    out.push({ type: "code", language: match[1] ?? "", text: match[2]!.replace(/^\n/, "").replace(/\n$/, "") });
    last = match.index + match[0].length;
  }
  lines(text.slice(last));
  return out;
}

// Plain text ------------------------------------------------------------------

export interface Names { user: (id: string) => string; channel: (id: string) => string }
const inlineText = (nodes: Inline[], names: Names): string => nodes.map((node): string => {
  switch (node.type) {
    case "text": case "code": case "everyone": return node.text;
    case "br": return " ";
    // A preview or a notification must not tell it.
    case "spoiler": return "▒▒▒▒▒";
    case "link": return node.children ? inlineText(node.children, names) : node.url;
    case "user": return names.user(node.id);
    case "channel": return names.channel(node.id);
    default: return inlineText(node.children, names);
  }
}).join("");
const blockText = (blocks: Block[], names: Names): string => blocks.map((block): string => {
  switch (block.type) {
    case "text": case "heading": return inlineText(block.children, names);
    case "quote": return blockText(block.blocks, names);
    case "list": return block.items.map((item) => blockText(item.blocks, names)).join(" ");
    case "code": return block.text;
    case "table": return [block.head, ...block.rows].map((row) => row.map((cell) => inlineText(cell, names)).join(" ")).join(" ");
    case "hr": return "";
  }
}).join(" ");
export const plainText = (source: string, names: Names): string => blockText(parseMarkdown(source), names).replace(/\s+/g, " ").trim();
