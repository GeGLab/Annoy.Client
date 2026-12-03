// Torrent rooms end to end: a real Annoy app on a local-mode annoy-server. Needs a dev annoy-server
// (ANNOY_ACCOUNT_MODE=local, ANNOY_REGISTRATION=open); set ANNOY_TEST_TORRENT_SERVER to its URL to
// run. Every room here has the torrent network off, so nothing leaves this computer.
import { electron } from "./fixtures/electron-launch.ts";
import { test, expect, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import net from "node:net";
// @ts-expect-error no types; installed with webtorrent
import Wire from "bittorrent-protocol";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const SERVER = process.env.ANNOY_TEST_TORRENT_SERVER ?? "";
test.skip(!SERVER, "needs a local-mode dev annoy-server (ANNOY_TEST_TORRENT_SERVER=http://127.0.0.1:port)");
test.setTimeout(120_000);

const torrent = (name: string, tail = "", tracker = "udp://tracker.example.org:1337/announce") => Buffer.from(`d8:announce${tracker.length}:${tracker}10:created by6:mktest4:infod5:filesld6:lengthi5000e4:pathl4:docs9:readm.txteed6:lengthi90000000e4:pathl7:big.isoeee4:name${name.length}:${name}12:piece lengthi16384e6:pieces20:${"x".repeat(20)}${tail}ee`);
const file = (name: string, buffer: Buffer) => ({ name, mimeType: "application/x-bittorrent", buffer });

async function openServer(page: Page) {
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
}

async function openRoom(page: Page) {
  await openServer(page);
  const create = page.getByRole("dialog");
  await create.getByRole("radio", { name: /^Torrents/ }).click();
  await create.getByRole("radio", { name: /^Desligado/ }).click();
  await create.locator("input[maxlength='100']").fill("linux");
  await create.getByRole("button", { name: "Criar", exact: true }).click();
}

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
    await openServer(page);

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

const PIECE = 16384;
/** A peer with some pieces, answering requests after `delay`. `sent` is what the app ever gave it. */
async function peer(infoHash: string, data: Buffer, owned: number[], wanted: number, delay: () => Promise<unknown>) {
  const seen = { unchoked: false, pieces: 0, connections: 0 };
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    seen.connections++;
    sockets.add(socket);
    socket.on("error", () => undefined);
    const wire = new Wire();
    wire.on("error", () => undefined);
    socket.pipe(wire).pipe(socket);
    wire.on("handshake", () => {
      wire.handshake(infoHash, createHash("sha1").update(String(wanted)).digest("hex"));
      const bits = Buffer.alloc(1);
      for (const index of owned) bits[0]! |= 128 >> index;
      wire.bitfield(bits);
    });
    wire.on("interested", () => wire.unchoke());
    wire.on("have", (index: number) => { if (index === wanted) wire.interested(); });
    wire.on("unchoke", () => { seen.unchoked = true; wire.request(wanted, 0, PIECE, (error: Error | null) => { if (!error) seen.pieces++; }); });
    wire.on("request", (index: number, offset: number, length: number, respond: (error: Error | null, data?: Buffer) => void) =>
      void delay().then(() => respond(null, data.subarray(index * PIECE + offset, index * PIECE + offset + length))));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { address: `127.0.0.1:${(server.address() as net.AddressInfo).port}`, seen, close: () => { for (const s of sockets) s.destroy(); server.close(); } };
}

test("torrents download in the app: warning, no piece sent, existing files kept, cancel cleans up", async () => {
  const directory = await mkdtemp(join(tmpdir(), "annoy-torrents-")), folder = join(directory, "baixados"), data = join(directory, "perfil");
  await mkdir(folder); await mkdir(data);
  const content = Buffer.alloc(PIECE * 3, "annoy");
  const pieces = Buffer.concat([0, 1, 2].map((n) => createHash("sha1").update(content.subarray(n * PIECE, (n + 1) * PIECE)).digest()));
  const info = Buffer.concat([Buffer.from(`d6:lengthi${content.length}e4:name9:video.mkv12:piece lengthi${PIECE}e6:pieces60:`), pieces, Buffer.from("e")]);
  const source = Buffer.concat([Buffer.from("d4:info"), info, Buffer.from("e")]), infoHash = createHash("sha1").update(info).digest("hex");
  let release = () => {};
  const gate = new Promise<void>((done) => { release = done; });
  // One has 0 and 1 (held back) and wants piece 2; the other only has piece 2.
  const first = await peer(infoHash, content, [0, 1], 2, () => gate), second = await peer(infoHash, content, [2], 0, async () => undefined);
  await writeFile(join(folder, "video.mkv"), "mine");
  await writeFile(join(data, "torrents.json"), JSON.stringify({ version: 1, values: { folder, downloads: [] } }));
  const env = { ...process.env, ANNOY_TEST_DATA: data, ELECTRON_RENDERER_URL: "http://127.0.0.1:5178", ANNOY_TEST_TORRENT_PEERS: `${first.address},${second.address}` };
  delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ executablePath: require("electron"), args: [resolve("tests/fixtures/electron.cjs")], env });
  const proc = app.process();
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await app.evaluate(({ shell }) => { (globalThis as any).__shown = []; shell.showItemInFolder = (path: string) => { (globalThis as any).__shown.push(path); }; });
    await openRoom(page);
    const share = async (name: string, buffer: Buffer) => {
      await page.getByRole("button", { name: "Adicionar" }).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.locator("input[type=file]").setInputFiles(file(name, buffer));
      await dialog.getByRole("button", { name: "Adicionar" }).click();
      await expect(dialog).toHaveCount(0);
    };
    await share("v.torrent", source);
    const details = page.locator(".torrent-details"), alert = page.getByRole("alertdialog");
    const start = details.getByRole("button", { name: "Baixar", exact: true });

    await start.click();
    await expect(alert).toContainText("Baixar torrent?");
    await expect(alert).toContainText("Seu IP ficará visível na rede de torrents.");
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/warning.png` });
    await alert.getByRole("button", { name: "Cancelar" }).click();
    expect(first.seen.connections).toBe(0);

    // Cancelling deletes the unfinished part and nothing else.
    await start.click();
    await alert.getByRole("button", { name: "Baixar" }).click();
    await expect(details.getByText(/^33%/)).toBeVisible({ timeout: 20_000 });
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/progress.png` });
    expect((await readdir(folder)).sort()).toEqual([`.annoy-${infoHash.slice(0, 12)}`, "video.mkv"]);
    await details.getByRole("button", { name: "Cancelar download" }).click();
    await alert.getByRole("button", { name: "Cancelar download" }).click();
    await expect.poll(() => readdir(folder)).toEqual(["video.mkv"]);

    await start.click();
    await alert.getByText("Não exibir novamente").click();
    await alert.getByRole("button", { name: "Baixar" }).click();
    await expect(details.getByText(/^33%/)).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1500);
    release();
    await expect(details.getByRole("button", { name: "Mostrar na pasta" })).toBeVisible({ timeout: 20_000 });
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/done.png` });
    expect(await readFile(join(folder, "video.mkv"), "utf8")).toBe("mine");
    expect((await readFile(join(folder, "video (2).mkv"))).equals(content)).toBe(true);
    expect((await readdir(folder)).sort()).toEqual(["video (2).mkv", "video.mkv"]);
    for (const { seen } of [first, second]) expect({ unchoked: seen.unchoked, pieces: seen.pieces }).toEqual({ unchoked: false, pieces: 0 });
    await details.getByRole("button", { name: "Mostrar na pasta" }).click();
    await expect.poll(() => app.evaluate(() => (globalThis as any).__shown)).toEqual([join(folder, "video (2).mkv")]);
    // The engine ends with the last download.
    await expect.poll(() => app.evaluate(({ app }) => app.getAppMetrics().filter((m) => m.name === "Annoy torrents" || m.serviceName === "Annoy torrents").length)).toBe(0);
  } finally {
    first.close(); second.close();
    await Promise.race([app.close().catch(() => undefined), new Promise((r) => setTimeout(r, 5000))]);
    try { proc.kill("SIGKILL"); } catch { /* already gone */ }
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
