// Link previews in channels, end to end: a real Annoy app on a local-mode annoy-server that reads
// real sites. Needs a dev annoy-server (ANNOY_ACCOUNT_MODE=local, ANNOY_REGISTRATION=open) with
// internet; set ANNOY_TEST_LINK_SERVER to its URL to run. The app runs with --mute-audio.
import { electron } from "./fixtures/electron-launch.ts";
import { test, expect, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const SERVER = process.env.ANNOY_TEST_LINK_SERVER ?? "";
// Not a music video: some owners refuse players on 127.0.0.1, the address of the test page.
const VIDEO = "https://www.youtube.com/watch?v=jNQXAC9IVRw";
const REPO = "https://github.com/electron/electron";
const GAME = "https://store.steampowered.com/app/620/Portal_2/";

test.skip(!SERVER, "needs a local-mode dev annoy-server (ANNOY_TEST_LINK_SERVER=http://127.0.0.1:port)");
test.setTimeout(150_000);

async function launch(built = false) {
  const directory = await mkdtemp(join(tmpdir(), "annoy-links-"));
  const env = { ...process.env, ANNOY_TEST_DATA: directory, ELECTRON_RENDERER_URL: "http://127.0.0.1:5178" };
  delete env.ELECTRON_RUN_AS_NODE;
  // The built page (file://), as installed.
  if (built) delete (env as NodeJS.ProcessEnv).ELECTRON_RENDERER_URL;
  const app = await electron.launch({ executablePath: require("electron"), args: [resolve("tests/fixtures/electron.cjs")], env });
  const proc = app.process();
  const page = await app.firstWindow();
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

test("links become cards: carousel, player, room queue, removal and sending without them", async () => {
  const { page, close } = await launch();
  const shot = (name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  try {
    const { accountId, song } = await setUp(page, `links${Date.now().toString(36).slice(-5)}`);
    const composer = page.locator(".composer textarea");

    // Before sending: the cards above the field.
    await composer.fill(`olha ${VIDEO} ${REPO} ${GAME}`);
    await expect(page.locator(".composer-wrap .link-card")).toHaveCount(3, { timeout: 25_000 });
    await expect(page.locator(".composer-wrap .link-cards-nav")).toContainText("1/3");
    await shot("composer");
    await composer.press("Enter");

    const first = page.locator(".message").last();
    await expect(first.locator(".link-card")).toHaveCount(3, { timeout: 25_000 });
    await expect(page.locator(".composer-wrap .link-card")).toHaveCount(0);
    await expect(first.locator(".link-card").first()).toContainText("Me at the zoo");
    await expect(first.locator(".link-card-cover img").first()).toHaveJSProperty("complete", true);
    expect(await first.locator(".link-card-cover img").first().evaluate((img: HTMLImageElement) => [img.naturalWidth > 0, new URL(img.src).origin])).toEqual([true, new URL(SERVER).origin]);
    await shot("card-video");
    await first.hover();
    await first.getByRole("button", { name: "Próximo" }).click();
    await expect(first.locator(".link-cards-nav")).toContainText("2/3");
    await expect(first.locator(".link-card").nth(1)).toContainText("★");
    await shot("card-github");
    await first.getByRole("button", { name: "Próximo" }).click();
    await expect(first.locator(".link-cards-nav")).toContainText("3/3");
    await shot("card-steam");
    await first.getByRole("button", { name: "Anterior" }).click();
    await first.getByRole("button", { name: "Anterior" }).click();
    await expect(first.locator(".link-cards-nav")).toContainText("1/3");

    // The room's queue.
    await first.getByRole("button", { name: "Tocar na sala" }).click();
    await page.getByRole("menuitem", { name: "radio" }).click();
    await expect.poll(() => page.evaluate(async ({ accountId, song }) => (await (await import(/* @vite-ignore */ `${location.origin}/src/client.ts`)).apiFor(accountId).get(`/channels/${song}/playback`)).queue.length, { accountId, song })).toBe(1);

    // YouTube is contacted only after the click.
    expect(page.frames().some((f) => f.url().includes("youtube"))).toBe(false);
    await first.locator(".link-card-cover").first().click();
    const player = page.frameLocator(".link-card-player");
    await expect(player.locator("video")).toBeAttached({ timeout: 25_000 });
    await expect.poll(() => player.locator("video").evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(1);
    await shot("player");

    // Removed for everyone.
    await first.hover();
    await first.getByRole("button", { name: "Remover prévia" }).click();
    await expect(first.locator(".link-card")).toHaveCount(0);

    // Sent without them.
    await composer.fill(REPO);
    await page.getByRole("button", { name: "Enviar sem prévia" }).click({ timeout: 25_000 });
    await composer.press("Enter");
    await expect(page.locator(".message").last()).toContainText(REPO);
    await page.waitForTimeout(1500);
    await expect(page.locator(".message").last().locator(".link-card")).toHaveCount(0);

    // "Mostrar prévias" off hides every card.
    await composer.fill(GAME);
    await composer.press("Enter");
    await expect(page.locator(".message").last().locator(".link-card")).toHaveCount(1, { timeout: 25_000 });
    await page.evaluate(async () => (await import(/* @vite-ignore */ `${location.origin}/src/store.ts`)).setState((s: any) => { s.settings.linkPreviewsShow = false; }));
    await expect(page.locator(".message .link-card")).toHaveCount(0);

    await page.evaluate(async () => (await import(/* @vite-ignore */ `${location.origin}/src/store.ts`)).setState((s: any) => { s.modal = { kind: "userSettings" }; }));
    await page.getByRole("button", { name: "Aparência" }).first().click();
    const toggle = page.getByText("Mostrar prévias nas mensagens");
    await toggle.scrollIntoViewIfNeeded();
    await shot("settings");
  } finally {
    await close();
  }
});

test("the built app (file://) plays YouTube in a card's frame", async () => {
  const { page, close } = await launch(true);
  try {
    expect(page.url()).toMatch(/^file:/);
    // The same frame LinkPreviews.tsx draws; a music video, whose owner checks the referrer.
    await page.evaluate(() => {
      const frame = document.createElement("iframe");
      frame.className = "link-card-player";
      frame.allow = "autoplay; encrypted-media; fullscreen";
      frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups allow-presentation");
      frame.referrerPolicy = "strict-origin-when-cross-origin";
      frame.src = "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&playsinline=1&rel=0";
      document.body.append(frame);
    });
    await expect.poll(() => page.frameLocator(".link-card-player").locator("video").evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(1);
  } finally {
    await close();
  }
});
