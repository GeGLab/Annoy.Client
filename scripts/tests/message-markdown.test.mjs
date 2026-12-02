import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMarkdown, parseInline, plainText } from "../../src/renderer/src/features/messages/markdown.ts";
import { asBlock, extensionOf, hasOpenFence, isTextFile, takeLongBlocks } from "../../src/renderer/src/features/messages/code-files.ts";
import { formatText } from "../../src/renderer/src/features/messages/format-text.ts";
import { allowedCombo, comboOf, isShortcut, normalizeShortcuts, shortcutTaken } from "../../src/renderer/src/features/shortcuts/model.ts";

const show = (nodes) => nodes.map((n) => n.type === "text" ? n.text : n.type === "br" ? "/" : n.type === "code" ? `code(${n.text})` : n.type === "link" ? `link(${n.url}${n.children ? `|${show(n.children)}` : ""})` : n.children ? `${n.type}(${show(n.children)})` : `${n.type}(${n.id ?? n.text})`).join("");
const inline = (text) => show(parseInline(text));

test("inline marks: nested, escaped, and left alone when they are not marks", () => {
  assert.equal(inline("**a** *b* _c_ __d__ ~~e~~ `f` ||g||"), "strong(a) em(b) em(c) u(d) s(e) code(f) spoiler(g)");
  assert.equal(inline("***ambos***"), "strong(em(ambos))");
  assert.equal(inline("**a *b* c**"), "strong(a em(b) c)");
  assert.equal(inline("*a **b** c*"), "em(a strong(b) c)");
  assert.equal(inline("\\*a\\* 2 * 3 * 4 nome_de_variavel a**"), "*a* 2 * 3 * 4 nome_de_variavel a**");
  assert.equal(inline("`**a**` ``x`y``"), "code(**a**) code(x`y)");
  assert.equal(inline("¯\\_(ツ)_/¯"), "¯_(ツ)_/¯");
  assert.equal(inline("<@abc1> <#c2> @everyone"), "user(abc1) channel(c2) everyone(@everyone)");
  assert.equal(inline("||**x** https://a.example/p||"), "spoiler(strong(x) link(https://a.example/p))");
});

test("links: text may not pass for another address, and only http(s) is a link", () => {
  assert.equal(inline("[site](https://a.example/x)"), "link(https://a.example/x|site)");
  assert.equal(inline("![foto](https://a.example/x.png)"), "link(https://a.example/x.png|foto)");
  assert.equal(inline("[a](https://pt.wikipedia.org/wiki/Foo_(bar))"), "link(https://pt.wikipedia.org/wiki/Foo_(bar)|a)");
  assert.equal(inline("<https://a.example/x>, https://b.example/y."), "link(https://a.example/x), link(https://b.example/y).");
  assert.equal(inline("[x](javascript:alert(1))"), "[x](javascript:alert(1))");
  for (const fake of ["https://banco.example", "banco.com", "www.banco.com/login"]) assert.ok(!inline(`[${fake}](https://mau.example)`).includes(`|${fake}`), fake);
});

test("blocks: headings, lists, tasks, quotes, tables, rules and code", () => {
  const types = (text) => parseMarkdown(text).map((b) => b.type).join(" ");
  assert.equal(types("# a\n## b\n#c\ntexto\n---\n> q\n> r\n- i"), "heading heading text hr quote list");
  const [list] = parseMarkdown("- a\n  - b\n  - c\n- [x] d\n- [ ] e");
  assert.deepEqual(list.items.map((i) => i.checked), [null, true, false]);
  assert.equal(list.items[0].blocks[1].items.length, 2);
  assert.equal(parseMarkdown("3. a\n4. b")[0].start, 3);
  const [table] = parseMarkdown("| a | b |\n|:--|--:|\n| 1 | **2** |\n| 3 |");
  assert.deepEqual([table.align, table.rows.length, show(table.rows[0][1]), table.rows[1][1]], [["left", "right"], 2, "strong(2)", []]);
  assert.deepEqual(parseMarkdown("oi\n```c++\nint a;\n```\nfim").map((b) => b.type === "code" ? `${b.language}:${b.text}` : show(b.children)), ["oi", "c++:int a;", "fim"]);
  // What was typed as plain text keeps its lines.
  assert.equal(show(parseMarkdown("a\nb\n\nc")[0].children), "a/b//c");
  assert.equal(types("-5 graus\n1.5 litros\na | b"), "text");
});

test("previews are plain text and never tell a spoiler", () => {
  const names = { user: (id) => `@${id}`, channel: (id) => `#${id}` };
  assert.equal(plainText("# Oi **gente**\n- ||segredo||\n<@ana>", names), "Oi gente ▒▒▒▒▒ @ana");
});

test("hostile text costs little", () => {
  for (const text of ["*a ".repeat(30_000), "[".repeat(90_000), "||".repeat(45_000), "> ".repeat(40_000), "`a``".repeat(20_000), "_*~".repeat(30_000), "|-".repeat(40_000), "- ".repeat(40_000), "<".repeat(90_000), "**a".repeat(30_000), "# ".repeat(40_000), "\\".repeat(90_000)]) {
    const start = performance.now();
    parseMarkdown(text);
    assert.ok(performance.now() - start < 1500, `${text.slice(0, 8)} ${Math.round(performance.now() - start)} ms`);
  }
});

test("a closed block over 500 characters leaves the text; the one being written stays", () => {
  const long = "x".repeat(501), block = `\`\`\`js\n${long}\n\`\`\``;
  assert.deepEqual(takeLongBlocks(`olha\n${block}\nfim`, null, 10), { text: "olha\nfim", blocks: [{ language: "js", code: long }] });
  assert.equal(takeLongBlocks(`\`\`\`\n${"x".repeat(500)}\n\`\`\``, null, 10).blocks.length, 0);
  // Emoji count as one character.
  assert.equal(takeLongBlocks(`\`\`\`\n${"😀".repeat(500)}\n\`\`\``, null, 10).blocks.length, 0);
  assert.equal(takeLongBlocks(block, 20, 10).blocks.length, 0);
  assert.equal(takeLongBlocks(block, block.length, 10).blocks.length, 1);
  assert.equal(takeLongBlocks(block, null, 0).text, block);
  assert.equal(takeLongBlocks("y".repeat(3000), null, 10).blocks.length, 0);
  assert.equal(hasOpenFence("```js\nabc"), true);
  assert.equal(hasOpenFence(block), false);
  assert.equal(asBlock({ language: "js", code: long }), block);
  assert.deepEqual(["js", "Python", "c++", "", "../x"].map(extensionOf), ["js", "py", "cpp", "txt", "txt"]);
  assert.deepEqual([isTextFile("a.js", "application/octet-stream", 10), isTextFile("a.exe", "text/plain", 10), isTextFile("a.txt", "text/plain", 300 * 1024), isTextFile("a.png", "image/png", 10)], [true, false, false, false]);
});

test("formatting puts the marks, and takes them off again", () => {
  const run = (text, start, end, action) => {
    const c = formatText(text, start, end, action);
    const next = text.slice(0, c.from) + c.insert + text.slice(c.to);
    return [next, next.slice(c.start, c.end), c.start, c.end];
  };
  for (const [action, marked] of [["bold", "a **bc** d"], ["italic", "a *bc* d"], ["underline", "a __bc__ d"], ["strike", "a ~~bc~~ d"], ["code", "a `bc` d"], ["spoiler", "a ||bc|| d"]]) {
    const [next, selected, start, end] = run("a bc d", 2, 4, action);
    assert.deepEqual([next, selected], [marked, "bc"]);
    assert.deepEqual(run(next, start, end, action).slice(0, 2), ["a bc d", "bc"]);
  }
  assert.equal(run("**bc**", 2, 4, "italic")[0], "***bc***");
  assert.equal(run("***bc***", 3, 5, "italic")[0], "**bc**");
  assert.equal(run("**bc**", 0, 6, "bold")[0], "bc");
  assert.equal(run("a bc ", 1, 5, "bold")[0], "a **bc** ");
  assert.deepEqual(run("", 0, 0, "bold"), ["****", "", 2, 2]);
  assert.deepEqual(run("oi x", 3, 4, "codeBlock").slice(0, 2), ["oi \n```\nx\n```", "x"]);
  assert.equal(run("a\nb", 0, 3, "list")[0], "- a\n- b");
  assert.equal(run("> a\n> b", 0, 7, "quote")[0], "a\nb");
});

test("shortcuts: keys read from the press, unsafe or repeated ones refused", () => {
  const press = (key, mods = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
  assert.equal(comboOf(press("x", { ctrlKey: true, shiftKey: true })), "Ctrl+Shift+X");
  assert.equal(comboOf(press("b", { metaKey: true })), "Ctrl+B");
  assert.equal(comboOf(press("Shift", { shiftKey: true })), null);
  assert.equal(comboOf({ ...press("e", { ctrlKey: true, altKey: true }), getModifierState: (k) => k === "AltGraph" }), null);
  assert.deepEqual(["A", "Shift+A", "Ctrl+C", "Enter", "Ctrl+Enter", "ArrowLeft", "Ctrl+M", "Alt+1", "F6", "ArrowUp", "Ctrl+/", "Ctrl+Plus"].map(allowedCombo), [false, false, false, false, false, false, true, true, true, true, true, true]);
  assert.deepEqual(normalizeShortcuts({ bold: "Ctrl+M", italic: "A", search: "Ctrl+K", other: "Ctrl+J" }), { bold: "Ctrl+M" });
  assert.deepEqual(normalizeShortcuts({ bold: "Ctrl+I" }), {});
  // Two actions may swap keys.
  assert.deepEqual(normalizeShortcuts({ bold: "Ctrl+I", italic: "Ctrl+B" }), { bold: "Ctrl+I", italic: "Ctrl+B" });
  assert.equal(shortcutTaken({}, "bold", "Ctrl+K"), "search");
  assert.equal(isShortcut(press("m", { ctrlKey: true }), { bold: "Ctrl+M" }, "bold"), true);
  assert.equal(isShortcut(press("b", { ctrlKey: true }), { bold: "Ctrl+M" }, "bold"), false);
});
