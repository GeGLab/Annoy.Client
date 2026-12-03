// Reports of files and torrents end to end: a real Annoy app on a local-mode annoy-server. Needs a dev
// annoy-server (ANNOY_ACCOUNT_MODE=local, ANNOY_REGISTRATION=open); set ANNOY_TEST_TORRENT_SERVER to its
// URL to run. The torrent room has the torrent network off, so nothing leaves this computer.
import { electron } from "./fixtures/electron-launch.ts";
import { test, expect, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const SERVER = process.env.ANNOY_TEST_TORRENT_SERVER ?? "";
test.skip(!SERVER, "needs a local-mode dev annoy-server (ANNOY_TEST_TORRENT_SERVER=http://127.0.0.1:port)");
test.setTimeout(120_000);

/** A community with a files room holding one file and a torrent room holding one magnet; opens the torrent room. */
async function prepare(page: Page) {
  await page.evaluate(async ({ url, username }) => {
    const origin = location.origin;
    const api = await import(/* @vite-ignore */ `${origin}/src/api.ts`);
    const g = await import(/* @vite-ignore */ `${origin}/src/auth/servers.ts`);
    const c = await import(/* @vite-ignore */ `${origin}/src/client.ts`);
    const { getState } = await import(/* @vite-ignore */ `${origin}/src/store.ts`);
    const account = g.toAccount(url, await api.fetchInfo(url), await api.authenticate(url, "register", { username, password: `senha forte ${username} 2026`, displayName: username }));
    c.addAccount(account);
    const until = async (ready: () => unknown) => { for (let i = 0; i < 300 && !ready(); i++) await new Promise((r) => setTimeout(r, 100)); if (!ready()) throw new Error("timeout"); };
    await until(() => getState().instances[account.id]?.status === "ready");
    const client = c.apiFor(account.id);
    const server = await client.post("/servers", { name: "Denúncias" });
    const files = await client.post(`/servers/${server.id}/channels`, { name: "arquivos", type: "files" });
    const torrents = await client.post(`/servers/${server.id}/channels`, { name: "torrents", type: "torrent", torrentNetwork: "off" });
    await client.uploadMessage(files.id, "", [new File(["conteúdo"], "filme.mkv")], () => undefined);
    await client.post(`/channels/${torrents.id}/torrents`, { magnet: `magnet:?xt=urn:btih:${"cd".repeat(20)}&dn=jogo` });
    c.navigate({ kind: "server", accountId: account.id, serverId: server.id, channelId: torrents.id });
    (window as any).__openFiles = () => c.navigate({ kind: "server", accountId: account.id, serverId: server.id, channelId: files.id });
  }, { url: SERVER, username: `r${Date.now().toString(36)}` });
}

test("reports: send with a reason, review in the community settings, keep and delete", async () => {
  const directory = await mkdtemp(join(tmpdir(), "annoy-reports-"));
  const env = { ...process.env, ANNOY_TEST_DATA: directory, ELECTRON_RENDERER_URL: "http://127.0.0.1:5178" };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ executablePath: require("electron"), args: [resolve("tests/fixtures/electron.cjs")], env });
  const proc = app.process();
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await prepare(page);

    // A torrent: the reason is required, details are optional.
    await page.locator(".torrent-name", { hasText: "jogo" }).click();
    await page.locator(".torrent-details").getByRole("button", { name: "Denunciar" }).click();
    let dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Os moderadores da comunidade e o dono do servidor veem seu nome, o motivo e o item.")).toBeVisible();
    const send = dialog.locator("form").getByRole("button", { name: "Denunciar" });
    await expect(send).toBeDisabled();
    await dialog.getByRole("radio", { name: "Direitos autorais" }).click();
    await dialog.getByLabel("Detalhes (opcional)").fill("Jogo à venda");
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/report-dialog.png` });
    await send.click();
    await expect(page.getByText("Denúncia enviada.")).toBeVisible();
    await page.locator(".torrent-details").getByRole("button", { name: "Denunciar" }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: "Outro" }).click();
    await dialog.locator("form").getByRole("button", { name: "Denunciar" }).click();
    await expect(page.getByText("Você já denunciou este item.")).toBeVisible();

    // The community menu leads moderators to the reports.
    await page.locator(".server-menu-trigger").click();
    await page.getByRole("menuitem", { name: /Denúncias/ }).click();
    const settings = page.locator(".server-settings-modal");
    const item = settings.locator(".report-item", { hasText: "jogo" });
    await expect(item).toContainText("Direitos autorais");
    await expect(item).toContainText("Jogo à venda");
    await expect(item.locator(".report-hidden")).toHaveCount(0);
    await settings.getByLabel("Denúncias para ocultar").fill("1");
    await settings.getByRole("button", { name: "Salvar" }).click();
    await expect(item.locator(".report-hidden")).toBeVisible();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/report-settings.png` });
    await page.keyboard.press("Escape");
    await expect(page.locator(".torrent-name", { hasText: "jogo" }).locator(".report-hidden")).toBeVisible();

    // Kept: it shows again for everyone; the report is gone.
    await page.locator(".server-menu-trigger").click();
    await page.getByRole("menuitem", { name: /Denúncias/ }).click();
    await item.getByRole("button", { name: "Manter" }).click();
    await expect(settings.getByText("Nenhuma denúncia.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".torrent-name", { hasText: "jogo" }).locator(".report-hidden")).toHaveCount(0);

    // A file: reported from its row and deleted from the settings.
    await page.evaluate(() => (window as any).__openFiles());
    await page.getByRole("button", { name: "Denunciar filme.mkv" }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: "Vírus ou arquivo perigoso" }).click();
    await dialog.locator("form").getByRole("button", { name: "Denunciar" }).click();
    await expect(page.locator(".file-row.is-hidden")).toBeVisible();
    await page.locator(".server-menu-trigger").click();
    await page.getByRole("menuitem", { name: /Denúncias/ }).click();
    await settings.locator(".report-item", { hasText: "filme.mkv" }).getByRole("button", { name: "Apagar" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Apagar" }).click();
    await expect(settings.getByText("Nenhuma denúncia.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".file-row")).toHaveCount(0);
  } finally {
    await Promise.race([app.close().catch(() => undefined), new Promise((r) => setTimeout(r, 5000))]);
    try { proc.kill("SIGKILL"); } catch { /* already gone */ }
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
