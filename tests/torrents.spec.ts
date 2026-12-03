// Torrent rooms end to end: a real Annoy app on a local-mode annoy-server. Needs a dev annoy-server
// (ANNOY_ACCOUNT_MODE=local, ANNOY_REGISTRATION=open); set ANNOY_TEST_TORRENT_SERVER to its URL to
// run. Every room here has the torrent network off, so nothing leaves this computer.
import { electron } from "./fixtures/electron-launch.ts";
import { test, expect } from "@playwright/test";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const SERVER = process.env.ANNOY_TEST_TORRENT_SERVER ?? "";
test.skip(!SERVER, "needs a local-mode dev annoy-server (ANNOY_TEST_TORRENT_SERVER=http://127.0.0.1:port)");
test.setTimeout(120_000);

const torrent = (name: string, tail = "", tracker = "udp://tracker.example.org:1337/announce") => Buffer.from(`d8:announce${tracker.length}:${tracker}10:created by6:mktest4:infod5:filesld6:lengthi5000e4:pathl4:docs9:readm.txteed6:lengthi90000000e4:pathl7:big.isoeee4:name${name.length}:${name}12:piece lengthi16384e6:pieces20:${"x".repeat(20)}${tail}ee`);
const file = (name: string, buffer: Buffer) => ({ name, mimeType: "application/x-bittorrent", buffer });

test("torrent room: create with a network choice, share files and magnets, two views, private twice", async () => {
  const directory = await mkdtemp(join(tmpdir(), "annoy-torrents-"));
  const env = { ...process.env, ANNOY_TEST_DATA: directory, ELECTRON_RENDERER_URL: "http://127.0.0.1:5178" };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ executablePath: require("electron"), args: [resolve("tests/fixtures/electron.cjs")], env });
  const proc = app.process();
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await app.evaluate(({ shell, session }) => {
      (globalThis as any).__opened = [];
      (globalThis as any).__saved = [];
      shell.openExternal = async (url: string) => { (globalThis as any).__opened.push(url); };
      session.defaultSession.on("will-download", (event, item) => { (globalThis as any).__saved.push(item.getFilename()); event.preventDefault(); });
    });
    await page.evaluate(async ({ url, username }) => {
      const origin = location.origin;
      const api = await import(/* @vite-ignore */ `${origin}/src/api.ts`);
      const g = await import(/* @vite-ignore */ `${origin}/src/auth/servers.ts`);
      const c = await import(/* @vite-ignore */ `${origin}/src/client.ts`);
      const { getState, setState } = await import(/* @vite-ignore */ `${origin}/src/store.ts`);
      const account = g.toAccount(url, await api.fetchInfo(url), await api.authenticate(url, "register", { username, password: `senha forte ${username} 2026`, displayName: username }));
      c.addAccount(account);
      const until = async (ready: () => unknown) => { for (let i = 0; i < 300 && !ready(); i++) await new Promise((r) => setTimeout(r, 100)); if (!ready()) throw new Error("timeout"); };
      await until(() => getState().instances[account.id]?.status === "ready");
      const server = await c.apiFor(account.id).post("/servers", { name: "Servidor de torrents" });
      c.navigate({ kind: "server", accountId: account.id, serverId: server.id, channelId: null });
      await until(() => getState().instances[account.id].serverStates[server.id]);
      setState((s: any) => { s.modal = { kind: "createChannel", accountId: account.id, serverId: server.id, parentId: null, type: "text" }; });
    }, { url: SERVER, username: `t${Date.now().toString(36)}` });

    const create = page.getByRole("dialog");
    await expect(create.getByText("Trackers e peers veem o IP deste servidor.")).toHaveCount(0);
    await create.getByRole("radio", { name: /^Torrents/ }).click();
    await expect(create.getByText("Trackers e peers veem o IP deste servidor.")).toBeVisible();
    await expect(create.getByRole("radio", { name: /^Completo/ })).toBeChecked();
    await create.getByRole("radio", { name: /^Desligado/ }).click();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/create.png` });
    await create.locator("input[maxlength='100']").fill("linux");
    await create.getByRole("button", { name: "Criar", exact: true }).click();
    await expect(page.getByText("Nenhum torrent ainda")).toBeVisible();

    const add = async () => { await page.getByRole("button", { name: "Adicionar" }).first().click(); return page.getByRole("dialog"); };
    let dialog = await add();
    await dialog.locator("input[type=file]").setInputFiles(file("a.torrent", torrent("distro")));
    await dialog.getByLabel("Descrição").fill("Versão nova");
    await dialog.getByRole("button", { name: "Adicionar" }).click();
    const details = page.locator(".torrent-details");
    await expect(details.getByText("Versão nova")).toBeVisible();
    await expect(details.getByText("docs/readm.txt")).toBeVisible();
    await expect(details.getByText("udp://tracker.example.org:1337/announce")).toBeVisible();
    await details.getByRole("button", { name: "Abrir magnet" }).click();
    await expect.poll(() => app.evaluate(() => (globalThis as any).__opened[0])).toMatch(/^magnet:\?xt=urn:btih:[a-f0-9]{40}&dn=distro/);
    await details.getByRole("button", { name: "Baixar .torrent" }).click();
    await expect.poll(() => app.evaluate(() => (globalThis as any).__saved)).toEqual(["distro.torrent"]);

    // The same one again, then a pasted magnet.
    dialog = await add();
    await dialog.locator("input[type=file]").setInputFiles(file("b.torrent", torrent("distro")));
    await dialog.getByRole("button", { name: "Adicionar" }).click();
    await expect(dialog.getByText("Este torrent já está na sala.")).toBeVisible();
    await dialog.getByRole("button", { name: "Remover arquivo" }).click();
    await dialog.getByRole("textbox").first().fill(`magnet:?xt=urn:btih:${"ab".repeat(20)}&dn=colado`);
    await dialog.getByRole("button", { name: "Adicionar" }).click();
    await expect(page.locator(".torrent-name", { hasText: "colado" })).toBeVisible();
    await expect(details.getByText("Sem lista de arquivos: só o que está no magnet.")).toBeVisible();

    // Private: refusing either dialog publishes nothing.
    dialog = await add();
    await dialog.locator("input[type=file]").setInputFiles(file("p.torrent", torrent("secreto", "7:privatei1e")));
    await dialog.getByRole("button", { name: "Adicionar" }).click();
    const alert = page.getByRole("alertdialog");
    await expect(alert).toContainText("Torrent de tracker privado");
    await alert.getByRole("button", { name: "Continuar" }).click();
    await expect(alert).toContainText("Publicar mesmo assim?");
    await alert.getByRole("button", { name: "Cancelar" }).click();
    await expect(page.locator(".torrent-name", { hasText: "secreto" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Adicionar" }).click();
    await alert.getByRole("button", { name: "Continuar" }).click();
    await alert.getByRole("button", { name: "Publicar" }).click();
    await expect(page.locator(".torrent-name", { hasText: "secreto" })).toBeVisible();

    await page.locator(".torrent-name", { hasText: "distro" }).click();
    await expect(details.getByText("docs/readm.txt")).toBeVisible();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/table.png` });
    await page.getByRole("button", { name: "Lista + painel lateral" }).click();
    await expect(page.locator(".torrents-side h2")).toHaveText("distro");
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/panel.png` });
    await page.locator(".torrent-item", { hasText: "colado" }).click();
    await details.getByRole("button", { name: "Apagar" }).click();
    await alert.getByRole("button", { name: "Apagar" }).click();
    await expect(page.locator(".torrent-item")).toHaveCount(2);
  } finally {
    await Promise.race([app.close().catch(() => undefined), new Promise((r) => setTimeout(r, 5000))]);
    try { proc.kill("SIGKILL"); } catch { /* already gone */ }
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
