/** Long code blocks of a draft become files (no browser here: the composer makes the File). */
export const BLOCK_MAX = 500;

/** Formats offered in the menu; the name field takes any other. */
export const FORMATS = ["txt", "md", "log", "csv", "json", "xml", "yaml", "html", "css", "js", "ts", "tsx", "py", "java", "kt", "c", "cpp", "cs", "go", "rs", "php", "rb", "lua", "sql", "sh", "ps1"] as const;
const EXTENSION: Record<string, string> = {
  javascript: "js", node: "js", jsx: "jsx", typescript: "ts", python: "py", py3: "py", markdown: "md", text: "txt", plaintext: "txt", plain: "txt", shell: "sh", bash: "sh", zsh: "sh", console: "sh",
  powershell: "ps1", pwsh: "ps1", batch: "bat", csharp: "cs", "c#": "cs", "c++": "cpp", "f#": "fs", fsharp: "fs", golang: "go", rust: "rs", ruby: "rb", kotlin: "kt", yml: "yaml", perl: "pl", haskell: "hs",
  elixir: "ex", dockerfile: "dockerfile", makefile: "mk", "objective-c": "m", objc: "m", graphql: "graphql", latex: "tex", patch: "diff",
};
/** "```js" suggests .js; no language, .txt. */
export function extensionOf(language: string): string {
  const name = language.toLowerCase();
  const known = EXTENSION[name] ?? name;
  return /^[a-z0-9]{1,12}$/.test(known) ? known : "txt";
}

const TEXT_NAME = new Set([...FORMATS, ...Object.values(EXTENSION), "yml", "jsx", "mjs", "cjs", "mts", "cts", "h", "hpp", "cc", "ini", "conf", "cfg", "toml", "env", "properties", "vue", "svelte", "scss", "less", "swift", "dart", "r", "scala", "gradle", "tsv", "srt", "vtt", "lrc", "diff", "bat", "cmd", "gitignore", "editorconfig", "jsonl", "proto", "asm", "pas", "vb", "clj", "erl", "nix", "zig", "lock", "reg"]);
export const TEXT_PREVIEW_MAX = 256 * 1024;
/** A small text file: its lines are shown in the conversation. */
export function isTextFile(name: string, type: string, size: number): boolean {
  if (size <= 0 || size > TEXT_PREVIEW_MAX || /^(image|audio|video)\//i.test(type)) return false;
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return extension ? TEXT_NAME.has(extension) : /^text\//i.test(type) || /^(dockerfile|makefile|license|readme)$/i.test(name);
}

export interface LongBlock { language: string; code: string }
const length = (text: string) => (text.length > BLOCK_MAX * 2 ? text.length : [...text].length);
const fence = () => /```(?:([A-Za-z0-9_+#.-]{1,24})[ \t]*\n)?([\s\S]*?)```/g;

/**
 * Takes the closed blocks over 500 characters out of the text. The block the caret is inside of is
 * still being written and stays (caret null: none is). At most `room` blocks go.
 */
export function takeLongBlocks(text: string, caret: number | null, room: number): { text: string; blocks: LongBlock[] } {
  const blocks: LongBlock[] = [];
  let rest = "", last = 0;
  for (const match of text.matchAll(fence())) {
    const code = match[2]!.replace(/^\n/, "").replace(/\n$/, "");
    const end = match.index + match[0].length;
    if (blocks.length >= room || length(code) <= BLOCK_MAX || (caret !== null && caret > match.index && caret < end)) continue;
    blocks.push({ language: match[1] ?? "", code });
    rest += text.slice(last, match.index).replace(/[ \t]*\n$/, "\n");
    last = end;
    if (text[last] === "\n" && (!rest || rest.endsWith("\n"))) last++;
  }
  return blocks.length ? { text: (rest + text.slice(last)).replace(/\n+$/, ""), blocks } : { text, blocks };
}

/** An odd number of fences: the last block is still open. */
export const hasOpenFence = (text: string): boolean => text.split("```").length % 2 === 0;

/** A block again, longer than its longest line of back-ticks allows? Those cannot be written as one. */
export const asBlock = ({ language, code }: LongBlock): string | null => (code.includes("```") ? null : `\`\`\`${language}\n${code}\n\`\`\``);
