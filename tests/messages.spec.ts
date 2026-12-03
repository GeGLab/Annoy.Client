// Markdown of messages, keyboard shortcuts and long code blocks, in a real Annoy app on a local-mode
// annoy-server (the same as tests/link-previews.spec.ts): set ANNOY_TEST_LINK_SERVER to its URL to run.
import { electron } from "./fixtures/electron-launch.ts";
import { test, expect, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const SERVER = process.env.ANNOY_TEST_LINK_SERVER ?? "";
test.skip(!SERVER, "needs a local-mode dev annoy-server (ANNOY_TEST_LINK_SERVER=http://127.0.0.1:port)");
test.setTimeout(150_000);

async function launch() {
  const directory = await mkdtemp(join(tmpdir(), "annoy-messages-"));
  const env = { ...process.env, ANNOY_TEST_DATA: directory, ELECTRON_RENDERER_URL: "http://127.0.0.1:5178" };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ executablePath: require("electron"), args: [resolve("tests/fixtures/electron.cjs")], env });
  const proc = app.process();
  const page = await app.firstWindow();
  page.on("console", (m) => { if (m.text().includes("code colors")) console.log(m.text()); });
  await page.emulateMedia({ reducedMotion: "reduce" });
  return { page, close: async () => {
    await Promise.race([app.close().catch(() => undefined), new Promise((r) => setTimeout(r, 5000))]);
    try { proc.kill("SIGKILL"); } catch { /* already gone */ }
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } };
}

async function setUp(page: Page, username: string) {
  return page.evaluate(async ({ url, username }) => {
    const origin = location.origin;
    const api = await import(/* @vite-ignore */ `${origin}/src/api.ts`);
    const g = await import(/* @vite-ignore */ `${origin}/src/auth/servers.ts`);
    const c = await import(/* @vite-ignore */ `${origin}/src/client.ts`);
    const { getState } = await import(/* @vite-ignore */ `${origin}/src/store.ts`);
    const account = g.toAccount(url, await api.fetchInfo(url), await api.authenticate(url, "register", { username, password: `senha forte ${username} 2026`, displayName: username }));
    c.addAccount(account);
    const until = async (ready: () => unknown) => { for (let i = 0; i < 300 && !ready(); i++) await new Promise((r) => setTimeout(r, 100)); if (!ready()) throw new Error("timeout"); };
    await until(() => getState().instances[account.id]?.status === "ready");
    const server = await c.apiFor(account.id).post("/servers", { name: "Servidor de links" });
    for (const [name, type] of [["links", "text"], ["radio", "song"]]) await c.apiFor(account.id).post(`/servers/${server.id}/channels`, { name, type });
    const channels = () => getState().instances[account.id].serverStates[server.id]?.channels ?? [];
    await until(() => (c.navigate({ kind: "server", accountId: account.id, serverId: server.id, channelId: null }), channels().some((ch: any) => ch.type === "song") && channels().some((ch: any) => ch.name === "links")));
    const text = channels().find((ch: any) => ch.name === "links").id, song = channels().find((ch: any) => ch.type === "song").id;
    c.navigate({ kind: "server", accountId: account.id, serverId: server.id, channelId: text });
    return { accountId: account.id as string, song: song as string };
  }, { url: SERVER, username });
}

async function openChannel(page: Page) {
  await setUp(page, `msg${Date.now().toString(36).slice(-5)}`);
  const composer = page.locator(".composer textarea");
  await expect(composer).toBeEnabled();
  return composer;
}
const send = async (page: Page, text: string) => {
  const composer = page.locator(".composer textarea"), before = await page.locator(".message").count();
  await composer.fill(text);
  await composer.press("Enter");
  await expect(page.locator(".message")).toHaveCount(before + 1);
  return page.locator(".message").last();
};
/** A real paste event: the clipboard of the computer stays as it is. */
const paste = (page: Page, text: string) => page.locator(".composer textarea").evaluate((el, value) => {
  const data = new DataTransfer();
  data.setData("text/plain", value);
  el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}, text);

test("messages draw Markdown: headings, lists, tables, colored code, spoilers and honest links", async () => {
  const { page, close } = await launch();
  try {
    await openChannel(page);
    const message = await send(page, "# Título\n- um\n  - dois\n- [x] feito\n\n| a | b |\n|---|--:|\n| 1 | **2** |\n\n||segredo|| e [site](https://example.com/x)\n```js\nconst a = \"<b>oi</b>\"; // fim\n```");
    await expect(message.locator(".md-h1")).toHaveText("Título");
    await expect(message.locator(".md ul ul li")).toHaveText("dois");
    await expect(message.locator("input[type=checkbox]")).toBeChecked();
    await expect(message.locator("td strong")).toHaveText("2");
    await expect(message.getByRole("link", { name: "site" })).toHaveAttribute("title", "https://example.com/x");
    // Colored by the language, and the code is never markup.
    await expect(message.locator(".code-block pre span[class^=mtk]").first()).toBeVisible({ timeout: 30_000 });
    expect(await message.locator(".code-block pre").textContent()).toBe('const a = "<b>oi</b>"; // fim');
    expect(await message.locator(".code-block pre b").count()).toBe(0);
    const spoiler = message.locator(".spoiler");
    await expect(spoiler).not.toHaveClass(/shown/);
    await spoiler.click();
    await expect(spoiler).toHaveClass(/shown/);
    await page.screenshot({ path: test.info().outputPath("m1-markdown.png") });
  } finally { await close(); }
});

test("formatting keys, the selection bar, undo, editing with the up arrow, and keys the person changed", async () => {
  const { page, close } = await launch();
  try {
    const composer = await openChannel(page);
    await composer.fill("oi gente");
    await composer.press("Control+a");
    await expect(page.locator(".format-bar")).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("m2-bar.png") });
    await composer.press("Control+b");
    await expect(composer).toHaveValue("**oi gente**");
    await composer.press("Control+z");
    await expect(composer).toHaveValue("oi gente");
    await composer.press("Control+a");
    await page.locator(".format-bar").getByRole("button", { name: "Itálico" }).click();
    await expect(composer).toHaveValue("*oi gente*");
    await composer.press("Enter");
    await expect(page.locator(".message em")).toHaveText("oi gente");
    await send(page, "segunda");
    // With text in the field the arrow only moves the caret.
    await composer.fill("rascunho");
    await composer.press("ArrowUp");
    await expect(page.locator(".edit-box")).toHaveCount(0);
    await composer.fill("");
    await composer.press("ArrowUp");
    const edit = page.locator(".edit-box textarea");
    await expect(edit).toBeFocused();
    await expect(edit).toHaveValue("segunda");
    await edit.pressSequentially(" editada");
    await edit.press("Enter");
    await expect(page.locator(".message").last()).toContainText("segunda editada");
    await expect(composer).toBeFocused();

    await composer.press("Control+/");
    await expect(page.locator(".shortcuts-modal")).toContainText("Negrito");
    await page.screenshot({ path: test.info().outputPath("m3-list.png") });
    await page.getByRole("button", { name: "Trocar atalhos" }).click();
    await page.getByRole("button", { name: /^Negrito: / }).click();
    await page.keyboard.press("Control+i");
    await expect(page.getByText("Já usado em: Itálico")).toBeVisible();
    await page.keyboard.press("Control+m");
    await expect(page.getByRole("button", { name: "Negrito: Ctrl+M" })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("m4-settings.png") });
    await page.locator(".settings-savebar").getByRole("button").last().click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("annoy.settings") ?? "{}").shortcuts)).toEqual({ bold: "Ctrl+M" });
    await page.keyboard.press("Escape");
    await composer.fill("x");
    await composer.press("Control+a");
    await composer.press("Control+b");
    await expect(composer).toHaveValue("x");
    await composer.press("Control+m");
    await expect(composer).toHaveValue("**x**");
  } finally { await close(); }
});

test("a code block over 500 characters becomes a file: name, format, back to text, and its lines in the chat", async () => {
  const { page, close } = await launch();
  try {
    const composer = await openChannel(page);
    const code = Array.from({ length: 30 }, (_, i) => `const linha${i} = "valor número ${i}";`).join("\n");
    await composer.fill("olha isso ");
    await paste(page, `\`\`\`js\n${code}\n\`\`\``);
    const name = page.getByLabel("Nome do arquivo");
    await expect(name).toHaveValue("codigo.js");
    await expect(composer).toHaveValue(/^olha isso ?$/);
    await page.screenshot({ path: test.info().outputPath("m5-pending.png") });
    await page.getByRole("button", { name: "Voltar para texto" }).click();
    await expect(composer).toHaveValue(new RegExp("```js\\nconst linha0"));
    await expect(page.locator(".pending-file")).toHaveCount(0);

    // Longer than a message can be: nothing is cut.
    await composer.fill("");
    const long = Array.from({ length: 400 }, (_, i) => `print("linha ${i}")`).join("\n");
    await paste(page, `\`\`\`python\n${long}\n\`\`\``);
    await expect(name).toHaveValue("codigo.py");
    await page.getByRole("button", { name: "Formato do arquivo" }).click();
    await page.getByRole("menuitem", { name: ".md", exact: true }).click();
    await expect(name).toHaveValue("codigo.md");
    await name.fill("meu script.xyz.py");
    await name.press("Enter");
    await composer.press("Enter");
    const file = page.locator(".text-file");
    await expect(file).toContainText("meu script.xyz.py");
    await expect(file.locator(".text-file-line")).toHaveCount(8);
    await expect(file.locator("span[class^=mtk]").first()).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: test.info().outputPath("m6-file.png") });
    await file.getByRole("button", { name: "Expandir" }).click();
    await expect(file.locator(".text-file-line")).toHaveCount(400);
    await expect(file.locator(".text-file-line").last()).toContainText('print("linha 399")');

    // Typed: the block leaves when it is closed, not while it is written.
    await composer.fill(`\`\`\`\n${"a".repeat(600)}\n\`\``);
    await expect(page.locator(".pending-file")).toHaveCount(0);
    await composer.press("End");
    await composer.pressSequentially("`");
    await expect(name).toHaveValue("codigo.txt");
    await expect(composer).toHaveValue("");
  } finally { await close(); }
});

test("the field grows with its text up to 12 lines; past that its edge is pulled until the text fits", async () => {
  const { page, close } = await launch();
  try {
    const composer = await openChannel(page);
    const height = async () => Math.round((await composer.boundingBox())!.height);
    const edge = page.locator(".composer .field-edge");
    const one = await height();
    await composer.fill("a\nb\nc");
    expect(await height()).toBeGreaterThan(one + 30);
    await expect(edge).toHaveCount(0);
    await composer.fill(Array.from({ length: 18 }, (_, i) => `linha ${i}`).join("\n"));
    const auto = await height();
    const line = await composer.evaluate((el) => Number.parseFloat(getComputedStyle(el).lineHeight));
    expect(Math.floor(auto / line)).toBe(12);
    expect(auto).toBeLessThan(await page.evaluate(() => innerHeight * 0.38));
    const box = (await edge.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 60, { steps: 4 });
    expect(await height()).toBe(auto + 60);
    await page.screenshot({ path: test.info().outputPath("m7-field.png") });
    // Not past the text.
    await page.mouse.move(x, y - 500, { steps: 4 });
    await page.mouse.up();
    expect(await composer.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    expect(await height()).toBeLessThan(450);
    await composer.press("End");
    await composer.press("Enter");
    await expect(composer).toHaveValue("");
    expect(await height()).toBe(one);
  } finally { await close(); }
});
