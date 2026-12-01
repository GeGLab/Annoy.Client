import {electron} from './fixtures/electron-launch.ts';
import {uiReactionFixture, uiSendFixture} from "./fixtures/ui-reactions.ts";
import { globalAuthFixture } from "./fixtures/global-auth.ts";
import { test, expect,  type Page, type WebSocketRoute } from "@playwright/test";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, basename, resolve, join } from "node:path";

const require = createRequire(import.meta.url);
const capture = resolve(".impeccable/review");

test("slash preview lists installed commands, fills without sending and respects channel permissions", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    const steam = { id: "steamprofiler", name: "SteamProfiler", scopes: ["server", "dm"], runtime: { type: "http" }, commands: [{ name: "steam", description: "Steam profile card or comparison", usage: "profile <id> | versus <id1> <id2>" }] };
    let writes = 0, reads = 0;
    await page.route("https://experience.test/api/servers/server/integrations", async route => { reads++; await route.fulfill({ json: [{ integration: steam }] }); });
    await page.route("https://experience.test/api/channels/general/messages", async route => {
      if (route.request().method() === "POST") writes++;
      await route.fulfill({ json: {} });
    });
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.instances.test.instance = { ...s.instances.test.instance, integrations: true }; });
    });
    const input = page.getByRole("textbox", { name: "Conversar em #geral" });
    await input.fill("/");
    const menu = page.getByRole("listbox", { name: "Comandos" });
    await expect(menu.getByRole("option")).toHaveCount(2);
    await expect(menu).toContainText("/steam profile <id>");
    await expect(menu).toContainText("/steam versus <id1> <id2>");
    await page.screenshot({ path: join(capture, "slash-preview-dark.png") });
    await input.press("ArrowDown");
    await input.press("Enter");
    await expect(input).toHaveValue("/steam versus ");
    await expect(menu).toHaveCount(0);
    await expect(page.locator(".command-hint")).toContainText("/steam versus <id1> <id2>");
    expect(writes).toBe(0);
    await input.fill("/steam p");
    await expect(menu.getByRole("option")).toHaveCount(1);
    await input.press("Tab");
    await expect(input).toHaveValue("/steam profile ");
    await input.fill("/steam profile gordziilla");
    await expect(menu).toHaveCount(0);
    await input.press("Enter");
    await expect.poll(() => writes).toBe(1);
    await expect(input).toHaveValue("");
    await input.fill("/");
    await expect(menu).toBeVisible();
    await input.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(input).toHaveValue("/");
    await input.fill("/ste");
    await expect(menu).toBeVisible();
    expect(reads).toBe(2);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        const server = s.instances.test.serverStates.server;
        server.server.ownerId = "another-person";
        for (const role of server.roles) role.permissions = 1 | 2; // View and send, without Use integrations.
      });
    });
    await expect(menu).toHaveCount(0);
    await expect(input).toHaveValue("/ste");
  } finally { await close(); }
});

test("Steam profile commands send what was typed and ask for a linked Steam when no profile is given", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    const steam = { id: "steamprofiler", name: "SteamProfiler", summary: "", scopes: ["server", "dm"], runtime: { type: "http" }, profile: { connection: "steam", image: "https://steamprofiler.test/{id}.png" }, commands: [{ name: "steam", description: "Steam profile card or comparison", usage: "profile <id> | versus <id1> <id2>" }] };
    const sent: string[] = [];
    await page.route("https://experience.test/api/servers/server/integrations", (route) => route.fulfill({ json: [{ integration: steam }] }));
    await page.route("https://experience.test/api/channels/general/messages", async (route) => {
      if (route.request().method() === "POST") sent.push(route.request().postData() ?? "");
      await route.fulfill({ json: {} });
    });
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.instances.test.instance = { ...s.instances.test.instance, integrations: true }; });
    });
    const input = page.getByRole("textbox", { name: "Conversar em #geral" });
    await input.fill("/steam profile gordziilla");
    await expect(page.getByRole("listbox", { name: "Comandos" })).toHaveCount(0);
    await input.press("Enter");
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toContain("/steam profile gordziilla");
    // No profile means "mine": without a Steam linked to the Annoy account nothing is sent and the draft stays.
    await input.fill("/steam profile");
    await input.press("Enter"); // picks the suggestion
    await expect(input).toHaveValue("/steam profile ");
    await input.press("Enter");
    await expect(page.getByText("Conecte a sua Steam (Configurações → Atividade) para usar o comando sem informar o perfil.")).toBeVisible();
    await expect(input).toHaveValue("/steam profile ");
    expect(sent.length).toBe(1);
  } finally { await close(); }
});

test("rooms reorder by drag and drop, into categories, and names repeat only across types or places", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    const moves: { id: string; body: unknown }[] = [];
    await page.route(/https:\/\/experience\.test\/api\/channels\/[^/]+\/move$/, async (route) => {
      moves.push({ id: route.request().url().split("/").at(-2)!, body: route.request().postDataJSON() });
      await route.fulfill({ json: {} });
    });
    const sidebar = page.locator(".channel-scroll");
    const row = (name: string) => sidebar.locator(".channel", { hasText: name }).first();
    const item = (name: string) => sidebar.locator("li", { has: page.locator(":scope > .channel", { hasText: name }) });
    // An older server (no channelOrder) keeps the list fixed.
    await expect(row("geral")).toBeVisible();
    await expect(item("geral")).not.toHaveAttribute("draggable", "true");
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        const inst = s.instances.test;
        inst.instance = { ...inst.instance, channelOrder: true };
        inst.serverStates.server.channels.push(
          { id: "cat", serverId: "server", name: "Categoria", type: "category", topic: "", position: 2, parentId: null, overwrites: [] },
          { id: "memes", serverId: "server", name: "memes", type: "text", topic: "", position: 3, parentId: "cat", overwrites: [] },
        );
      });
    });
    const order = async () => (await sidebar.locator(".channel:not(.server-bot-link) .channel-name, .category-toggle").allTextContents()).map((t) => t.trim());
    await expect.poll(order).toEqual(["geral", "Sala de conversa", "Categoria", "memes"]);
    // The voice room above "geral".
    await item("Sala de conversa").dragTo(row("geral"), { targetPosition: { x: 20, y: 3 } });
    await expect.poll(() => moves.length).toBe(1);
    expect(moves[0]).toEqual({ id: "voice", body: { parentId: null, beforeId: "general" } });
    await expect.poll(order).toEqual(["Sala de conversa", "geral", "Categoria", "memes"]);
    // "geral" into the category, at its end.
    await item("geral").dragTo(sidebar.locator(".category-header", { hasText: "Categoria" }));
    await expect.poll(() => moves.length).toBe(2);
    expect(moves[1]).toEqual({ id: "general", body: { parentId: "cat", beforeId: null } });
    await expect.poll(order).toEqual(["Sala de conversa", "Categoria", "memes", "geral"]);
    // A text room named like another one in the same category is refused before asking the server.
    await page.evaluate(async () => {
      const { openModal } = await import(/* @vite-ignore */ `${location.origin}/src/components/ui.tsx`);
      openModal({ kind: "createChannel", accountId: "test", serverId: "server", parentId: "cat", type: "text" });
    });
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox").first().fill("Memes");
    await expect(dialog.getByRole("alert")).toHaveText("Já existe uma sala desse tipo com esse nome aqui.");
    await dialog.getByRole("radio").nth(1).click();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await page.screenshot({ path: join(capture, "channel-order.png") });
  } finally { await close(); }
});

test("the cover's + creates rooms and categories, and text- or voice-only categories take only their rooms", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    const created: Record<string, unknown>[] = [];
    await page.route("https://experience.test/api/servers/server/channels", async (route) => {
      const body = route.request().postDataJSON();
      created.push(body);
      await route.fulfill({ json: { id: `new-${created.length}`, serverId: "server", topic: "", position: 9, overwrites: [], ...body } });
    });
    const moves: unknown[] = [];
    await page.route(/https:\/\/experience\.test\/api\/channels\/[^/]+\/move$/, async (route) => { moves.push(route.request().postDataJSON()); await route.fulfill({ json: {} }); });
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        const inst = s.instances.test;
        inst.instance = { ...inst.instance, channelOrder: true, categoryKinds: true };
        inst.serverStates.server.channels.push(
          { id: "voz", serverId: "server", name: "Voz", type: "category", categoryKind: "voice", topic: "", position: 2, parentId: null, overwrites: [] },
          { id: "texto", serverId: "server", name: "Texto", type: "category", categoryKind: "text", topic: "", position: 3, parentId: null, overwrites: [] },
        );
      });
    });
    // The + next to the server name: create a room or a category, never an invite.
    const plus = page.locator(".live-community-summary").getByRole("button", { name: "Criar sala ou categoria" });
    await plus.click();
    await expect(page.getByRole("menuitem")).toHaveText(["Criar sala", "Criar categoria"]);
    await page.getByRole("menuitem", { name: "Criar categoria" }).click();
    let dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox").first().fill("Jogatina");
    await dialog.getByRole("combobox", { name: "Tipo da categoria" }).click();
    await page.getByRole("option", { name: "Só voz" }).click();
    await expect(dialog).toContainText("Voz e cinema");
    await page.screenshot({ path: join(capture, "category-kind.png") });
    await dialog.getByRole("button", { name: "Criar", exact: true }).click();
    await expect.poll(() => created.length).toBe(1);
    expect(created[0]).toMatchObject({ name: "Jogatina", type: "category", parentId: null, categoryKind: "voice" });
    // A room: the category list only has the categories that take its kind.
    await plus.click();
    await page.getByRole("menuitem", { name: "Criar sala" }).click();
    dialog = page.getByRole("dialog");
    const categoryOptions = async () => {
      await dialog.getByRole("combobox").click();
      await expect(page.getByRole("option").first()).toBeVisible();
      const names = (await page.getByRole("option").allTextContents()).map((t) => t.trim());
      await page.keyboard.press("Escape");
      await expect(page.getByRole("option")).toHaveCount(0);
      return names;
    };
    expect(await categoryOptions()).toEqual(["Sem categoria", "Texto"]);
    await dialog.getByRole("radio", { name: /Voz/ }).first().click();
    expect(await categoryOptions()).toEqual(["Sem categoria", "Voz"]);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // Opened from a voice-only category, the room starts as voice.
    await page.locator(".category-header", { hasText: "Voz" }).hover();
    await page.locator(".category-header", { hasText: "Voz" }).getByRole("button").nth(1).click();
    await expect(page.getByRole("dialog").getByRole("radio", { name: /Voz/ }).first()).toBeChecked();
    await page.keyboard.press("Escape");
    // A text room dragged onto a voice-only category stays where it is.
    const sidebar = page.locator(".channel-scroll");
    await sidebar.locator("li", { has: page.locator(":scope > .channel", { hasText: "geral" }) }).dragTo(sidebar.locator(".category-header", { hasText: "Voz" }));
    await sidebar.locator("li", { has: page.locator(":scope > .channel", { hasText: "geral" }) }).dragTo(sidebar.locator(".category-header", { hasText: "Texto" }));
    await expect.poll(() => moves).toEqual([{ parentId: "texto", beforeId: null }]);
  } finally { await close(); }
});

test("without Manage channels the cover has no + button", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await expect(page.locator(".live-community-summary")).toContainText("online");
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.instances.test.serverStates.server.permissions = 1 | 2 | 1024; });
    });
    await expect(page.locator(".live-community-summary button")).toHaveCount(0);
  } finally { await close(); }
});

test("a page playing in a room follows its slot when the channel bar is resized", async () => {
  const { app, page, close } = await launch();
  try {
    await seed(page);
    // Every position the native page is given, as the main process receives it.
    await app.evaluate(({ ipcMain }) => {
      const seen: { slot: string; rect: { x: number; width: number } }[] = [];
      (globalThis as any).__bounds = seen;
      ipcMain.on("theater:bounds", (_event, slot, rect) => seen.push({ slot, rect }));
    });
    const item = { id: "page", url: "https://example.invalid/watch", title: "Página", kind: "site", addedBy: "person", addedAt: "2026-11-16T10:00:00Z" };
    await page.route("https://experience.test/api/channels/cinema/playback**", (route) => route.fulfill({ json: { channelId: "cinema", queue: [item], currentId: "page", paused: false, position: 0, updatedAt: Date.now(), serverTime: Date.now(), autoplay: true } }));
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      const { openChannel } = await import(/* @vite-ignore */ `${location.origin}/src/client.ts`);
      setState((s: any) => {
        s.settings.channelsWidth = 240;
        s.instances.test.serverStates.server.channels.push({ id: "cinema", serverId: "server", name: "cinema", type: "theater", topic: "", position: 5, parentId: null, overwrites: [] });
      });
      openChannel("test", "server", "cinema");
    });
    const lastX = () => app.evaluate(() => {
      const seen = ((globalThis as any).__bounds as { slot: string; rect: { x: number; width: number } }[]).filter((b) => b.slot === "theater" && b.rect.width > 0);
      return seen.at(-1)?.rect.x ?? null;
    });
    // Like the music room's video: a slot of fixed size, which a wider bar only moves.
    await page.addStyleTag({ content: ".theater-view { flex: none !important; width: 400px !important; height: 225px !important; }" });
    await expect.poll(lastX).not.toBeNull();
    const before = (await lastX())!;
    // Wider channel bar: the slot moves right (its size may not change at all).
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.settings.channelsWidth = 340; });
    });
    await expect.poll(lastX).toBeGreaterThanOrEqual(before + 90);
    const slot = await page.locator(".theater-view, .theater-slot, [data-theater-slot]").first().boundingBox().catch(() => null);
    if (slot) expect(Math.abs((await lastX())! - Math.round(slot.x))).toBeLessThanOrEqual(1);
  } finally { await close(); }
});

test("large integration cards use the conversation width and still open in the image viewer", async () => {
  const { page, close } = await launch();
  try {
    // The native Windows runner can start at a smaller logical size due to DPI.
    // Use a defined desktop viewport for the large-card geometry assertion.
    await page.setViewportSize({ width: 1320, height: 840 });
    await seed(page);
    const { Resvg } = await import("@resvg/resvg-js");
    const image = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1390"><rect width="1600" height="1390" fill="#121b2e"/><text x="100" y="180" fill="white" font-size="68">Player comparison</text></svg>').render().asPng();
    await page.route("https://experience.test/versus.png", route => route.fulfill({ contentType: "image/png", body: image }));
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        const first = s.instances.test.messages.general.items[0];
        first.integration = { id: "steamprofiler", name: "SteamProfiler", iconUrl: null };
        first.attachments = [{ id: "versus", filename: "comparison.png", contentType: "image/png", size: 100000, url: "https://experience.test/versus.png" }];
        first.content = "Two profiles · 42 games in common";
      });
    });
    const card = page.locator(".integration-message .attachment-image");
    await expect(card.locator("img")).toBeVisible();
    await expect.poll(async () => (await card.boundingBox())?.width ?? 0).toBeGreaterThan(460);
    await card.click();
    await expect(page.locator(".image-viewer")).toBeVisible();
  } finally { await close(); }
});

test("the Annoy profile stays identical across friends, DMs, linked servers and settings", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.route("https://cdn.experience.test/i/**", async route => route.fulfill({ contentType: "image/png", body: await readFile("build/icon.png") }));
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        s.accounts[0].annoy = { serverId: "linked-server", identity: "identity" };
        // Deliberately different login data: it is not the public profile. The server knows only the Annoy ID.
        s.global.name = "login-name";
        s.global.id = "annoy-person";
        const linked = { id: "person", annoyId: "annoy-person" };
        s.instances.test.user = linked;
        for (const state of Object.values(s.instances.test.serverStates) as any[]) for (const m of state.members) if (m.user.id === "person") m.user = linked;
        const me = { id: "annoy-person", username: "gordziilla", displayName: "Gordziilla", avatar: "own-photo", bio: "My Annoy biography", banner: null, accentColor: null, dmKey: null, dmKeyVersion: null };
        const other = { ...me, id: "friend", username: "friend", displayName: "Friend", avatar: null };
        // An offline server must not change which identity the app displays.
        s.social.status = "offline";
        s.social.me = me;
        s.social.profiles = { [me.id]: me, friend: other };
        s.social.dms = [{ id: "cloud-dm", recipientId: "friend", store: { mine: false, theirs: false }, lastMessageId: null }];
        s.social.threads["cloud-dm"] = { loaded: true, items: [], hasMoreRemote: false };
        s.view = { kind: "home", accountId: "test", dmId: null };
      });
    });
    const identity = page.locator(".user-panel .user-identity");
    const assertProfile = async () => {
      await expect(identity.locator("strong")).toHaveText("Gordziilla");
      await expect(identity).toContainText("@gordziilla");
      await expect(identity.locator("img")).toHaveAttribute("src", "https://cdn.experience.test/i/own-photo");
    };
    await assertProfile();
    // These are the two navigation paths in the reported screenshots.
    await page.locator(".channel.dm").filter({ hasText: "Friend" }).click();
    await assertProfile();
    await page.screenshot({ path: join(capture, "annoy-profile-dm.png") });
    await page.locator(".channel").filter({ hasText: "Amigos" }).first().click();
    await assertProfile();
    await page.screenshot({ path: join(capture, "annoy-profile-friends.png") });
    await page.evaluate(async () => (await import(/* @vite-ignore */ `${location.origin}/src/client.ts`)).openServer("test", "server"));
    await assertProfile();
    // The member list reads the same Annoy profile, by Annoy ID: never a server copy.
    await expect(page.locator(".member").filter({ hasText: "Gordziilla" }).first()).toBeVisible();
    await expect(page.locator(".member").filter({ hasText: "Gordziilla" }).first().locator("img")).toHaveAttribute("src", "https://cdn.experience.test/i/own-photo");
    await identity.click();
    await expect(page.locator(".self-profile .member-card-name")).toHaveText("Gordziilla");
    await expect(page.locator(".self-profile .profile-bio")).toHaveText("My Annoy biography");
    // The card is clearly its own surface over the sidebar, and only "Editar perfil" stays in it.
    const surfaces = () => page.evaluate(() => {
      const rgb = (element: Element) => getComputedStyle(element).backgroundColor.match(/\d+(\.\d+)?/g)!.slice(0, 3).map(Number);
      const card = document.querySelector(".self-profile")!, panel = document.querySelector(".user-panel")!.closest(".resizable-panel, .channels, aside") ?? document.querySelector(".user-panel")!;
      const [a, b] = [rgb(card), rgb(panel)];
      return { difference: a.reduce((sum, value, index) => sum + Math.abs(value - b[index]!), 0), border: getComputedStyle(card).borderTopWidth };
    });
    const surface = await surfaces();
    expect(surface.difference).toBeGreaterThanOrEqual(24);
    expect(surface.border).toBe("1px");
    await expect(page.locator(".self-profile").getByRole("button", { name: /Editar perfil/ })).toBeVisible();
    await expect(page.locator(".self-profile").getByRole("button", { name: /Trocar de conta/ })).toHaveCount(0);
    await page.screenshot({ path: join(capture, "self-profile-card-dark.png") });
    await page.evaluate(async () => { const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); setState((s: any) => { s.settings.theme = "light"; }); });
    expect((await surfaces()).difference).toBeGreaterThanOrEqual(24);
    await page.screenshot({ path: join(capture, "self-profile-card-light.png") });
    await page.evaluate(async () => { const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); setState((s: any) => { s.settings.theme = "dark"; }); });
    await page.keyboard.press("Escape");
    await page.locator(".user-panel").getByRole("button", { name: "Configurações", exact: true }).click();
    await expect(page.locator(".settings-identity strong")).toHaveText("Gordziilla");
    await expect(page.locator(".settings-identity img")).toHaveAttribute("src", "https://cdn.experience.test/i/own-photo");
    await expect(page.locator(".cloud-profile-head img")).toHaveAttribute("src", "https://cdn.experience.test/i/own-photo");
    await page.screenshot({ path: join(capture, "annoy-profile-settings.png") });
    // Switching accounts stays available in the user settings.
    await expect(page.locator(".settings-shell").getByRole("button", { name: /Trocar de conta/ })).toBeVisible();
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        s.modal = null;
        // An edit of the Annoy profile updates usersannoy's answer (social.profiles), the one source.
        s.social.me.displayName = "Updated Annoy name";
        s.social.me.avatar = "updated-photo";
        s.social.profiles["annoy-person"] = { ...s.social.profiles["annoy-person"], displayName: "Updated Annoy name", avatar: "updated-photo" };
      });
    });
    await expect(identity.locator("strong")).toHaveText("Updated Annoy name");
    await expect(identity.locator("img")).toHaveAttribute("src", "https://cdn.experience.test/i/updated-photo");
    // Independent local accounts still display their own profile.
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        delete s.accounts[0].annoy;
        s.instances.test.user = { id: "person", username: "old-server-name", profile: { displayName: "Old server profile", avatarUrl: null } };
      });
    });
    await expect(identity.locator("strong")).toHaveText("Old server profile");
    await expect(identity).toContainText("@old-server-name");
    await expect(identity.locator("img")).toHaveCount(0);
  } finally { await close(); }
});

test("clicking a friend's name or row opens the conversation, not only the message bubble", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        const me = { id: "annoy-person", username: "gordziilla", displayName: "Gordziilla", avatar: null, bio: null, banner: null, accentColor: null, dmKey: null, dmKeyVersion: null };
        const other = { ...me, id: "friend", username: "bruna", displayName: "Bruna" };
        s.social.status = "ready";
        s.social.me = me;
        s.social.profiles = { [me.id]: me, friend: other };
        s.social.relationships = [{ user: other, status: "friend", nickname: null }];
        s.social.presences = { friend: { status: "online", activities: [] } };
        s.social.dms = [{ id: "cloud-dm", recipientId: "friend", store: { mine: false, theirs: false }, lastMessageId: null }];
        s.social.threads["cloud-dm"] = { loaded: true, items: [], hasMoreRemote: false };
        s.view = { kind: "home", accountId: null, dmId: null };
      });
    });
    // The Home sidebar heading names the place plainly, without a decorative mark.
    await expect(page.locator(".live-personal-heading > strong")).toHaveText("Seu Annoy");
    await page.locator(".live-personal-heading").screenshot({ path: join(capture, "home-heading-dark.png") });
    const openDm = () => page.evaluate(async () => (await import(/* @vite-ignore */ `${location.origin}/src/store.ts`)).getState().view.dmId ?? null);
    const backToFriends = async () => {
      await page.evaluate(async () => { const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); setState((s: any) => { s.view = { kind: "home", accountId: null, dmId: null }; }); });
      await expect(page.locator(".friend").filter({ hasText: "Bruna" })).toBeVisible();
      expect(await openDm()).toBeNull();
    };
    const row = page.locator(".friend").filter({ hasText: "Bruna" });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "Mensagem para Bruna", exact: true }).click();
    await expect.poll(openDm).toBe("cloud-dm");
    await backToFriends();
    // Anywhere on the row that is not one of its own buttons.
    await row.locator(".friend-names > .muted").click();
    await expect.poll(openDm).toBe("cloud-dm");
    await backToFriends();
    await row.getByRole("button", { name: "Mensagem para Bruna", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect.poll(openDm).toBe("cloud-dm");
    await backToFriends();
    // Unfriending is no longer a button on the row: it lives last in the friend's menu.
    await expect(row.getByRole("button", { name: "Desfazer amizade" })).toHaveCount(0);
    await expect(row.getByRole("button", { name: /Editar apelido/ })).toHaveCount(0);
    const menu = page.getByRole("menu", { name: "Opções de Bruna" });
    await row.locator(".friend-names > .muted").click({ button: "right" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem").last()).toHaveText("Desfazer amizade");
    await page.keyboard.press("Escape");
    expect(await openDm()).toBeNull();
    await row.getByRole("button", { name: "Opções de Bruna", exact: true }).click();
    await expect(menu.getByRole("menuitem")).toHaveText(["Mensagem", "Ligar para Bruna", "Chamada de vídeo com Bruna", "Editar apelido de Bruna", "Desfazer amizade"]);
    await page.screenshot({ path: join(capture, "friend-menu-dark.png") });
    await menu.getByRole("menuitem", { name: "Desfazer amizade" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("Desfazer a amizade com Bruna?");
    await confirm.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(row).toBeVisible();
    // Picking from the menu never also opens the conversation behind it.
    expect(await openDm()).toBeNull();
  } finally { await close(); }
});

async function fullyInside(page: Page, selector: string, top = 12) {
  let observed:unknown;
  await expect
    .poll(async () => {
      const box = await page.locator(selector).boundingBox(),
        viewport = page.viewportSize();
      observed={selector,box,viewport,top};
      return (
        !!box &&
        !!viewport &&
        box.x >= 12 &&
        box.y >= top &&
        box.x + box.width <= viewport.width - 12 &&
        box.y + box.height <= viewport.height - 12
      );
    })
    .toBe(true).catch(error=>{throw new Error(`${error.message}\n${JSON.stringify(observed)}`);});
}
async function launch({ fakeMedia = false, packaged = false } = {}) {
  const root = resolve(tmpdir()),
    data = await mkdtemp(join(root, "annoy-experience-"));
  const auth = await globalAuthFixture();
  const env = { ...process.env, ANNOY_GLOBAL_URL: auth.url, ANNOY_TEST_DATA: data, ELECTRON_RENDERER_URL: "http://127.0.0.1:5178", ANNOY_CDN_URL: "https://cdn.experience.test" };
  delete env.ELECTRON_RUN_AS_NODE;
  if (packaged) delete (env as Partial<typeof env>).ELECTRON_RENDERER_URL;
  const app = await electron.launch({ executablePath: require("electron"), args: [...(fakeMedia ? ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] : []), resolve("tests/fixtures/electron.cjs")], env });
  const page = await app.firstWindow();
  await auth.keepAuthenticated(page);
  if(fakeMedia)await app.evaluate(({dialog})=>{dialog.showMessageBox=async(...args:any[])=>{const options=args.at(-1);if(options.message!=='Permitir media?')throw new Error('Unexpected native permission');return {response:1,checkboxChecked:false};};});
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".welcome")).toBeVisible();
  await page.evaluate(() => window.annoy?.activity.configure({ games: false, music: false, development: false }));
  await mkdir(capture, { recursive: true });
  const close = async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((window) => window.destroy())).catch(() => undefined);
    await app.close();
    await auth.close();
    if (dirname(data) !== root || !basename(data).startsWith("annoy-experience-")) throw new Error("Unsafe test directory");
    await rm(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  return { app, page, close };
}

async function seed(page: Page, onSocket?: (socket: WebSocketRoute) => void) {
  await page.routeWebSocket("wss://experience.test/gateway", (socket) => onSocket?.(socket));
  await page.route("https://experience.test/api/**", (route) => route.fulfill({ contentType: "application/json", body: "[]" }));
  await page.route("https://experience.test/image.png", async (route) =>
    route.fulfill({ contentType: "image/png", body: await readFile("build/icon.png") }),
  );
  await page.evaluate(async () => {
    const { addAccount } = await import(/* @vite-ignore */ `${location.origin}/src/client.ts`);
    const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
    const user = { id: "person", username: "tester", profile: { displayName: "Pessoa de teste", avatarUrl: null } };
    const server = { id: "server", name: "Comunidade de teste", ownerId: "person", iconUrl: null };
    addAccount({ id: "test", url: "https://experience.test", userId: "person", token: "synthetic", instanceName: "Instância de teste" });
    setState((s: any) => {
      const inst = s.instances.test;
      inst.status = "ready";
      inst.user = user;
      inst.servers = [server];
      inst.serverStates.server = {
        server,
        channels: [
          {
            id: "general",
            serverId: "server",
            name: "geral",
            type: "text",
            topic: "Conversa de teste",
            position: 0,
            parentId: null,
            overwrites: [],
          },
          {
            id: "voice",
            serverId: "server",
            name: "Sala de conversa",
            type: "voice",
            topic: "",
            position: 1,
            parentId: null,
            overwrites: [],
          },
        ],
        members: [{ user, nick: null, presence: "online", roleIds: ["server"], joinedAt: new Date().toISOString() }],
        roles: [{ id: "server", serverId: "server", name: "Membros", permissions: 2147483647, position: 0, color: null }],
        voiceStates: [],
        permissions: 2147483647,
      };
      inst.messages.general = {
        hasMore: false,
        loading: false,
        items: [
          {
            id: "message",
            author: user,
            channelId: "general",
            content: "Arquivos sintéticos para testar o player do Annoy.",
            createdAt: new Date().toISOString(),
            editedAt: null,
            replyToId: null,
            mentionsEveryone: false,
            mentionIds: [],
            attachments: [
              { id: "image", filename: "imagem.png", contentType: "image/png", size: 1000, url: "https://experience.test/image.png" },
              { id: "audio", filename: "silencio.wav", contentType: "audio/wav", size: 96044, url: "https://experience.test/audio.wav" },
              {
                id: "video",
                filename: "video-teste.webm",
                contentType: "video/webm",
                size: 2000,
                url: "https://experience.test/video.webm",
              },
            ],
          },
        ],
      };
      s.settings.voiceBarMode = "always";
      s.view = { kind: "server", accountId: "test", serverId: "server", channelId: "general" };
    });
  });
  await expect(page.locator(".chat-header h1")).toHaveText("geral");
}

test("live redesign opens real community invites, activity conversations and discovered servers", async () => {
  const { page, close } = await launch();
  const invites: unknown[] = [];
  try {
    await seed(page);
    await page.route("https://experience.test/api/servers/server/invites", route => {
      invites.push(route.request().postDataJSON());
      return route.fulfill({ json: { code: "real-invite", serverId: "server" } });
    });
    await expect(page.locator(".live-community-identity")).toContainText("Comunidade de teste");
    await expect(page.locator(".live-community-summary")).toContainText("1 online");
    await expect(page.locator(".live-room-card")).toContainText("Sala de conversa");
    await expect(page.locator(".live-room-card")).toContainText("Puxa uma cadeira");
    await page.locator(".live-conversation-welcome").getByRole("button", { name: "Traga sua galera" }).click();
    // Before an invite exists there is nothing to copy: a plain hint, no squeezed button.
    const share = page.locator(".invite-share");
    await expect(share.locator(".invite-code-empty")).toHaveText("Gere um convite para compartilhar");
    await expect(share.getByRole("button")).toHaveCount(0);
    await page.screenshot({ path: join(capture, "invite-modal-empty-dark.png") });
    await page.getByRole("button", { name: "Gerar convite", exact: true }).click();
    await expect(page.locator(".invite-code")).toHaveText("real-invite");
    expect(invites).toEqual([{ expiresInHours: 168, maxUses: null }]);
    const inviteLayout = () => page.locator(".invite-modal").evaluate((modal: HTMLElement) => {
      const copy = modal.querySelector<HTMLElement>(".invite-copy")!, address = modal.querySelector<HTMLElement>(".invite-address")!;
      const box = modal.getBoundingClientRect(), copyBox = copy.getBoundingClientRect(), addressBox = address.getBoundingClientRect();
      return { copyOneLine: copyBox.height <= 44 && copyBox.width >= 70, addressInside: addressBox.right <= box.right && addressBox.left >= box.left, noOverflow: modal.scrollWidth <= modal.clientWidth };
    });
    await expect.poll(inviteLayout).toEqual({ copyOneLine: true, addressInside: true, noOverflow: true });
    await expect(page.locator(".invite-share").getByRole("button", { name: /Copiar/ })).toBeVisible();
    await page.screenshot({ path: join(capture, "invite-modal-ready-dark.png") });
    await page.setViewportSize({ width: 940, height: 620 });
    await fullyInside(page, ".invite-modal");
    await expect.poll(inviteLayout).toEqual({ copyOneLine: true, addressInside: true, noOverflow: true });
    await page.screenshot({ path: join(capture, "invite-modal-ready-minimum.png") });
    await page.keyboard.press("Escape");
    await page.screenshot({ path: join(capture, "redesign-live-community.png") });
    await page.getByRole("button", { name: "Ocultar boas-vindas" }).click();
    await expect(page.locator(".live-conversation-welcome")).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Conversar em #geral" })).toBeVisible();
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      const { navigate } = await import(/* @vite-ignore */ `${location.origin}/src/client.ts`);
      setState((s: any) => {
        const inst = s.instances.test;
        const friend = { id: "friend", username: "friend", profile: { displayName: "Amiga conectada", avatarUrl: null } };
        inst.relationships = [{ user: friend, status: "friend" }];
        inst.presences.friend = "online";
        inst.activities.friend = [{ kind: "game", provider: "steam", name: "Jogo em andamento" }];
        inst.dms = [{ id: "real-dm", recipients: [friend] }];
        inst.messages["real-dm"] = { items: [], loading: false, hasMore: false };
      });
      navigate({ kind: "home", accountId: "test", dmId: null });
    });
    await expect(page.locator(".live-friends-greeting")).toContainText("Pessoa de teste");
    await expect(page.locator(".live-activity-game")).toContainText("Jogo em andamento");
    await expect(page.locator(".live-online-pill")).toHaveText("1 online");
    await page.screenshot({ path: join(capture, "redesign-live-friends.png") });
    await page.locator(".live-activity-game").click();
    await expect(page.locator(".chat-header h1")).toHaveText("Amiga conectada");
    await page.route("https://experience.test/api/servers?**", route => route.fulfill({ json: { servers: [{ id: "server", name: "Comunidade de teste", ownerId: "person", iconUrl: null }], total: 1, nextCursor: null } }));
    await page.locator(".directory-tab:not(.store-tab)").click();
    await expect(page.locator(".live-directory-welcome")).toBeVisible();
    await expect(page.locator(".server-directory-card")).toHaveCount(1);
    await page.screenshot({ path: join(capture, "redesign-live-directory.png") });
    await page.locator(".server-directory-card").click();
    await expect(page.locator(".chat-header h1")).toHaveText("geral");
  } finally { await close(); }
});

function silence() {
  const result = Buffer.alloc(96044);
  result.write("RIFF", 0);
  result.writeUInt32LE(result.length - 8, 4);
  result.write("WAVEfmt ", 8);
  result.writeUInt32LE(16, 16);
  result.writeUInt16LE(1, 20);
  result.writeUInt16LE(1, 22);
  result.writeUInt32LE(8000, 24);
  result.writeUInt32LE(16000, 28);
  result.writeUInt16LE(2, 32);
  result.writeUInt16LE(16, 34);
  result.write("data", 36);
  result.writeUInt32LE(result.length - 44, 40);
  return result;
}

/** The Annoy emoji set on cdnannoy: two stickers. Returns the list of requested URLs. */
async function annoySetFixture(page: Page) {
  const requests: string[] = [];
  const png = await readFile("src/renderer/public/icon.png");
  const image = (n: number) => `https://cdn.experience.test/i/${String(n).repeat(40)}.png`;
  await page.route("https://cdn.experience.test/**", (route) => {
    const url = route.request().url();
    requests.push(url);
    if (url.endsWith("/v1/emojis")) return route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*", etag: '"emojis-1"' }, body: JSON.stringify({ version: "1", items: [{ id: "cat", name: "Gato", kind: "sticker", url: image(1), size: 96, animated: false }, { id: "dog", name: "Cachorro", kind: "sticker", url: image(2), size: 200, animated: true }] }) });
    if (url.startsWith("https://cdn.experience.test/i/")) return route.fulfill({ contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: png });
    return route.fulfill({ status: 404, body: "" });
  });
  return requests;
}

test("native idle, manual presence and member profile file activity", async () => {
  const { page, app, close } = await launch();
  const ops: any[] = [];
  let socket: WebSocketRoute;
  const nativeIdle = async (seconds: number) => app.evaluate(({ ipcMain }, seconds) => {
    ipcMain.removeHandler("system:idle"); ipcMain.handle("system:idle", () => seconds);
  }, seconds);
  try {
    await nativeIdle(601);
    await seed(page, (ws) => { socket = ws; ws.onMessage((raw) => {
      const op = JSON.parse(String(raw)); ops.push(op);
      if (op.op === "presence") socket.send(JSON.stringify({ t: "PRESENCE_UPDATE", d: { userId: "person", presence: op.status && op.status !== "online" ? op.status : op.idle ? "idle" : "online" } }));
    }); });
    // Older servers must not prevent the local OS-idle indicator from working.
    await expect(page.locator(".user-identity .presence-idle")).toBeVisible();
    await nativeIdle(0); await page.mouse.move(600, 200);
    // The native idle probe polls every five seconds; allow a complete polling cycle.
    await expect(page.locator(".user-identity .presence-online")).toBeVisible({ timeout: 10_000 });
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        s.instances.test.instance = { presenceStatus: true, manualPresence: true };
        // A local account: its bio is in the server's profile for it.
        s.instances.test.user.profile.bio = "Minha biografia na lista de membros.";
        s.instances.test.serverStates.server.members[0].user.profile.bio = s.instances.test.user.profile.bio;
        s.desktopActivity = { supported: true, error: null, activities: [{ kind: "development", provider: "vscode", name: "Annoy.Client", project: "Annoy.Client", file: "package.json", language: "json" }] };
      });
    });
    await page.getByRole("button", { name: "Abrir meu perfil", exact: true }).click();
    const selectStatus = async (label: string) => {
      await page.getByRole("combobox", { name: "Meu status", exact: true }).click();
      await page.getByRole("option", { name: label, exact: true }).click();
    };
    await selectStatus("Ausente");
    await expect.poll(() => ops.filter((op) => op.op === "presence").at(-1)?.status).toBe("idle");
    await expect(page.locator(".user-identity .presence-idle")).toBeVisible();
    await selectStatus("Não incomodar");
    await expect(page.locator(".user-identity .presence-dnd")).toBeVisible();
    await page.evaluate(() => { const original = AudioContext.prototype.createOscillator; (window as any).cueCount = 0; AudioContext.prototype.createOscillator = function () { (window as any).cueCount++; return original.call(this); }; });
    socket!.send(JSON.stringify({ t: "MESSAGE_CREATE", d: { id: "dnd-message", channelId: "general", author: { id: "other", username: "other", profile: { displayName: "Other", avatarUrl: null } }, content: "Mensagem silenciosa", createdAt: new Date().toISOString(), editedAt: null, attachments: [], replyToId: null, mentionIds: [], mentionsEveryone: false } }));
    await expect(page.getByText("Mensagem silenciosa", { exact: true })).toBeAttached();
    expect(await page.evaluate(() => (window as any).cueCount)).toBe(0);
    await selectStatus("Aparecer como offline");
    await expect(page.locator(".user-identity .presence-offline")).toBeVisible();
    await expect.poll(() => ops.filter((op) => op.op === "activity").at(-1)?.activities).toEqual([]);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("annoy.settings")!).manualPresence)).toBe("offline");
    await selectStatus("Online");
    await expect(page.locator(".user-identity .presence-online")).toBeVisible();
    await nativeIdle(601);
    await expect(page.locator(".user-identity .presence-idle")).toBeVisible({ timeout: 10_000 });
    await nativeIdle(0);
    await expect(page.locator(".user-identity .presence-online")).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: join(capture, "manual-presence-profile.png") });
    await page.keyboard.press("Escape");
    await page.locator(".members .member").first().click();
    const card = page.getByRole("dialog", { name: "Perfil de Pessoa de teste", exact: true });
    await expect(card).toContainText("Minha biografia na lista de membros.");
    await expect(card).toContainText("package.json");
    await expect(card.locator(".activity-artwork .provider-json")).toBeVisible();
    await expect.poll(() => card.locator(".activity-artwork img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await expect(card.locator(".activity-provider .provider-vscode")).toBeVisible();
    await page.screenshot({ path: join(capture, "member-json-activity-dark.png") });
    await page.evaluate(async () => { const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); setState((s: any) => { s.settings.theme = "light"; }); });
    await page.screenshot({ path: join(capture, "member-json-activity-light.png") });
  } finally { await close(); }
});

test("attachment previews, compact call bar, profile activity and shared voice controls", async () => {
  const { page, app, close } = await launch();
  try {
    await seed(page);
    await page.locator('input[type="file"]').setInputFiles([
      { name: "Anexo com nome muito longo para verificar tamanho sem quebra.png", mimeType: "image/png", buffer: await readFile("build/icon.png") },
      { name: "video.webm", mimeType: "video/webm", buffer: await readFile("tests/fixtures/flower.webm") },
      { name: "audio.wav", mimeType: "audio/wav", buffer: silence() },
    ]);
    await expect(page.locator(".pending-preview img")).toBeVisible();
    await expect.poll(() => page.locator(".pending-preview img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect.poll(() => page.locator(".pending-preview video").evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThan(0);
    await expect(page.locator(".pending-preview audio")).toBeVisible();
    await expect(page.locator(".pending-file-size").first()).toHaveCSS("white-space", "nowrap");
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      const create = AudioContext.prototype.createOscillator;
      (window as any).cueCount = 0;
      AudioContext.prototype.createOscillator = function () { (window as any).cueCount++; return create.call(this); };
      setState((s: any) => {
        s.voice = { accountId: "test", serverId: "server", channelId: "voice", status: "connected", canStream: false, camera: false, screen: false };
        s.desktopActivity = { supported: true, error: null, activities: [{ kind: "music", provider: "spotify", name: "Faixa de teste", artist: "Artista" }] };
      });
    });
    await expect(page.locator(".voice-status-bar")).toHaveCSS("height", "36px");
    await expect(page.locator(".rail-settings")).toHaveCount(0);
    await page.getByRole("button", { name: "Desativar áudio", exact: true }).click();
    await expect(page.getByRole("button", { name: "Ativar microfone", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Ativar áudio", exact: true }).click();
    await expect(page.getByRole("button", { name: "Silenciar microfone", exact: true })).toHaveAttribute("aria-pressed", "false");
    await page.getByRole("button", { name: "Silenciar microfone", exact: true }).click();
    await page.getByRole("button", { name: "Ativar microfone", exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).cueCount)).toBe(8);
    await page.screenshot({ path: join(capture, "composer-previews-call-dark.png") });
    await page.getByRole("button", { name: "Abrir meu perfil", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Meu perfil", exact: true })).toContainText("Faixa de teste");
    const card = (await page.locator(".self-profile").boundingBox())!;
    const identity = (await page.locator(".user-identity").boundingBox())!;
    expect(card.y + card.height).toBeLessThan(identity.y);
    await page.screenshot({ path: join(capture, "self-profile-activity-dark.png") });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Configurações", exact: true }).click();
    await page.getByRole("button", { name: "Barra e abas", exact: true }).click();
    await page.getByRole("switch", { name: "Mostrar barra da chamada", exact: true }).uncheck();
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    await expect(page.locator(".voice-status-bar")).toHaveCount(0);
    await page.getByRole("button", { name: "Voz e vídeo", exact: true }).click();
    await page.screenshot({ path: join(capture, "settings-voice-organized-dark.png") });
    await page.getByRole("button", { name: "Aparência", exact: true }).click();
    await page.getByRole("button", { name: "Claro", exact: true }).click();
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    await page.getByRole("button", { name: "Voz e vídeo", exact: true }).click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(940, 620));
    await expect.poll(() => page.locator(".settings-content").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: join(capture, "settings-voice-organized-light-minimum.png") });
    await page.getByRole("button", { name: "Fechar", exact: true }).click();
    await page.screenshot({ path: join(capture, "composer-previews-light-minimum.png") });
    await page.getByRole("button", { name: /^Remover Anexo/ }).click();
    await expect(page.locator(".pending-file")).toHaveCount(2);
  } finally { await close(); }
});

test("call membership sounds, stable participants, status icons and channel switching", async () => {
  const { page, close } = await launch();
  const methods: string[] = [];
  let socket: WebSocketRoute;
  let currentChannel: string | null = null;
  const state = (userId: string, channelId: string, extra = {}) => ({ userId, serverId: "server", channelId, selfMute: false, selfDeaf: false, serverMute: false, speaking: false, video: false, screen: false, ...extra });
  const update = (userId: string, value: unknown) => socket.send(JSON.stringify({ t: "VOICE_STATE_UPDATE", d: { userId, serverId: "server", state: value } }));
  try {
    await seed(page, (ws) => {
      socket = ws;
      ws.onMessage((raw) => {
        const message = JSON.parse(String(raw));
        if (message.op !== "voice") return;
        methods.push(message.method);
        if (message.method === "join") {
          currentChannel = message.data.channelId;
          update("person", state("person", currentChannel!));
        } else if (message.method === "leave") {
          currentChannel = null;
          update("person", null);
        }
        ws.send(JSON.stringify({ t: "VOICE_REPLY", d: { id: message.id, ok: true, data: {} } }));
      });
    });
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      const { VoiceSession } = await import(/* @vite-ignore */ `${location.origin}/src/voice.ts`);
      const { gatewayFor } = await import(/* @vite-ignore */ `${location.origin}/src/client.ts`);
      // Keep real client/gateway lifecycle, replacing only hardware/SFU negotiation.
      VoiceSession.prototype.start = async function () { await gatewayFor("test")!.voice("join", { channelId: this.channelId }); };
      const create = AudioContext.prototype.createOscillator;
      (window as any).callTones = 0;
      AudioContext.prototype.createOscillator = function () { (window as any).callTones++; return create.call(this); };
      setState((s: any) => {
        const server = s.instances.test.serverStates.server;
        server.channels.push({ ...server.channels[1], id: "other-voice", name: "Outra chamada" });
        for (const id of ["friend", "visitor"]) server.members.push({ ...server.members[0], user: { id, username: id, profile: { displayName: id === "friend" ? "Amiga na chamada" : "Visitante", avatarUrl: null } } });
        s.instances.test.relationships = [{ user: server.members[1].user, status: "friend" }];
        s.instances.test.activities.friend = [{ kind: "music", provider: "spotify", name: "Faixa de teste" }];
      });
    });
    const tones = () => page.evaluate(() => (window as any).callTones);
    const users = page.locator(".voice-user");
    await page.locator(".channel.voice").filter({ hasText: "Sala de conversa" }).click();
    // Voice is end-to-end encrypted by default: no transport-only consent is asked.
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect.poll(tones).toBe(3); // Local join, without a second cue for our gateway echo.
    update("friend", state("friend", "voice", { selfMute: true, selfDeaf: true, video: true, screen: true }));
    await expect.poll(tones).toBe(10); // Join plus the four-note screen-sharing cue.
    const friend = users.filter({ hasText: "Amiga na chamada" });
    await expect(friend.getByRole("img")).toHaveCount(5);
    await friend.hover();
    await friend.getByRole("button", { name: "Ações de voz de Amiga na chamada" }).click();
    await expect(page.getByRole("menuitem", { name: "Silenciar no servidor", exact: true })).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: "Desconectar da voz", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    update("visitor", state("visitor", "voice"));
    await expect.poll(tones).toBe(13);
    await expect(users.locator(".voice-user-name")).toHaveText(["Pessoa de teste", "Amiga na chamada", "Visitante"]);
    update("person", state("person", "voice", { speaking: true }));
    update("friend", state("friend", "voice", { speaking: true }));
    await expect(users.locator(".voice-user-name")).toHaveText(["Pessoa de teste", "Amiga na chamada", "Visitante"]);
    await expect.poll(tones).toBe(13); // Speaking and mute updates do not add cues; stream start uses its own cue.
    await page.locator('.channel-name').filter({ hasText: /^geral$/ }).click();
    const avatar = (await friend.locator(".avatar").boundingBox())!;
    const channel = (await page.locator(".channel.voice").first().boundingBox())!;
    expect(avatar.x - channel.x).toBeGreaterThan(30);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    update("friend", state("friend", "voice", { selfMute: true, selfDeaf: true, video: true, screen: true }));
    await expect(friend.getByRole("img")).toHaveCount(5);
    await page.waitForTimeout(250); // Capture settled connection/theme transitions.
    await page.screenshot({ path: join(capture, "voice-roster-icons-dark.png") });
    await expect(page.locator(".voice-status-bar")).toHaveCSS("animation-name", "call-connected");
    await page.setViewportSize({ width: 940, height: 620 });
    await page.evaluate(async () => { const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); setState((s: any) => { s.settings.theme = "light"; }); });
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(capture, "voice-roster-icons-light-minimum.png") });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(page.locator(".voice-status-bar")).toHaveCSS("animation-name", "none");
    update("visitor", state("visitor", "other-voice"));
    await expect.poll(tones).toBe(20); // Leaving our room for another channel.
    update("visitor", state("visitor", "other-voice", { speaking: true }));
    await expect.poll(tones).toBe(20);
    update("friend", null);
    await expect.poll(tones).toBe(23);
    await page.locator(".channel.voice").filter({ hasText: "Outra chamada" }).click();
    await expect.poll(tones).toBe(29); // Local leave + local join on channel switch.
    expect(methods).toEqual(["join", "leave", "join"]);
    await page.getByRole("button", { name: "Sair da chamada de voz", exact: true }).click();
    await expect.poll(tones).toBe(32);
    expect(methods).toEqual(["join", "leave", "join", "leave"]);
    await expect(page.locator(".voice-status-bar")).toHaveCount(0);
  } finally { await close(); }
});

test("individual voice volume reaches 300%, works without moderation and persists without changing other users", async () => {
  const { page, close } = await launch();
  const sharedChanges: unknown[] = [];
  try {
    await seed(page, (socket) => socket.onMessage((raw) => {
      const message = JSON.parse(String(raw));
      if (message.op === "voice_state" || message.op === "voice") sharedChanges.push(message);
    }));
    await page.route("https://experience.test/api/servers/server/members/**", (route) => {
      sharedChanges.push(route.request().method());
      return route.fulfill({ contentType: "application/json", body: "{}" });
    });
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        const inst = s.instances.test, state = inst.serverStates.server;
        state.server.ownerId = "alice"; inst.servers[0].ownerId = "alice";
        state.permissions = 0; state.roles[0].permissions = 0;
        for (const id of ["alice", "bob"]) state.members.push({ ...state.members[0], user: { id, username: id, profile: { displayName: id === "alice" ? "Alice" : "Bob", avatarUrl: null } } });
        state.voiceStates = ["person", "alice", "bob"].map((userId) => ({ userId, channelId: "voice", selfMute: false, selfDeaf: false, serverMute: false, video: false, screen: false }));
      });
    });
    const alice = page.locator('.voice-user[data-user-id="alice"]'), bob = page.locator('.voice-user[data-user-id="bob"]');
    await alice.click({ button: "right" });
    const slider = page.getByRole("slider", { name: "Volume de Alice", exact: true });
    await expect(slider).toHaveAttribute("aria-valuenow", "100");
    await expect(slider).toHaveAttribute("aria-valuemax", "300");
    await expect(slider).toBeFocused();
    await expect(page.getByRole("menuitem", { name: "Silenciar no servidor", exact: true })).toHaveCount(0);
    await slider.press("End");
    await expect(slider).toHaveAttribute("aria-valuenow", "300");
    await slider.press("Escape");
    await bob.click({ button: "right" });
    const bobSlider = page.getByRole("slider", { name: "Volume de Bob", exact: true });
    await expect(bobSlider).toHaveAttribute("aria-valuenow", "100");
    await bobSlider.press("Home");
    await expect(bobSlider).toHaveAttribute("aria-valuenow", "0");
    await bobSlider.press("Escape");
    await alice.hover();
    await alice.getByRole("button", { name: "Ações de voz de Alice", exact: true }).click();
    await expect(slider).toHaveAttribute("aria-valuenow", "300");
    await slider.press("Escape");
    await expect(page.getByRole("button", { name: "Ações de voz de Pessoa de teste", exact: true })).toHaveCount(0);
    expect(sharedChanges).toEqual([]);
    await page.reload();
    expect(await page.evaluate(async () => {
      const { getState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      return getState().settings.userVolumes;
    })).toEqual({ '["test","alice"]': 300, '["test","bob"]': 0 });
  } finally { await close(); }
});

test("RTC amplification doubles a quiet signal at 200% and native playback survives processing failure", async () => {
  const { page, close } = await launch();
  try {
    await page.getByRole("button", { name: "Novidades do Annoy", exact: true }).click();
    const measured = await page.evaluate(async () => {
      const { RemoteAudioMixer } = await import(/* @vite-ignore */ `${location.origin}/src/lib/remote-audio.ts`);
      const context = new AudioContext(), inputContext = new AudioContext();
      const mixer = new RemoteAudioMixer(() => context);
      const oscillator = inputContext.createOscillator(), inputGain = inputContext.createGain(), input = inputContext.createMediaStreamDestination();
      oscillator.frequency.value = 440; inputGain.gain.value = 0.05;
      oscillator.connect(inputGain).connect(input); oscillator.start();
      const sender = new RTCPeerConnection(), receiver = new RTCPeerConnection();
      sender.onicecandidate = ({ candidate }) => { if (candidate) void receiver.addIceCandidate(candidate); };
      receiver.onicecandidate = ({ candidate }) => { if (candidate) void sender.addIceCandidate(candidate); };
      const received = new Promise<MediaStream>((resolve) => { receiver.ontrack = ({ track }) => resolve(new MediaStream([track])); });
      sender.addTrack(input.stream.getAudioTracks()[0], input.stream);
      await sender.setLocalDescription(await sender.createOffer());
      await receiver.setRemoteDescription(sender.localDescription!);
      await receiver.setLocalDescription(await receiver.createAnswer());
      await sender.setRemoteDescription(receiver.localDescription!);
      const remote = await received;
      const aliceAudio = new Audio(), bobAudio = new Audio();
      aliceAudio.muted = bobAudio.muted = true;
      const alice = mixer.connect(remote, 100, aliceAudio), bob = mixer.connect(remote, 100, bobAudio);
      const nativeInitially = alice.stream === remote && bob.stream === remote;
      await Promise.all([context.resume(), inputContext.resume(), aliceAudio.play(), bobAudio.play()]);
      const silence = inputContext.createGain(); silence.gain.value = 0; silence.connect(inputContext.destination);
      const analyse = (stream: MediaStream) => {
        const analyser = inputContext.createAnalyser(); analyser.fftSize = 2048;
        inputContext.createMediaStreamSource(stream).connect(analyser).connect(silence);
        return analyser;
      };
      let a = analyse(alice.stream);
      const b = analyse(bob.stream);
      const rms = (analyser: AnalyserNode) => {
        const samples = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(samples);
        return Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
      };
      const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
      for (let attempt = 0; attempt < 20 && rms(a) < 0.01; attempt++) await settle();
      const baseline = rms(a), other = rms(b);
      alice.setVolume(200);
      for (let attempt = 0; attempt < 10 && alice.stream === remote; attempt++) await settle();
      const amplified = alice.stream !== remote, processed = alice.stream;
      a = analyse(alice.stream); await settle();
      const boosted = rms(a), unchanged = rms(b);
      alice.setVolume(0);
      const muted = aliceAudio.volume === 0 && alice.stream === remote;
      alice.setVolume(200); await settle();
      await context.suspend();
      for (let attempt = 0; attempt < 10 && alice.stream !== remote; attempt++) await settle();
      const nativeFallback = alice.stream === remote && aliceAudio.volume === 1;
      const recovered = analyse(alice.stream); await settle();
      const recoveredLevel = rms(recovered);
      oscillator.stop(); mixer.close();
      const outputsEnded = processed.getTracks().every((track) => track.readyState === "ended");
      const sourcePreserved = remote.getTracks().every((track) => track.readyState === "live");
      aliceAudio.pause(); bobAudio.pause(); sender.close(); receiver.close();
      input.stream.getTracks().forEach((track) => track.stop());
      await inputContext.close();
      return { recoveredLevel, baseline, other, boosted, unchanged, muted, nativeInitially, amplified, nativeFallback, outputsEnded, sourcePreserved };
    });
    expect(measured.baseline).toBeGreaterThan(0.01);
    expect(measured.boosted / measured.baseline).toBeGreaterThan(1.8);
    expect(measured.boosted / measured.baseline).toBeLessThan(2.2);
    expect(measured.unchanged / measured.other).toBeGreaterThan(0.9);
    expect(measured.unchanged / measured.other).toBeLessThan(1.1);
    expect(measured.muted).toBe(true);
    expect(measured.nativeInitially).toBe(true);
    expect(measured.amplified).toBe(true);
    expect(measured.nativeFallback).toBe(true);
    expect(measured.recoveredLevel / measured.baseline).toBeGreaterThan(0.8);
    expect(measured.outputsEnded).toBe(true);
    expect(measured.sourcePreserved).toBe(true);
  } finally { await close(); }
});

test("voice names show local and online game activity, respecting sharing and friendship", async () => {
  const { page, app, close } = await launch();
  try {
    await seed(page);
    const icon = "https://shared.fastly.steamstatic.com/community_assets/images/apps/730/" + "a".repeat(40) + ".jpg";
    const iconJpeg = await app.evaluate(({ nativeImage }, path) => nativeImage.createFromPath(path).resize({ width: 32 }).toJPEG(75).toString("base64"), resolve("build/icon.png"));
    await page.route(icon, (route) => route.fulfill({ contentType: "image/jpeg", body: Buffer.from(iconJpeg, "base64") }));
    await app.evaluate(({ ipcMain }, icon) => {
      ipcMain.removeHandler("activity:game-icon");
      ipcMain.handle("activity:game-icon", (_event, appId) => appId === "730" ? icon : null);
    }, icon);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        const inst = s.instances.test, server = inst.serverStates.server;
        for (const id of ["friend", "visitor"]) server.members.push({ ...server.members[0], user: { id, username: id, profile: { displayName: id, avatarUrl: null } } });
        server.voiceStates = ["person", "friend", "visitor"].map((userId) => ({ userId, channelId: "voice", selfMute: false, selfDeaf: false, serverMute: false, video: false, screen: false }));
        inst.relationships = [{ user: server.members[1].user, status: "friend" }];
        inst.activities.person = [{ kind: "game", provider: "steam", name: "Online game", appId: "480" }];
        inst.activities.friend = [{ kind: "game", provider: "steam", name: "Friend's game", appId: "480" }];
        inst.activities.visitor = [{ kind: "game", provider: "steam", name: "Private game", appId: "480" }];
        s.desktopActivity = { supported: true, error: null, activities: [
          { kind: "game", provider: "steam", name: "Local game", appId: "730" },
          { kind: "music", provider: "spotify", name: "Song" },
          { kind: "development", provider: "vscode", name: "Project" },
        ] };
      });
    });
    const self = page.locator('.voice-user[data-user-id="person"]');
    const friend = page.locator('.voice-user[data-user-id="friend"]');
    await expect(self.getByRole("img", { name: "Jogando Local game", exact: true })).toBeVisible();
    await expect(self.locator(".voice-activity-game .game-icon")).toHaveAttribute("src", icon);
    await expect.poll(() => self.locator(".game-icon").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(32);
    await expect(self.getByRole("img", { name: "Ouvindo Song", exact: true })).toBeVisible();
    await expect(self.getByRole("img", { name: "Programando · Project", exact: true })).toBeVisible();
    await expect(friend.getByRole("img", { name: "Jogando Friend's game", exact: true })).toBeVisible();
    await expect(page.locator('.voice-user[data-user-id="visitor"] .voice-activity')).toHaveCount(0);
    await self.getByRole("img", { name: "Jogando Local game", exact: true }).hover();
    await self.getByRole("img", { name: "Jogando Local game", exact: true }).focus();
    await expect(page.getByRole("tooltip")).toHaveText("Jogando Local game");
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.desktopActivity.activities = []; });
    });
    await expect(self.getByRole("img", { name: "Jogando Online game", exact: true })).toBeVisible();
    await expect(self.getByRole("img", { name: "Jogando Local game", exact: true })).toHaveCount(0);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.settings.shareActivity = false; });
    });
    await expect(self.locator(".voice-activity")).toHaveCount(0);
    await expect(friend.getByRole("img", { name: "Jogando Friend's game", exact: true })).toBeVisible();
  } finally { await close(); }
});

test("old server connections have a context menu and require a single named confirmation to remove", async () => {
  const { page, close } = await launch();
  const destructiveRequests: string[] = [];
  try {
    await seed(page);
    await page.route("https://old-server.test/api/**", (route) => {
      if (route.request().method() === "DELETE") destructiveRequests.push(route.request().url());
      return route.fulfill({ contentType: "application/json", body: "{}" });
    });
    await page.evaluate(async () => {
      const { setState, getState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      const old = structuredClone(getState().instances.test);
      old.status = "offline";
      old.servers[0].name = "Servidor antigo";
      setState((s: any) => {
        s.accounts.push({ ...s.accounts[0], id: "old", url: "https://old-server.test", instanceName: "Conexão antiga", offlineSince: Date.now() - 7 * 24 * 60 * 60_000 });
        s.instances.old = old;
        // The rail only shows the servers of the account in use.
        s.view = { kind: "home", accountId: "old", dmId: null };
      });
    });
    // An unrelated offline instance must not block the connected community.
    await expect(page.locator(".connection-dialog")).toHaveCount(0);
    const oldTab = page.getByRole("button", { name: "Servidor antigo · Conexão antiga", exact: true });
    const currentTab = page.getByRole("button", { name: "Comunidade de teste · Instância de teste", exact: true });
    await oldTab.click({ button: "right" });
    const menu = page.getByRole("menu", { name: "Opções de Servidor antigo" });
    await expect(menu.getByRole("menuitem", { name: "Copiar endereço", exact: true })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await menu.getByRole("menuitem", { name: "Remover da barra…", exact: true }).click();
    const confirmation = page.getByRole("alertdialog");
    await expect(confirmation.getByRole("heading")).toHaveText('Remover "Servidor antigo"');
    await expect(confirmation.locator(".action-dialog-description")).toHaveText("Deseja mesmo remover Servidor antigo da barra lateral? Você poderá adicioná-lo novamente quando quiser.");
    await expect(confirmation).not.toContainText("https://");
    await expect(confirmation.getByRole("textbox")).toHaveCount(0);
    await expect(confirmation.getByRole("button")).toHaveCount(2);
    await confirmation.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(oldTab).toBeVisible();
    await expect(confirmation).toHaveCount(0);
    await oldTab.focus();
    await oldTab.press("Shift+F10");
    await menu.getByRole("menuitem", { name: "Remover da barra…", exact: true }).click();
    await confirmation.getByRole("button", { name: "Remover da barra", exact: true }).click();
    await expect(oldTab).toHaveCount(0);
    await expect(confirmation).toHaveCount(0);
    await expect(currentTab).toBeVisible();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("annoy.accounts") ?? "[]").map((a: any) => a.id))).toEqual(["test"]);
    expect(destructiveRequests).toEqual([]);
  } finally { await close(); }
});

test("server context menu scopes unread and notifications and respects administrative permissions", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        s.instances.test.unread = { general: { count: 3, mention: true }, other: { count: 2, mention: false }, dm: { count: 4, mention: false } };
      });
    });
    const tab = page.getByRole("button", { name: "Comunidade de teste · Instância de teste", exact: true });
    const menu = page.getByRole("menu", { name: "Opções de Comunidade de teste" });
    await tab.click({ button: "right" });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Convidar pessoas", exact: true })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Configurações do servidor", exact: true })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Criar canal", exact: true })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Sair do servidor…", exact: true })).toHaveCount(0);
    await menu.getByRole("menuitem", { name: "Marcar como lido", exact: true }).click();
    expect(await page.evaluate(async () => {
      const { getState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      return getState().instances.test.unread;
    })).toEqual({ other: { count: 2, mention: false }, dm: { count: 4, mention: false } });
    await tab.click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Silenciar servidor", exact: true }).click();
    await tab.focus();
    await tab.press("Shift+F10");
    await expect(menu.getByRole("menuitem", { name: "Ativar notificações do servidor", exact: true })).toBeVisible();
    await menu.press("Escape");
    await expect(tab).toBeFocused();
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.instances.test.user.id = "other-user"; s.accounts.find((a: any) => a.id === "test").userId = "other-user"; s.instances.test.serverStates.server.permissions = 0; });
    });
    await tab.click({ button: "right" });
    for (const name of ["Convidar pessoas", "Configurações do servidor", "Criar canal", "Criar categoria"])
      await expect(menu.getByRole("menuitem", { name, exact: true })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Sair do servidor…", exact: true })).toBeVisible();
  } finally { await close(); }
});

test("owners with other members must transfer ownership before leaving or removing a server", async () => {
  const { page, close } = await launch();
  let transfers = 0;
  try {
    await seed(page);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        const inst = s.instances.test, state = inst.serverStates.server;
        inst.instance = { ...inst.instance, serverOwnership: true };
        state.members.push({ ...state.members[0], user: { id: "next-owner", username: "next-owner", profile: { displayName: "Outro membro", avatarUrl: null } }, presence: "offline" });
      });
    });
    const data = await page.evaluate(async () => {
      const { getState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      return structuredClone(getState().instances.test.serverStates.server);
    });
    await page.route("https://experience.test/api/servers/server**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(data) }));
    await page.route("https://experience.test/api/servers/server/ownership", async (route) => {
      expect(route.request().postDataJSON()).toEqual({ userId: "next-owner" });
      transfers++;
      data.server.ownerId = "next-owner";
      data.permissions = 0;
      return route.fulfill({ contentType: "application/json", body: JSON.stringify(data.server) });
    });
    const tab = page.getByRole("button", { name: "Comunidade de teste · Instância de teste", exact: true });
    const menu = page.getByRole("menu", { name: "Opções de Comunidade de teste" });
    await tab.click({ button: "right" });
    await expect(menu.getByRole("menuitem", { name: "Remover da barra…", exact: true })).toBeDisabled();
    await expect(menu.getByRole("menuitem", { name: "Sair do servidor…", exact: true })).toHaveCount(0);
    await menu.getByRole("menuitem", { name: "Transferir propriedade…", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Comunidade de teste · Configurações", exact: true });
    await expect(settings.getByRole("button", { name: "Excluir servidor", exact: true })).toBeDisabled();
    // The ownership shortcut lands on Advanced, where the critical actions live.
    await expect(settings.getByRole("button", { name: "Avançado", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(settings.getByRole("heading", { name: "Avançado", exact: true })).toBeVisible();
    await page.screenshot({ path: join(capture, "server-settings-advanced-dark.png") });
    await settings.getByRole("combobox", { name: "Novo dono do servidor" }).click();
    await page.getByRole("option", { name: "Outro membro", exact: true }).click();
    await settings.getByRole("button", { name: "Transferir propriedade", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancelar", exact: true }).click();
    expect(transfers).toBe(0);
    await settings.getByRole("button", { name: "Transferir propriedade", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Transferir propriedade", exact: true }).click();
    await expect(settings).toHaveCount(0);
    expect(transfers).toBe(1);
    await tab.click({ button: "right" });
    await expect(menu.getByRole("menuitem", { name: "Sair do servidor…", exact: true })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Remover da barra…", exact: true })).toBeEnabled();
    await expect(menu.getByRole("menuitem", { name: "Transferir propriedade…", exact: true })).toHaveCount(0);
  } finally { await close(); }
});

test("activity cards show platform marks and album/game artwork with fallback", async () => {
  const { page, app, close } = await launch();
  try {
    await seed(page);
    const jpeg = await app.evaluate(({ nativeImage }, path) => nativeImage.createFromPath(path).resize({ width: 128 }).toJPEG(75).toString("base64"), resolve("build/icon.png"));
    const cover = `data:image/jpeg;base64,${jpeg}`;
    await page.route("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/730/header.jpg", (route) => route.fulfill({ contentType: "image/jpeg", body: Buffer.from(jpeg, "base64") }));
    await page.evaluate(async (cover) => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.desktopActivity = { supported: true, error: null, activities: [
        { kind: "music", provider: "spotify", name: "NO FEAR", artist: "Artista de teste", album: "Álbum de teste", artwork: cover },
        { kind: "game", provider: "steam", name: "Jogo de teste", appId: "730", artwork: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/730/header.jpg" },
      ] }; });
    }, cover);
    await page.getByRole("button", { name: "Abrir meu perfil", exact: true }).click();
    await expect(page.locator(".self-profile .provider-spotify")).toBeVisible();
    await expect(page.locator(".self-profile .activity-game .activity-provider")).toHaveText("Jogando");
    for (const img of await page.locator(".self-profile .activity-artwork img").all()) await expect.poll(() => img.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await expect(page.getByRole("link", { name: "Abrir NO FEAR no Spotify" })).toHaveAttribute("href", /open.spotify.com\/search\//);
    await page.screenshot({ path: join(capture, "activity-artwork-dark.png") });
    await page.setViewportSize({ width: 940, height: 620 });
    await page.evaluate(async () => { const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); setState((s: any) => { s.settings.theme = "light"; }); });
    await page.screenshot({ path: join(capture, "activity-artwork-light-minimum.png") });
    await fullyInside(page, ".self-profile");
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.desktopActivity.activities[0].artwork = "data:image/jpeg;base64,/9j/AA=="; });
    });
    await expect(page.locator(".self-profile .activity-music .no-artwork")).toBeVisible();
    await expect(page.locator(".self-profile .activity-music")).toContainText("NO FEAR");
  } finally { await close(); }
});

test("message sounds, channel/server mute, DM shortcuts, hover layout and settings cards", async () => {
  const { page, app, close } = await launch();
  let socket: WebSocketRoute;
  const friend = { id: "friend", username: "amiga", profile: { displayName: "Amiga", avatarUrl: null } };
  const send = (id: string, channelId = "general", author = friend) => socket.send(JSON.stringify({ t: "MESSAGE_CREATE", d: { id, channelId, author, content: `Mensagem ${id}`, createdAt: new Date().toISOString(), editedAt: null, replyToId: null, attachments: [], mentionIds: [], mentionsEveryone: false } }));
  try {
    await seed(page, (ws) => { socket = ws; });
    await page.evaluate(async () => {
      const create = AudioContext.prototype.createOscillator; (window as any).messageTones = 0;
      AudioContext.prototype.createOscillator = function () { (window as any).messageTones++; return create.call(this); };
    });
    const tones = () => page.evaluate(() => (window as any).messageTones);
    send("sound-1"); await expect.poll(tones).toBe(2);
    send("sound-1"); await expect.poll(tones).toBe(2);
    await page.getByRole("button", { name: "Notificações de geral", exact: true }).click();
    await page.getByRole("menuitem", { name: "Silenciar canal", exact: true }).click();
    send("sound-2"); await expect(page.getByText("Mensagem sound-2", { exact: true })).toBeVisible(); expect(await tones()).toBe(2);
    await page.getByRole("button", { name: "Notificações de geral", exact: true }).click();
    await page.getByRole("menuitem", { name: "Ativar notificações do canal", exact: true }).click();
    send("sound-3"); await expect.poll(tones).toBe(4);
    await page.getByRole("button", { name: "Menu de Comunidade de teste", exact: true }).click();
    await page.getByRole("menuitem", { name: "Silenciar servidor", exact: true }).click();
    send("sound-4"); await expect(page.getByText("Mensagem sound-4", { exact: true })).toBeVisible(); expect(await tones()).toBe(4);
    await page.getByRole("button", { name: "Menu de Comunidade de teste", exact: true }).click();
    await page.getByRole("menuitem", { name: "Ativar notificações do servidor", exact: true }).click();
    socket!.send(JSON.stringify({ t: "DM_CREATE", d: { id: "private", recipients: [friend], lastMessageId: null } }));
    send("private-1", "private"); send("private-2", "private");
    await expect(page.getByRole("button", { name: "Conversa com Amiga, 2 mensagens não lidas", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Conversa com Amiga, 2 mensagens não lidas", exact: true }).click();
    await expect(page.locator(".chat-header h1")).toHaveText("Amiga");
    send("private-3", "private");
    await expect(page.locator('[data-message-id="private-3"]')).toHaveClass(/message-received/);
    send("private-own", "private", { id: "person", username: "tester", profile: { displayName: "Pessoa de teste", avatarUrl: null } });
    await expect(page.locator('[data-message-id="private-own"]')).toHaveClass(/message-sent/);
    await expect(page.getByRole("button", { name: "Loja de bots", exact: true })).toHaveCount(0);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.view = { kind: "server", accountId: "test", serverId: "server", channelId: "general" }; s.voice = { accountId: "test", serverId: "server", channelId: "voice", status: "connected", canStream: true, camera: false, screen: false }; s.settings.voiceBarMode = "external"; });
    });
    await expect(page.locator(".voice-status-bar")).toHaveCount(0);
    await page.mouse.move(900, 500);
    const channel = page.locator(".channel.voice").first(), badge = channel.locator(".voice-here");
    const original = (await badge.boundingBox())!;
    const channelBox = (await channel.boundingBox())!;
    expect(channelBox.x + channelBox.width - original.x - original.width).toBeLessThan(12);
    await channel.hover();
    await expect.poll(async () => (await badge.boundingBox())!.x).toBeLessThan(original.x - 20);
    await page.mouse.move(900, 500);
    await expect.poll(async () => Math.abs((await badge.boundingBox())!.x - original.x)).toBeLessThan(2);
    await page.getByRole("button", { name: "Configurações", exact: true }).click();
    await page.getByRole("button", { name: "Voz e vídeo", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Dispositivos", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Entrada de voz", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Transmissão de tela", exact: true })).toBeVisible();
    await expect(page.getByRole("switch", { name: "Transmitir o som do computador junto com a tela", exact: true })).toBeChecked();
    await page.screenshot({ path: join(capture, "preferences-cards-dark.png") });
    await page.getByRole("button", { name: "Notificações", exact: true }).click();
    await page.getByRole("switch", { name: "Sons de mensagens", exact: true }).uncheck();
    await page.getByRole("combobox", { name: "Tempo para ficar ausente", exact: true }).click();
    await page.getByRole("option", { name: "5 minutos", exact: true }).click();
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    const count = await tones(); send("silent-5"); await expect.poll(()=>page.evaluate(async()=>{const {getState}=await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);return getState().instances.test?.messages.general?.items.some((item:any)=>item.id==="silent-5");})).toBe(true); expect(await tones()).toBe(count);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(940, 620));
    await page.getByRole("button", { name: "Aparência", exact: true }).click();
    await page.getByRole("button", { name: "Claro", exact: true }).click();
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    await page.getByRole("button", { name: "Notificações", exact: true }).click();
    await page.screenshot({ path: join(capture, "preferences-notifications-light-minimum.png") });
    await expect.poll(() => page.locator(".settings-content").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  } finally { await close(); }
});

test("private video calls ring, negotiate WebRTC media and release devices on hangup", async () => {
  const left = await launch({ fakeMedia: true }), right = await launch({ fakeMedia: true });
  const sockets = new Map<string, WebSocketRoute>();
  const users = { alice: { id: "alice", username: "alice", profile: { displayName: "Alice", avatarUrl: null } }, bob: { id: "bob", username: "bob", profile: { displayName: "Bob", avatarUrl: null } } };
  let call: any;
  const publish = () => { for (const socket of sockets.values()) socket.send(JSON.stringify({ t: "CALL_UPDATE", d: call })); };
  try {
    for (const [id, session] of [["alice", left], ["bob", right]] as const) {
      const other = id === "alice" ? "bob" : "alice";
      await session.page.route("https://private.test/api/**", (route) => route.fulfill({ contentType: "application/json", body: "[]" }));
      await session.page.route("https://private.test/api/calls", async (route) => {
        const body = route.request().postDataJSON();
        call = { id: "private-call", callerId: id, calleeId: other, video: body.video, status: "ringing", callerDeviceId: body.deviceId, iceServers: [] };
        publish(); await route.fulfill({ contentType: "application/json", body: JSON.stringify(call) });
      });
      await session.page.routeWebSocket("wss://private.test/gateway", (socket) => {
        sockets.set(id, socket);
        socket.onMessage((raw) => {
          const message = JSON.parse(String(raw));
          if (message.op === "identify") socket.send(JSON.stringify({ t: "READY", d: { user: users[id], servers: [], dms: [], relationships: [{ user: users[other], status: "friend" }], presences: { [other]: "online" }, activities: {}, instance: { isAdmin: false, registration: "open", voiceBackend: "builtin", directCalls: true } } }));
          if (message.op !== "call") return;
          if (message.action === "accept") { call.status = "active"; call.calleeDeviceId = message.deviceId; publish(); }
          if (message.action === "end" || message.action === "reject") { call.status = "ended"; publish(); }
          if (message.action === "signal") sockets.get(other)?.send(JSON.stringify({ t: "CALL_SIGNAL", d: { callId: call.id, signal: message.signal } }));
        });
      });
      await session.page.evaluate(async (id) => {
        const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); (window as any).callStreams = [];
        navigator.mediaDevices.getUserMedia = async (constraints) => {
          const stream = constraints?.audio ? await original({ audio: constraints.audio, video: false }) : new MediaStream();
          if (constraints?.video) {
            const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 180;
            const context = canvas.getContext("2d")!;
            const paint = () => { context.fillStyle = id === "alice" ? "#315c8c" : "#794d80"; context.fillRect(0, 0, 320, 180); context.fillStyle = "white"; context.font = "24px sans-serif"; context.fillText(id, 24, 90); context.fillRect(Date.now() % 280, 150, 20, 10); };
            paint();
            const video = canvas.captureStream(15).getVideoTracks()[0]!;
            const timer = setInterval(paint, 60), stop = video.stop.bind(video);
            video.stop = () => { clearInterval(timer); stop(); };
            stream.addTrack(video);
          }
          (window as any).callStreams.push(stream); return stream;
        };
        const { addAccount } = await import(/* @vite-ignore */ `${location.origin}/src/client.ts`);
        addAccount({ id, url: "https://private.test", token: "synthetic", userId: id, instanceName: "Chamadas de teste" });
      }, id);
      await expect(session.page.getByRole("button", { name: `Chamada de vídeo com ${users[other].profile.displayName}`, exact: true })).toBeVisible();
    }
    await left.page.getByRole("button", { name: "Chamada de vídeo com Bob", exact: true }).click();
    await expect(right.page.getByRole("dialog", { name: "Chamada recebida", exact: true })).toBeVisible();
    await right.page.screenshot({ path: join(capture, "private-call-incoming.png") });
    await right.page.getByRole("button", { name: "Atender", exact: true }).click();
    for (const session of [left, right]) {
      await expect(session.page.locator(".direct-call-panel")).toBeVisible();
      await expect(session.page.getByText("Chamada conectada", { exact: true })).toBeVisible({ timeout: 20_000 });
      await expect.poll(() => session.page.locator(".direct-call-video video").first().evaluate((video: HTMLVideoElement) => video.videoWidth)).toBeGreaterThan(0);
    }
    const volume = left.page.getByRole("slider", { name: "Volume de Bob", exact: true });
    await volume.press("End");
    await expect(volume).toHaveAttribute("aria-valuenow", "300");
    await expect(right.page.getByRole("slider", { name: "Volume de Alice", exact: true })).toHaveAttribute("aria-valuenow", "100");
    await left.page.getByRole("button", { name: "Desativar áudio da chamada", exact: true }).click();
    await expect(left.page.locator(".direct-call-panel audio")).toHaveJSProperty("muted", true);
    await volume.press("Home"); await volume.press("End");
    await expect(left.page.locator(".direct-call-panel audio")).toHaveJSProperty("muted", true);
    await left.page.getByRole("button", { name: "Ativar áudio da chamada", exact: true }).click();
    await expect(left.page.locator(".direct-call-panel audio")).toHaveJSProperty("muted", false);
    await left.page.screenshot({ path: join(capture, "private-video-call-connected.png") });
    await left.page.getByRole("button", { name: "Encerrar", exact: true }).click();
    for (const session of [left, right]) {
      await expect(session.page.locator(".direct-call-panel")).toHaveCount(0);
      await expect.poll(() => session.page.evaluate(() => (window as any).callStreams.every((stream: MediaStream) => stream.getTracks().every((track) => track.readyState === "ended")))).toBe(true);
    }
  } finally { await left.close(); await right.close(); }
});

test("profile biography, screen quality, Annoy news and remembered sign-in", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.instances.test.instance = { isAdmin: false, registration: "open", voiceBackend: "builtin", socialProfiles: true }; });
    });
    await page.route("https://experience.test/api/users/@me", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ id: "person", username: "tester", profile: { displayName: "Pessoa de teste", avatarUrl: null }, ...route.request().postDataJSON() }) }));
    await page.route("https://experience.test/api/info", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ name: "Instância de teste", registrationOpen: true, registration: "open", discordLogin: false, accountMode: "local" }) }));
    // A local account has no profile editor in the user settings, only "Excluir conta".
    await page.getByRole("button", { name: "Configurações", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Biografia de tester", exact: true })).toHaveCount(0);
    await expect(page.locator(".local-account").getByRole("button", { name: "Excluir conta", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Fechar", exact: true }).click();
    await page.evaluate(async () => { const { openModal } = await import(/* @vite-ignore */ `${location.origin}/src/components/ui.tsx`); openModal({ kind: "screenPicker" }); });
    await page.getByRole("combobox", { name: "Resolução da transmissão", exact: true }).click();
    await page.getByRole("option", { name: "2K (2048 × 1080)", exact: true }).click();
    await page.getByRole("combobox", { name: "FPS da transmissão", exact: true }).click();
    await page.getByRole("option", { name: "60 FPS", exact: true }).click();
    expect(await page.evaluate(async () => { const { getState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); const { screenProfile, screenQualityLabel } = await import(/* @vite-ignore */ `${location.origin}/src/lib/screen-profile.ts`); return screenQualityLabel(screenProfile(getState().settings).quality); })).toBe("2K 60 FPS");
    await page.screenshot({ path: join(capture, "screen-quality-picker.png") });
    await page.getByRole("button", { name: "Fechar", exact: true }).click();
    await page.getByRole("button", { name: "Novidades do Annoy", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Novidades do Annoy", exact: true })).toBeVisible();
    await page.screenshot({ path: join(capture, "annoy-news.png") });
    await page.evaluate(async () => { const { signOutAccount } = await import(/* @vite-ignore */ `${location.origin}/src/client.ts`); const { openModal } = await import(/* @vite-ignore */ `${location.origin}/src/components/ui.tsx`); signOutAccount("test"); openModal({ kind: "switchAccount" }); });
    await expect(page.locator(".saved-account")).toHaveCount(1);
    expect(await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem("annoy.rememberedAccounts")!)))).not.toContain("token");
    await page.locator(".saved-account").click();
    await expect(page.getByRole("textbox", { name: "Usuário neste servidor", exact: true })).toHaveValue("tester");
    await page.screenshot({ path: join(capture, "remembered-login.png") });
    await page.getByRole("button", { name: "Criar conta local", exact: true }).click();
    await page.screenshot({ path: join(capture, "register-redesign.png") });
  } finally { await close(); }
});

test("Steam connection publishes online fallback, prefers local games and clears on unlink or disabled sharing", async () => {
  const { page, close } = await launch();
  const sent: any[] = [];
  let linked = false;
  let activityRequests = 0;
  try {
    await page.evaluate(() => { window.open = () => null; });
    await page.route("https://steam.test/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      const connection = linked ? { steamId: "76561198000000001", profileUrl: "https://steamcommunity.com/profiles/76561198000000001/" } : null;
      let body: unknown = [];
      if (path === "/api/users/@me/steam") {
        if (route.request().method() === "DELETE") linked = false;
        body = { connection: linked ? connection : null, onlineActivityAvailable: true };
      } else if (path === "/api/auth/steam/begin") body = { url: "https://steamcommunity.com/openid/login", handoff: "synthetic-secret-handoff" };
      else if (path === "/api/auth/steam/poll") { linked = true; body = { status: "done", connection: { steamId: "76561198000000001", profileUrl: "https://steamcommunity.com/profiles/76561198000000001/" } }; }
      else if (path === "/api/users/@me/steam/activity") {
        activityRequests++;
        body = { activities: linked ? [{ kind: "game", provider: "steam", name: "Steam online game", appId: "480" }] : [] };
      }
      return route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.routeWebSocket("wss://steam.test/gateway", (socket) => socket.onMessage((message) => {
      const data = JSON.parse(String(message));
      if (data.op === "identify") socket.send(JSON.stringify({ t: "READY", d: {
        user: { id: "me", username: "me", profile: { displayName: "Pessoa", avatarUrl: null } }, servers: [], dms: [], relationships: [], presences: {}, activities: {},
        instance: { name: "Steam test", activityArtwork: true, steamConnection: true, developmentActivity: true },
      } }));
      if (data.op === "activity") sent.push(data.activities);
    }));
    await page.evaluate(async () => {
      const { addAccount } = await import(/* @vite-ignore */ `${location.origin}/src/client.ts`);
      addAccount({ id: "steam", url: "https://steam.test", token: "synthetic", userId: "me", instanceName: "Steam test" });
    });
    await page.getByRole("button", { name: "Configurações", exact: true }).click();
    await page.getByRole("button", { name: "Atividade", exact: true }).click();
    await page.getByRole("button", { name: "Conectar Steam", exact: true }).click();
    await expect(page.getByRole("link", { name: "Perfil Steam · 76561198000000001" })).toBeVisible();
    await expect.poll(() => sent.at(-1)?.[0]?.appId).toBe("480");
    expect(JSON.stringify(sent)).not.toContain("76561198000000001");
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.settings.manualPresence = "offline"; });
    });
    await expect.poll(() => sent.at(-1)).toEqual([]);
    const requestsWhileInvisible = activityRequests;
    await page.evaluate(() => window.dispatchEvent(new Event("steam-connection-changed")));
    await expect.poll(() => sent.at(-1)).toEqual([]);
    expect(activityRequests).toBe(requestsWhileInvisible);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.settings.manualPresence = "online"; });
    });
    await expect.poll(() => sent.at(-1)?.[0]?.appId).toBe("480");
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.desktopActivity = { supported: true, error: null, activities: [
        { kind: "game", provider: "steam", name: "Local Steam game", appId: "730" },
        { kind: "music", provider: "spotify", name: "Current song" },
      ] }; });
    });
    await expect.poll(() => sent.at(-1)?.map((a: any) => a.name)).toEqual(["Local Steam game", "Current song"]);
    await page.getByRole("switch", { name: "Compartilhar minha atividade", exact: true }).uncheck();
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    await expect.poll(() => sent.at(-1)).toEqual([]);
    const before = activityRequests;
    await page.evaluate(() => window.dispatchEvent(new Event("steam-connection-changed")));
    await page.waitForTimeout(100);
    expect(activityRequests).toBe(before);
    await page.getByRole("switch", { name: "Compartilhar minha atividade", exact: true }).check();
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.desktopActivity = { supported: true, error: null, activities: [] }; });
    });
    await expect.poll(() => sent.at(-1)?.[0]?.appId).toBe("480");
    await page.getByRole("button", { name: "Desconectar Steam", exact: true }).click();
    await expect(page.getByRole("button", { name: "Conectar Steam", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Perfil Steam · 76561198000000001" })).toHaveCount(0);
    await expect.poll(() => sent.at(-1)).toEqual([]);
  } finally { await close(); }
});

test("Spotify activity publishes on ready, clears when disabled and resumes after reconnect", async () => {
  const { app, page, close } = await launch();
  const sent: any[] = [];
  let socket: any;
  const ready = { t: "READY", d: { user: { id: "me", username: "me", profile: { displayName: "Pessoa", avatarUrl: null } }, servers: [], dms: [], relationships: [], presences: {}, activities: {}, instance: { name: "Teste", activityArtwork: false } } };
  try {
    // This test supplies synthetic activity; native polling must not overwrite it.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler("activity:configure");
      ipcMain.handle("activity:configure", () => ({ supported: true, error: null, activities: [] }));
    });
    await page.route("https://sharing.test/api/**", (route) => route.fulfill({ contentType: "application/json", body: "[]" }));
    await page.routeWebSocket("wss://sharing.test/gateway", (ws) => {
      socket = ws;
      ws.onMessage((message) => {
        const data = JSON.parse(String(message));
        if (data.op === "identify") ws.send(JSON.stringify(ready));
        if (data.op === "activity") sent.push(data.activities);
      });
    });
    await page.evaluate(async () => {
      const { addAccount } = await import(/* @vite-ignore */ `${location.origin}/src/client.ts`);
      const { setState, getState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      if (!getState().settings.shareActivity) throw new Error("Activity must default to enabled");
      setState((s: any) => { s.desktopActivity = { supported: true, error: null, activities: [{ kind: "music", provider: "spotify", name: "Faixa publicada", artist: "Artista", artwork: "data:image/jpeg;base64,/9j/AA==" }] }; });
      addAccount({ id: "sharing", url: "https://sharing.test", token: "synthetic", userId: "me", instanceName: "Teste" });
    });
    await expect.poll(() => sent.some((items) => items[0]?.name === "Faixa publicada")).toBe(true);
    expect(sent.find((items) => items[0]?.name === "Faixa publicada")[0].artwork).toBeUndefined();
    await page.getByRole("button", { name: "Configurações", exact: true }).click();
    await page.getByRole("button", { name: "Atividade", exact: true }).click();
    await expect(page.getByRole("switch")).toHaveCount(1);
    await page.getByRole("switch", { name: "Compartilhar minha atividade", exact: true }).uncheck();
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    await expect.poll(() => sent.at(-1)).toEqual([]);
    await page.getByRole("switch", { name: "Compartilhar minha atividade", exact: true }).check();
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.desktopActivity = { supported: true, error: null, activities: [{ kind: "music", provider: "spotify", name: "Faixa após reconexão", artist: "Artista", artwork: "data:image/jpeg;base64,/9j/AA==" }] }; });
    });
    sent.length = 0;
    ready.d.instance.activityArtwork = true;
    socket.close({ code: 1001 });
    await expect.poll(() => sent.some((items) => items[0]?.name === "Faixa após reconexão")).toBe(true);
    expect(sent.find((items) => items[0]?.name === "Faixa após reconexão")[0].artwork).toBe("data:image/jpeg;base64,/9j/AA==");
  } finally { await close(); }
});

test("searchable permission targets distinguish roles and people and guard changes", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        const state = s.instances.test.serverStates.server;
        state.roles.push({ id: "moderators", serverId: "server", name: "Moderação", permissions: 0, position: 1, color: "#6dd7b2" });
        state.channels[0].overwrites = [{ targetId: "moderators", targetType: "role", allow: 1, deny: 0 }];
      });
    });
    await page
      .locator(".channel")
      .filter({ has: page.locator(".channel-name", { hasText: /^geral$/ }) })
      .hover();
    await page.getByTitle("Editar canal", { exact: true }).first().click();
    await page.getByRole("button", { name: "Permissões", exact: true }).click();
    await page.getByRole("combobox", { name: "Cargo ou membro" }).click();
    await expect(page.locator(".entity-popover")).toBeInViewport();
    await expect(page.locator(".entity-custom")).toHaveText("Personalizado");
    await page.screenshot({ path: join(capture, "permission-targets.png") });
    await page.getByPlaceholder("Buscar por nome ou usuário…").fill("modera");
    await page.getByRole("option", { name: /Moderação/ }).click();
    await expect(page.getByRole("combobox", { name: "Cargo ou membro" })).toContainText("Moderação");
    await page
      .getByRole("radiogroup", { name: "Enviar mensagens", exact: true })
      .getByRole("radio", { name: "Permitir", exact: true })
      .click();
    await expect(page.locator(".settings-savebar")).toBeVisible();
    await page.getByRole("combobox", { name: "Cargo ou membro" }).click();
    await page.getByPlaceholder("Buscar por nome ou usuário…").fill("tester");
    await page.getByRole("option", { name: /tester/ }).click();
    await expect(page.getByRole("heading", { name: "Salvar suas alterações?" })).toBeVisible();
    await page.getByRole("button", { name: "Descartar alterações", exact: true }).click();
    await expect(page.getByRole("combobox", { name: "Cargo ou membro" })).toContainText("Pessoa de teste");
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        s.settings.theme = "light";
      });
    });
    await page.setViewportSize({ width: 940, height: 620 });
    await page.getByRole("combobox", { name: "Cargo ou membro" }).click();
    await page.screenshot({ path: join(capture, "permission-targets-light-minimum.png") });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  } finally {
    await close();
  }
});

test("message search filters, pagination, context jump and return to latest", async () => {
  const { app, page, close } = await launch();
  try {
    await seed(page);
    let queries: URLSearchParams[] = [];
    const message = {
      id: "found",
      channelId: "general",
      author: { id: "person", username: "tester", profile: { displayName: "Pessoa de teste", avatarUrl: null } },
      content: "Uma conversa encontrada sobre planejamento",
      createdAt: "2026-10-01T12:00:00.000Z",
      editedAt: null,
      replyToId: null,
      attachments: [],
      mentionIds: [],
      mentionsEveryone: false,
    };
    // Channel messages are plain again (TODO item 3): the server searches them.
    const searchQueries: string[] = [];
    await page.route('https://experience.test/api/search/messages?**', (route) => {
      const query = new URL(route.request().url()).searchParams;
      searchQueries.push(query.toString());
      return route.fulfill({ json: { items: query.get('cursor') ? [] : [{ message, channelName: 'geral', serverId: 'server' }], nextCursor: query.get('cursor') ? null : 'found' } });
    });
    await page.route("https://experience.test/api/channels/general/messages?**", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify(new URL(route.request().url()).searchParams.has("around") ? [message] : []),
      }),
    );
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("heading", { name: "Buscar em Comunidade de teste" })).toBeVisible();
    await page.getByRole("textbox", { name: "Buscar mensagens", exact: true }).fill("planejamento");
    await page.getByRole("button", { name: "Filtros", exact: true }).click();
    await page.getByRole("combobox", { name: "No canal", exact: true }).click();
    await page.getByRole("option", { name: "#geral", exact: true }).click();
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page.locator(".search-result")).toHaveCount(1);
    queries=searchQueries.map((q)=>new URLSearchParams(q));
    expect(queries[0]!.get('channelId')).toBe('general');expect(queries[0]!.get('serverId')).toBe('server');
    await page.screenshot({ path: join(capture, "message-search.png") });
    await page.setViewportSize({ width: 940, height: 620 });
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        s.settings.theme = "light";
      });
    });
    await page.screenshot({ path: join(capture, "message-search-light-minimum.png") });
    await page.getByRole("button", { name: "Depois de", exact: true }).click();
    await expect(page.locator(".calendar-popover")).toBeInViewport();
    await fullyInside(page, ".calendar-popover", 48);
    await page.screenshot({ path: join(capture, "search-calendar.png") });
    await page.getByRole("button", { name: "Limpar data", exact: true }).click();
    await page.getByRole("button", { name: "Antes de", exact: true }).click();
    await fullyInside(page, ".calendar-popover", 48);
    await page.screenshot({ path: join(capture, "search-calendar-before.png") });
    await page.getByRole("button", { name: "Limpar data", exact: true }).click();
    await page.setViewportSize({ width: 1320, height: 840 });
    await page.getByRole("button", { name: "Mais resultados", exact: true }).click();
    await expect.poll(()=>searchQueries.length).toBe(2);
    queries=searchQueries.map((q)=>new URLSearchParams(q));expect(queries[1]!.get('cursor')).toBe('found');
    await page.locator(".search-result").click();
    await expect(page.locator('[data-message-id="found"]')).toBeInViewport();
    await expect(page.locator(".search-highlight")).toHaveCount(1);
    await page.screenshot({ path: join(capture, "search-context.png") });
    await page.getByRole("button", { name: /Voltar às mais recentes/ }).click();
    await expect(page.locator(".return-latest")).toHaveCount(0);
  } finally {
    await close();
  }
});

test("friend activity is distinct from public membership and shared action dialogs work", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        const i = s.instances.test;
        const friend = { id: "friend", username: "bruna", profile: { displayName: "Bruna", avatarUrl: null } },
          stranger = { id: "stranger", username: "outro", profile: { displayName: "Outro membro", avatarUrl: null } };
        i.relationships = [{ user: friend, status: "friend" }];
        i.serverStates.server.members.push(
          ...[friend, stranger].map((user) => ({
            user,
            nick: null,
            presence: "online",
            roleIds: ["server"],
            joinedAt: new Date().toISOString(),
          })),
        );
        i.activities = {
          friend: [
            { kind: "game", provider: "steam", name: "Jogo de teste", appId: "480" },
            { kind: "music", provider: "spotify", name: "Faixa de teste", artist: "Artista de teste" },
          ],
          stranger: [{ kind: "game", provider: "steam", name: "Atividade confidencial", appId: "123" }],
        };
      });
    });
    await expect(page.locator(".friend-activities")).toContainText("Jogo de teste");
    await expect(page.getByText("Atividade confidencial", { exact: true })).toHaveCount(0);
    await page.locator(".friend-activities > button").click();
    await expect(page.getByRole("dialog", { name: "Perfil de Bruna" })).toBeInViewport();
    await expect(page.getByRole("link", { name: "Ver Jogo de teste na Steam" })).toHaveAttribute(
      "href",
      "https://store.steampowered.com/app/480/",
    );
    await page.screenshot({ path: join(capture, "friend-activity.png") });
    await page.setViewportSize({ width: 940, height: 620 });
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        s.settings.theme = "light";
      });
    });
    await expect(page.getByRole("dialog", { name: "Perfil de Bruna" })).toBeInViewport();
    await fullyInside(page, ".member-profile");
    await page.screenshot({ path: join(capture, "friend-activity-light-minimum.png") });
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1320, height: 840 });
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        s.instances.test.relationships = [];
      });
    });
    await expect(page.locator(".friend-activities")).toHaveCount(0);
    await page.evaluate(async () => {
      const { confirmAction, promptText } = await import(/* @vite-ignore */ `${location.origin}/src/components/ui/action-dialog.tsx`);
      (window as any).answers = [];
      void confirmAction("Excluir o item de teste?").then((value) => (window as any).answers.push(value));
      void promptText("Escreva o nome de teste").then((value) => (window as any).answers.push(value));
    });
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    await page.getByRole("textbox", { name: "Sua resposta" }).fill("Annoy");
    await page.getByRole("button", { name: "Confirmar", exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).answers)).toEqual([false, "Annoy"]);
    await page.getByRole("button", { name: "Configurações", exact: true }).click();
    await page.getByRole("button", { name: "Atividade", exact: true }).click();
    await expect(page.getByRole("switch", { name: /Compartilhar minha atividade/ })).toBeChecked();
    await page.getByRole("switch", { name: /Compartilhar minha atividade/ }).uncheck();
    await expect(page.locator(".settings-savebar")).toBeVisible();
    await page.screenshot({ path: join(capture, "activity-settings.png") });
    await page.getByRole("button", { name: "Redefinir", exact: true }).click();
    await expect(page.getByRole("switch", { name: /Compartilhar minha atividade/ })).toBeChecked();
  } finally {
    await close();
  }
});

test("wheel zoom and native in-app audio/video lifecycle", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.route("https://experience.test/image.png", async (route) =>
      route.fulfill({ contentType: "image/png", body: await readFile("build/icon.png") }),
    );
    await page.route("https://experience.test/audio.wav", (route) => route.fulfill({ contentType: "audio/wav", body: silence() }));
    const video = await readFile("tests/fixtures/flower.webm");
    await page.route("https://experience.test/video.webm", (route) =>
      route.fulfill({ contentType: "video/webm", body: Buffer.from(video) }),
    );
    await page.getByRole("button", { name: "Visualizar imagem.png" }).click();
    await expect(page.locator(".viewer-file-info")).toContainText("512 × 512");
    const viewport = (await page.locator(".viewer-viewport").boundingBox())!;
    await page.mouse.move(viewport.x + viewport.width / 2, viewport.y + viewport.height / 2);
    await page.mouse.wheel(0, -280);
    await expect
      .poll(async () => Number((await page.getByRole("button", { name: "Ajustar imagem à janela" }).textContent())!.replace("%", "")))
      .toBeGreaterThan(100);
    await page.mouse.wheel(0, 2000);
    await expect(page.getByRole("button", { name: "Ajustar imagem à janela" })).toHaveText("100%");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Reproduzir silencio.wav" }).click();
    await expect.poll(() => page.locator(".media-stage audio").evaluate((el: HTMLAudioElement) => el.duration)).toBeGreaterThan(5);
    await page.getByRole("button", { name: "Reproduzir", exact: true }).click();
    await expect(page.getByRole("button", { name: "Pausar", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Pausar", exact: true }).click();
    await page.getByRole("combobox", { name: "Velocidade de reprodução" }).click();
    await page.getByRole("option", { name: "1.5×", exact: true }).click();
    expect(await page.locator(".media-stage audio").evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.5);
    await page.getByRole("slider", { name: "Volume da mídia" }).focus();
    await page.keyboard.press("Home");
    for (let index = 0; index < 5; index++) await page.keyboard.press("ArrowRight");
    expect(await page.locator(".media-stage audio").evaluate((el: HTMLAudioElement) => el.volume)).toBe(0.25);
    await page.screenshot({ path: join(capture, "media-audio.png") });
    const audio = await page.locator(".media-stage audio").elementHandle();
    await page.keyboard.press("Escape");
    expect(await audio!.evaluate((el: HTMLAudioElement) => el.paused)).toBe(true);
    await page.getByRole("button", { name: "Reproduzir video-teste.webm" }).click();
    expect(video.length).toBeGreaterThan(200);
    await expect.poll(() => page.locator(".media-stage video").evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThanOrEqual(2);
    await page.getByRole("button", { name: "Reproduzir", exact: true }).click();
    await expect.poll(() => page.locator(".media-stage video").evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(0);
    await page.screenshot({ path: join(capture, "media-video.png") });
    await page.getByRole("button", { name: "Vídeo em tela cheia" }).click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.classList.contains("media-viewer"))).toBe(true);
    await page.getByRole("combobox", { name: "Velocidade de reprodução" }).click();
    await expect(page.getByRole("listbox")).toBeInViewport();
    await page.screenshot({ path: join(capture, "media-fullscreen.png") });
    await page.getByRole("option", { name: "2×", exact: true }).click();
    expect(await page.locator(".media-stage video").evaluate((el: HTMLVideoElement) => el.playbackRate)).toBe(2);
    await page.evaluate(() => document.exitFullscreen());
    await page.keyboard.press("Escape");
  } finally {
    await close();
  }
});

test("the image viewer is a slim frame around the picture with screenshot-style annotations", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.route("https://experience.test/image.png", async (route) =>
      route.fulfill({ contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: await readFile("build/icon.png") }),
    );
    await page.getByRole("button", { name: "Visualizar imagem.png" }).click();
    const viewer = page.locator(".image-viewer");
    await expect(page.locator(".viewer-file-info")).toContainText("512 × 512");
    // The frame hugs a small picture instead of taking the window, under a single thin bar.
    const frame = (await viewer.boundingBox())!;
    const windowWidth = await page.evaluate(() => window.innerWidth);
    expect(frame.width).toBeLessThan(windowWidth - 200);
    expect((await page.locator(".viewer-bar").boundingBox())!.height).toBeLessThanOrEqual(45);
    await expect(page.locator(".viewer-footer")).toHaveCount(0);
    await page.screenshot({ path: join(capture, "image-viewer-slim.png") });

    await page.getByRole("button", { name: "Anotar imagem", exact: true }).click();
    const tools = page.getByRole("toolbar", { name: "Ferramentas de anotação" });
    await expect(tools).toBeVisible();
    const layer = page.locator(".viewer-layer");
    const box = (await layer.boundingBox())!;
    const at = (x: number, y: number) => ({ x: box.x + box.width * x, y: box.y + box.height * y });
    const drag = async (from: [number, number], to: [number, number]) => {
      const a = at(...from), b = at(...to);
      await page.mouse.move(a.x, a.y); await page.mouse.down();
      await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2); await page.mouse.move(b.x, b.y); await page.mouse.up();
    };
    const shapes = () => page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>(".viewer-layer")!;
      const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
      let painted = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) painted++;
      return painted;
    });
    // Arrow is the default tool; keyboard letters switch tools like in screenshot tools.
    await expect(tools.getByRole("button", { name: "Seta", exact: true })).toHaveAttribute("aria-pressed", "true");
    await drag([0.15, 0.8], [0.45, 0.55]);
    const afterArrow = await shapes();
    expect(afterArrow).toBeGreaterThan(200);
    await page.keyboard.press("r");
    await expect(tools.getByRole("button", { name: "Retângulo", exact: true })).toHaveAttribute("aria-pressed", "true");
    await tools.getByRole("button", { name: "Cor #0a84ff", exact: true }).click();
    await drag([0.55, 0.1], [0.9, 0.35]);
    expect(await shapes()).toBeGreaterThan(afterArrow);
    await tools.getByRole("button", { name: "Numerar", exact: true }).click();
    await page.mouse.click(at(0.2, 0.2).x, at(0.2, 0.2).y);
    await page.mouse.click(at(0.3, 0.2).x, at(0.3, 0.2).y);
    await tools.getByRole("button", { name: "Texto", exact: true }).click();
    await page.mouse.click(at(0.1, 0.4).x, at(0.1, 0.4).y);
    await page.getByRole("textbox", { name: "Texto", exact: true }).fill("Olha aqui");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: "Texto", exact: true })).toHaveCount(0);
    const annotated = await shapes();
    await page.keyboard.press("Control+z");
    expect(await shapes()).toBeLessThan(annotated);
    await page.keyboard.press("Control+Shift+z");
    expect(await shapes()).toBe(annotated);
    // A crop dims everything outside it and decides the size of the result.
    await page.keyboard.press("x");
    await drag([0.1, 0.1], [0.6, 0.85]);
    await expect(page.locator(".viewer-crop")).toBeVisible();
    await page.screenshot({ path: join(capture, "image-viewer-annotate.png") });

    // Saving downloads the annotated, cropped picture as a PNG.
    await page.evaluate(() => {
      (window as any).__saved = null;
      HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) { if (this.download) (window as any).__saved = { name: this.download, href: this.href }; };
    });
    await page.keyboard.press("Control+s");
    await expect.poll(() => page.evaluate(() => (window as any).__saved?.name)).toBe("imagem-anotada.png");
    const saved = await page.evaluate(async () => {
      const image = new Image();
      image.src = (window as any).__saved.href;
      await image.decode();
      return { width: image.naturalWidth, height: image.naturalHeight };
    });
    expect(Math.abs(saved.width - 256)).toBeLessThanOrEqual(3);
    expect(Math.abs(saved.height - 384)).toBeLessThanOrEqual(3);
    // Copying puts the picture on the system clipboard.
    await page.getByRole("button", { name: "Copiar imagem", exact: true }).click();
    await expect(page.getByText("Imagem copiada.")).toBeVisible();
    // Escape leaves the tools first, then closes the viewer.
    await page.keyboard.press("Escape");
    await expect(tools).toHaveCount(0);
    await expect(viewer).toBeVisible();
    // The edit goes out as a new picture in the message being written; the original attachment is untouched.
    await page.getByRole("button", { name: "Enviar como nova imagem", exact: true }).click();
    await expect(viewer).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Visualizar imagem.png" }).locator("img")).toHaveAttribute("src", "https://experience.test/image.png");
    const pending = page.locator(".pending-files .pending-file");
    await expect(pending).toHaveCount(1);
    await expect(pending).toContainText("imagem-anotada.png");
    // What was copied pastes into the composer as a picture, like a screenshot.
    await page.getByRole("textbox", { name: "Conversar em #geral" }).focus();
    await page.keyboard.press("Control+v");
    await expect(pending).toHaveCount(2);
    await page.screenshot({ path: join(capture, "image-viewer-attached.png") });
  } finally { await close(); }
});

test("animated menus, custom selects, color history and unsaved settings", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.getByRole("button", { name: "Menu de Comunidade de teste" }).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
    await page.screenshot({ path: join(capture, "server-menu.png") });
    await page.getByRole("menu").evaluate((element) => {
      (window as any).menuExit = false;
      element.addEventListener("animationstart", (event) => {
        if ((event as AnimationEvent).animationName === "menu-out") (window as any).menuExit = true;
      });
    });
    await page.keyboard.press("Escape");
    await expect.poll(() => page.evaluate(() => (window as any).menuExit)).toBe(true);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => {
      navigator.mediaDevices.enumerateDevices = async () =>
        [
          {
            kind: "audioinput",
            deviceId: "test-mic",
            label: "Microfone com um nome de dispositivo muito longo para verificar a quebra de texto",
            groupId: "test",
            toJSON() {
              return this;
            },
          },
        ] as MediaDeviceInfo[];
    });
    await page.getByRole("button", { name: "Configurações", exact: true }).click();
    await page.getByRole("button", { name: "Voz e vídeo", exact: true }).click();
    await page.getByRole("combobox", { name: "Microfone", exact: true }).click();
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.screenshot({ path: join(capture, "custom-select.png") });
    await page.getByRole("option", { name: /Microfone com um nome/ }).click();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("annoy.settings") ?? "{}").inputDeviceId ?? "default")).toBe(
      "default",
    );
    await expect(page.getByRole("button", { name: "Salvar alterações", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Aparência", exact: true }).click();
    await page.getByRole("button", { name: "Cor de destaque", exact: true }).click();
    await page.getByLabel("Código hexadecimal de Cor de destaque").fill("#d25cbb");
    await page.getByRole("button", { name: "Usar cor", exact: true }).click();
    await page.getByRole("button", { name: "Cor de destaque", exact: true }).click();
    await expect(page.getByRole("button", { name: "Cor recente #d25cbb" })).toBeVisible();
    const colorRect = (await page.locator(".color-popover").boundingBox())!;
    expect(colorRect.y).toBeGreaterThanOrEqual(0);
    expect(colorRect.y + colorRect.height).toBeLessThanOrEqual(await page.evaluate(() => window.innerHeight));
    await page.screenshot({ path: join(capture, "color-picker.png") });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "Salvar suas alterações?" })).toBeVisible();
    await page.getByRole("button", { name: "Continuar editando" }).click();
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    await expect(page.locator(".settings-savebar")).toHaveCount(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("annoy.settings")!).inputDeviceId)).toBe("test-mic");
    await page.getByRole("button", { name: "Claro", exact: true }).click();
    await page.getByRole("button", { name: "Fechar", exact: true }).click();
    await page.getByRole("button", { name: "Descartar alterações" }).click();
    await expect(page.locator(".user-settings-modal")).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  } finally {
    await close();
  }
});

test("server, role and channel settings share pending-save and exit guards", async () => {
  const { page, close } = await launch();
  const writes: { url: string; body: unknown }[] = [];
  let failChannel = true;
  try {
    await seed(page);
    await page.route("https://experience.test/api/servers/server**", (route) => {
      if (route.request().method() === "PATCH") writes.push({ url: route.request().url(), body: route.request().postDataJSON() });
      return route.fulfill({ contentType: "application/json", body: "{}" });
    });
    await page.route("https://experience.test/api/channels/general", (route) => {
      if (failChannel)
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ message: "Falha de teste ao salvar canal" }),
        });
      writes.push({ url: route.request().url(), body: route.request().postDataJSON() });
      return route.fulfill({ contentType: "application/json", body: "{}" });
    });
    const openServer = async () => {
      await page.getByRole("button", { name: "Menu de Comunidade de teste" }).click();
      await page.getByRole("menuitem", { name: "Configurações do servidor", exact: true }).click();
    };
    await openServer();
    await page.getByLabel("Nome do servidor", { exact: true }).fill("Nome pendente");
    await expect(page.locator(".settings-savebar")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "Salvar suas alterações?" })).toBeVisible();
    await page.getByRole("button", { name: "Descartar alterações" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(writes).toHaveLength(0);
    await openServer();
    await page.getByRole("button", { name: "Cargos", exact: true }).click();
    await page.locator(".role-item").first().click();
    await page.locator(".perm").getByRole("checkbox").first().uncheck();
    await page.getByRole("button", { name: "Visão geral", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Salvar suas alterações?" })).toBeVisible();
    await page.getByRole("button", { name: "Continuar editando" }).click();
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    await expect(page.locator(".settings-savebar")).toHaveCount(0);
    expect(writes[0]!.url).toContain("/roles/server");
    await page.keyboard.press("Escape");
    await page
      .locator(".channel")
      .filter({ has: page.locator(".channel-name", { hasText: /^geral$/ }) })
      .hover();
    await page.getByTitle("Editar canal", { exact: true }).first().click();
    await page.getByLabel("Nome", { exact: true }).fill("novo-canal");
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    await expect(page.locator(".settings-savebar")).toBeVisible();
    await expect(page.getByLabel("Nome", { exact: true })).toHaveValue("novo-canal");
    failChannel = false;
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    await expect(page.locator(".settings-savebar")).toHaveCount(0);
    expect(writes[1]!.body).toMatchObject({ name: "novo-canal" });
    await page.keyboard.press("Escape");
  } finally {
    await close();
  }
});


test("friend sidebar, elapsed activity, animated stack and persistent personal voice volume", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        const user = { id: "friend", username: "bruna", profile: { displayName: "Bruna", avatarUrl: null, bio: "Jogos, música e boas conversas." } };
        const i = s.instances.test;
        i.relationships = [{ user, status: "friend", nickname: "Bru" }];
        i.dms = [{ id: "dm-test", recipients: [user] }];
        i.messages["dm-test"] = { items: [], hasMore: false, loading: false };
        i.activities.friend = [
          { kind: "game", provider: "steam", name: "Jogo de teste", appId: "480", artwork: "https://experience.test/image.png", startedAt: Date.now() - 125000 },
          { kind: "music", provider: "spotify", name: "Faixa de teste", artist: "Artista de teste", artwork: "https://experience.test/image.png", startedAt: Date.now() - 60000 }
        ];
        s.view = { kind: "home", accountId: "test", dmId: "dm-test" };
      });
    });
    const sidebar = page.getByRole("complementary", { name: "Perfil de Bruna" });
    await expect(sidebar).toBeVisible();
    await expect(sidebar.getByRole("heading", { name: "Bru", exact: true })).toBeVisible();
    await expect(sidebar).toContainText("Jogos, música e boas conversas.");
    await expect(sidebar.locator(".activity-elapsed").first()).toContainText("02:");
    await expect(sidebar.locator(".activity-game .activity-artwork")).toHaveCSS("border-radius", "12px");
    await expect(sidebar.locator(".activity-stack")).not.toHaveClass(/expanded/);
    await sidebar.locator(".activity-stack").hover();
    await expect(sidebar.locator(".activity-stack")).toHaveClass(/expanded/);
    await page.getByRole("heading", { name: "Bru", exact: true }).first().hover();
    const slider = sidebar.getByRole("slider");
    await slider.focus(); await slider.press("Home"); await slider.press("ArrowRight");
    await expect(sidebar.locator("output")).toHaveText("1%");
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("annoy.settings")!).userVolumes['["test","friend"]'])).toBe(1);
    await page.getByRole("button", { name: "Ocultar perfil do amigo" }).click();
    await expect(sidebar).toHaveCount(0);
    await page.getByRole("button", { name: "Mostrar perfil do amigo" }).click();
    await expect(sidebar.locator("output")).toHaveText("1%");
    const card = await sidebar.locator(".activity-game").boundingBox(), volume = await sidebar.locator(".user-volume").boundingBox();
    expect(volume!.y).toBeGreaterThan(card!.y + card!.height);
    await page.screenshot({ path: join(capture, "dm-profile-stack-dark.png") });
    await page.setViewportSize({ width: 940, height: 620 });
    await page.evaluate(async () => { const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); setState((s: any) => { s.settings.theme = "light"; s.settings.channelsWidth = 380; }); });
    await expect(page.locator(".composer")).toBeVisible();
    await expect(sidebar).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect((await page.locator(".dm-conversation > .chat").boundingBox())!.width).toBeGreaterThanOrEqual(360);
    await page.screenshot({ path: join(capture, "dm-profile-stack-light-minimum.png") });
    const toggle = sidebar.locator(".activity-stack-toggle");
    await toggle.focus();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await sidebar.evaluate((element) => { element.scrollTop = 250; });
    await page.screenshot({ path: join(capture, "dm-profile-expanded-light-minimum.png") });
    // A pasted screenshot shows its picture in the DM composer before it is sent.
    const png = (await readFile("build/icon.png")).toString("base64");
    await page.locator(".dm-conversation .composer textarea").evaluate((textarea, data) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], "image.png", { type: "image/png" }));
      textarea.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    }, png);
    const pasted = page.locator(".dm-conversation .pending-file");
    await expect(pasted).toHaveCount(1);
    await expect.poll(() => pasted.locator(".pending-preview img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(pasted.locator(".pending-file-size")).not.toBeEmpty();
    await page.screenshot({ path: join(capture, "dm-pasted-image-preview-light.png") });
    await pasted.getByRole("button", { name: "Remover image.png" }).click();
    await expect(pasted).toHaveCount(0);
  } finally { await close(); }
});

test("personal volume accepts 200%, isolates accounts and restores after renderer reload", async () => {
  const { page, close } = await launch();
  try {
    const result = await page.evaluate(async () => {
      const { setUserVolume } = await import(/* @vite-ignore */ `${location.origin}/src/client.ts`);
      const { getState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      const volumeKey = (accountId: string) => JSON.stringify([accountId, "friend"]);
      setUserVolume("account-a", "friend", 200);
      const saved = getState().settings.userVolumes;
      const values = [saved[volumeKey("account-a")] ?? 100, saved[volumeKey("account-b")] ?? 100];
      setUserVolume("account-a", "friend", 0);
      return values;
    });
    expect(result).toEqual([200, 100]);
    await page.reload();
    expect(await page.evaluate(async () => {
      const { getState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      return getState().settings.userVolumes['["account-a","friend"]'];
    })).toBe(0);
  } finally { await close(); }
});

test("Windows close hides Annoy and a second instance restores it", async () => {
  test.skip(process.platform !== "win32");
  const { app, close } = await launch();
  try {
    expect(await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]!; window.close(); return { visible: window.isVisible(), destroyed: window.isDestroyed() }; })).toEqual({ visible: false, destroyed: false });
    expect(await app.evaluate(({ app, BrowserWindow }) => { app.emit("second-instance", {}, [], ""); return BrowserWindow.getAllWindows()[0]!.isVisible(); })).toBe(true);
  } finally { await close(); }
});

test("RNNoise loads its local worklet and releases the microphone", async () => {
  const { page, close } = await launch({ fakeMedia: true });
  try {
    const result = await page.evaluate(async () => {
      const { openMic } = await import(/* @vite-ignore */ `${location.origin}/src/noise.ts`);
      // The OBS-style filter chain (item 4) ends the graph; RNNoise sits before it.
      const connected: string[] = [];
      const connect = AudioNode.prototype.connect as (...args: unknown[]) => unknown;
      AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) { connected.push((args[0] as object).constructor.name); return connect.apply(this, args); } as typeof AudioNode.prototype.connect;
      const mic = await openMic("default", "rnnoise");
      AudioNode.prototype.connect = connect as typeof AudioNode.prototype.connect;
      const result = { node: connected.includes("RnnoiseWorkletNode") ? "RnnoiseWorkletNode" : connected.join(","), sampleRate: mic.ctx.sampleRate, state: mic.track.readyState };
      mic.stop();
      return { ...result, stopped: mic.track.readyState };
    });
    expect(result.sampleRate).toBe(48000);
    expect(result.node).toBe("RnnoiseWorkletNode");
    expect(result.state).toBe("live"); expect(result.stopped).toBe("ended");
    await expect(page.locator(".toast")).toHaveCount(0);
  } finally { await close(); }
});


test("both voice backends send screen audio separately and explain incompatible servers", async () => {
  const { page, close } = await launch();
  try {
    for (const backend of ["builtin", "cloudflare"]) {
      const result = await page.evaluate(async (backend) => {
        const { VoiceSession } = await import(/* @vite-ignore */ `${location.origin}/src/voice.ts`);
        const { CloudflareVoiceSession } = await import(/* @vite-ignore */ `${location.origin}/src/voice-cloudflare.ts`);
        const { getState, setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
        const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 180;
        const ctx = new AudioContext();
        const published: string[] = [], requested: boolean[] = [];
        const original = navigator.mediaDevices.getDisplayMedia;
        navigator.mediaDevices.getDisplayMedia = async (constraints) => {
          requested.push(!!constraints?.audio);
          const video = canvas.captureStream().getVideoTracks()[0]!;
          return new MediaStream([video, ...(constraints?.audio ? ctx.createMediaStreamDestination().stream.getAudioTracks() : [])]);
        };
        const Session = backend === "builtin" ? VoiceSession : CloudflareVoiceSession;
        const session: any = new Session({ voice: async () => ({}) } as any, "channel", "me", { ...getState().settings, screenAudio: true }, () => {}, () => {}, "account");
        session.canStream = true;
        session.send = { produce: async (options: any) => { published.push(options.appData.source); return { id: options.appData.source, close() {} }; } };
        session.pc = { createOffer: async () => ({}), setLocalDescription: async () => {}, localDescription: { sdp: "" } };
        session.publish = async (_track: any, _kind: string, source: string) => { published.push(source); return { trackName: source, transceiver: { sender: { replaceTrack: async () => {} }, stop() {} } }; };
        // Linux takes the sound from a PipeWire virtual microphone, absent on machines without PipeWire.
        const linux = window.annoy?.platform === "linux";
        const linuxSound = linux && (await window.annoy!.screenAudio.start()) !== null;
        if (linux) await window.annoy!.screenAudio.stop();
        try {
          session.serverScreenAudio = true;
          await session.startVideo("screen");
          const audioTrack = session.screenAudio?.track;
          await session.stopVideo("screen");
          const stopped = audioTrack?.readyState;
          session.serverScreenAudio = false;
          setState((s: any) => { s.toast = null; });
          await session.startVideo("screen");
          const explanation = getState().toast?.text;
          await session.stopVideo("screen");
          return { requested, published, stopped, explanation, supported: window.annoy?.platform === "win32" || linux, displayAudio: window.annoy?.platform === "win32", supportsAudio: window.annoy?.platform === "win32" || linuxSound };
        } finally { navigator.mediaDevices.getDisplayMedia = original; await ctx.close(); }
      }, backend);
      // Only Windows asks the screen capture itself for sound.
      expect(result.requested).toEqual([result.displayAudio, false]);
      expect(result.published).toEqual(result.supportsAudio ? ["screen", "screen_audio", "screen"] : ["screen", "screen"]);
      if (result.supportsAudio) expect(result.stopped).toBe("ended");
      expect(result.explanation).toContain(result.supported ? "screen_audio" : "Windows");
    }
  } finally { await close(); }
});


test("global search keeps server context and server editing saves image drafts", async () => {
  const {page,close}=await launch(); const writes:string[]=[];
  try {
    await seed(page);
    await page.evaluate(async()=>{
      const {setState}=await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s:any)=>{const i=s.instances.test;i.instance={...i.instance,groupActivity:true,serverIcons:true};const user={id:"peer",username:"grupo",profile: { displayName: "Pessoa do grupo", avatarUrl: null }};i.serverStates.server.members.push({user,nick:null,presence:"online",roleIds:["server"],joinedAt:new Date().toISOString()});i.activities.peer=[{kind:"game",provider:"steam",name:"Jogo do grupo",appId:"480",artwork:"https://experience.test/image.png",startedAt:Date.now()-200000}];});
    });
    await expect(page.getByRole("button",{name:"Buscar mensagens (Ctrl+K)"})).toHaveCount(1);
    const searches: string[] = [];
    await page.route("https://experience.test/api/search/messages?**", route => { searches.push(route.request().url()); return route.fulfill({ json: { items: [], nextCursor: null } }); });
    await page.locator(".titlebar .titlebar-search").click();
    await page.getByRole("textbox", { name: "Buscar mensagens", exact: true }).fill("conversa");
    await page.getByRole("textbox", { name: "Buscar mensagens", exact: true }).press("Enter");
    await expect.poll(() => searches.length).toBe(1);
    expect(new URL(searches[0]!).searchParams.get("serverId")).toBe("server");
    expect(new URL(searches[0]!).searchParams.get("q")).toBe("conversa");
    await page.keyboard.press("Escape");
    await expect(page.locator(".friend-activities")).toContainText("Jogo do grupo");
    await expect(page.locator(".friend-activities")).toContainText("Atividades do grupo");
    await page.screenshot({path:join(capture,"group-search-dark.png")});
    await page.route("https://experience.test/api/servers/server**",async(route)=>{
      if(route.request().method()==="PATCH"){writes.push("name");const body=route.request().postDataJSON();return route.fulfill({contentType:"application/json",body:JSON.stringify({id:"server",name:body.name,ownerId:"person",iconUrl:null})});}await route.continue();
    });
    await page.route("https://experience.test/api/servers/server/icon",(route)=>{writes.push("icon");return route.fulfill({contentType:"application/json",body:JSON.stringify({id:"server",name:"Comunidade renovada",ownerId:"person",iconUrl:"https://experience.test/image.png"})});});
    await page.getByRole("button",{name:"Menu de Comunidade de teste"}).click();
    await page.getByRole("menuitem",{name:"Configurações do servidor",exact:true}).click();
    await page.getByLabel("Imagem do servidor",{exact:true}).setInputFiles("build/icon.png");
    // A still image is framed (square) before it becomes the draft.
    const iconCrop=page.getByRole("dialog",{name:"Enquadre a imagem do servidor"});
    await expect(iconCrop.locator(".server-icon-crop-mask")).toBeVisible();
    await iconCrop.getByRole("button",{name:"Usar este recorte",exact:true}).click();
    await expect(iconCrop).toHaveCount(0);
    await expect.poll(()=>page.getByAltText("Prévia da imagem do servidor").evaluate((img:HTMLImageElement)=>[img.naturalWidth,img.naturalHeight])).toEqual([512,512]);
    await page.getByLabel("Nome do servidor",{exact:true}).fill("Comunidade renovada");
    expect(writes).toHaveLength(0);
    await expect(page.getByAltText("Prévia da imagem do servidor")).toHaveAttribute("src",/^blob:/);
    await page.screenshot({path:join(capture,"server-edit-image-dark.png")});
    await page.setViewportSize({width:940,height:620});
    await page.evaluate(async()=>{const {setState}=await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);setState((s:any)=>{s.settings.theme="light";});});
    await fullyInside(page,".server-settings-modal");
    await page.screenshot({path:join(capture,"server-edit-image-light-minimum.png")});
    await page.getByRole("button",{name:"Salvar alterações",exact:true}).click();
    await expect(page.locator(".settings-savebar")).toHaveCount(0);expect(writes).toEqual(["name","icon"]);
    await expect(page.locator(".tab-tile .server-icon")).toHaveAttribute("src","https://experience.test/image.png");
    await page.keyboard.press("Escape");
    await page.evaluate(async()=>{const {setState}=await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);setState((s:any)=>{s.modal={kind:"addTab"};});});
    await page.getByRole("tab",{name:"Serviços e sites"}).click();
    await page.getByRole("button",{name:/Ver todos os serviços/}).click();
    await expect(page.locator(".service-card .service-logo")).toHaveCount(6);
    for(const img of await page.locator(".service-card .service-logo").all())await expect.poll(()=>img.evaluate((image:HTMLImageElement)=>image.naturalWidth)).toBeGreaterThan(0);
    await page.locator(".service-card").last().scrollIntoViewIfNeeded();
    await page.screenshot({path:join(capture,"official-service-logos-light.png")});
  } finally {await close();}
});

test("a server cover replaces the default art at the top of the channel list and saves as a draft", async () => {
  const { page, close } = await launch();
  const writes: { kind: string; body?: unknown }[] = [];
  try {
    await seed(page);
    const setInstance = (banners: boolean) => page.evaluate(async (banners) => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { const i = s.instances.test; i.instance = { ...i.instance, serverIcons: true, serverBanners: banners }; });
    }, banners);
    await setInstance(true);
    const cover = page.locator(".live-community-cover");
    await expect(cover.locator(".scenery")).toBeVisible();
    await expect(cover.locator(".live-cover-photo")).toHaveCount(0);
    await page.route("https://experience.test/api/servers/server", async (route) => {
      if (route.request().method() !== "PATCH") return route.continue();
      const body = route.request().postDataJSON(); writes.push({ kind: "patch", body });
      return route.fulfill({ json: { id: "server", name: body.name, ownerId: "person", iconUrl: null, bannerUrl: null } });
    });
    await page.route("https://experience.test/api/servers/server/banner", (route) => {
      writes.push({ kind: "banner" });
      return route.fulfill({ json: { id: "server", name: "Comunidade de teste", ownerId: "person", iconUrl: null, bannerUrl: "https://experience.test/image.png" } });
    });
    const openSettings = async () => {
      await page.getByRole("button", { name: "Menu de Comunidade de teste" }).click();
      await page.getByRole("menuitem", { name: "Configurações do servidor", exact: true }).click();
    };
    await openSettings();
    const editor = page.locator(".server-banner-editor");
    await expect(editor.getByRole("heading", { name: "Capa do servidor" })).toBeVisible();
    await expect(page.locator(".server-profile-cover .scenery")).toBeVisible();
    await page.getByLabel("Arquivo da capa do servidor", { exact: true }).setInputFiles("build/icon.png");
    // The cover is framed wide, with the always-visible part dashed inside.
    const coverCrop = page.getByRole("dialog", { name: "Enquadre a capa do servidor" });
    const frame = coverCrop.locator(".server-cover-crop-mask");
    await expect(frame).toBeVisible();
    const guide = await frame.evaluate((element) => {
      const area = element.getBoundingClientRect(), after = getComputedStyle(element, "::after");
      return { ratio: Math.round(area.width / area.height * 10) / 10, left: parseFloat(after.left) / area.width, top: parseFloat(after.top) / area.height, dashed: after.borderTopStyle };
    });
    expect(guide.ratio).toBe(2.4);
    expect(guide.dashed).toBe("dashed");
    expect(guide.left).toBeGreaterThan(0.1);
    expect(guide.top).toBeGreaterThan(0.05);
    await page.screenshot({ path: join(capture, "server-cover-crop-dark.png") });
    await coverCrop.getByRole("button", { name: "Usar este recorte", exact: true }).click();
    await expect(coverCrop).toHaveCount(0);
    await expect(page.getByAltText("Prévia da capa do servidor")).toHaveAttribute("src", /^blob:/);
    await expect.poll(() => page.getByAltText("Prévia da capa do servidor").evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([960, 400]);
    // The same original can be framed again before saving.
    await editor.getByRole("button", { name: "Ajustar recorte", exact: true }).click();
    await expect(coverCrop).toBeVisible();
    await coverCrop.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(coverCrop).toHaveCount(0);
    expect(writes).toHaveLength(0);
    await page.screenshot({ path: join(capture, "server-cover-settings-dark.png") });
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    await expect(page.locator(".settings-savebar")).toHaveCount(0);
    expect(writes.map((write) => write.kind)).toEqual(["patch", "banner"]);
    expect(writes[0]!.body).not.toHaveProperty("bannerUrl");
    await page.keyboard.press("Escape");
    await expect(cover).toHaveClass(/has-banner/);
    await expect(cover.locator(".live-cover-photo")).toHaveAttribute("src", "https://experience.test/image.png");
    await expect(cover.locator(".scenery")).toHaveCount(0);
    await expect(cover.locator(".live-community-identity")).toContainText("Comunidade de teste");
    await page.locator(".resizable-panel.channels").screenshot({ path: join(capture, "server-cover-channel-list-dark.png") });
    // The server's card in the Servers tab shows the same cover.
    await page.route("https://experience.test/api/servers?**", (route) => route.fulfill({ json: { servers: [{ id: "server", name: "Comunidade de teste", ownerId: "person", iconUrl: null, bannerUrl: "https://experience.test/image.png" }], total: 1, nextCursor: null } }));
    await page.locator(".directory-tab:not(.store-tab)").click();
    const card = page.locator(".server-directory-card");
    await expect(card).toHaveCount(1);
    await expect(card.locator(".live-directory-card-photo")).toHaveAttribute("src", "https://experience.test/image.png");
    await expect(card.locator(".scenery")).toHaveCount(0);
    await page.screenshot({ path: join(capture, "server-cover-directory-dark.png") });
    await card.click();
    await expect(cover).toHaveClass(/has-banner/);
    // Back to the default art.
    writes.length = 0;
    await openSettings();
    await editor.getByRole("button", { name: "Usar a capa padrão", exact: true }).click();
    await expect(page.locator(".server-profile-cover .scenery")).toBeVisible();
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    await expect(page.locator(".settings-savebar")).toHaveCount(0);
    expect(writes).toEqual([{ kind: "patch", body: { name: "Comunidade de teste", bannerUrl: null } }]);
    await page.keyboard.press("Escape");
    await expect(cover.locator(".scenery")).toBeVisible();
    await expect(cover).not.toHaveClass(/has-banner/);
    // An instance without covers explains why there is nothing to upload.
    await setInstance(false);
    await openSettings();
    await expect(editor).toContainText("Atualize a instância para usar uma capa própria.");
    await expect(page.getByLabel("Arquivo da capa do servidor", { exact: true })).toHaveCount(0);
  } finally { await close(); }
});

test("server settings pages that fetch their data (bans, stickers, integrations) finish loading", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { const i = s.instances.test; i.instance = { ...i.instance, serverStickers: true, integrations: true }; });
    });
    await page.route("https://experience.test/api/servers/server/stickers", (route) => route.fulfill({ json: { stickers: [], limit: 30 } }));
    await page.getByRole("button", { name: "Menu de Comunidade de teste" }).click();
    await page.getByRole("menuitem", { name: "Configurações do servidor", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Comunidade de teste · Configurações", exact: true });
    const content = settings.locator(".settings-content");
    await settings.getByRole("button", { name: "Banimentos", exact: true }).click();
    await expect(content).toContainText("Ninguém foi banido.");
    await settings.getByRole("button", { name: "Figurinhas", exact: true }).click();
    await expect(content.getByRole("heading", { name: "Figurinhas", exact: true })).toBeVisible();
    await expect(content).not.toContainText("Carregando…");
    await settings.getByRole("button", { name: "Integrações", exact: true }).click();
    await expect(content.locator(".server-integrations")).toBeVisible();
    await expect(content).not.toContainText("Carregando…");
    // Coming back reloads the page instead of staying on the placeholder.
    await settings.getByRole("button", { name: "Banimentos", exact: true }).click();
    await expect(content).toContainText("Ninguém foi banido.");
  } finally { await close(); }
});

test("user settings manage the account's store integrations without leaving the server", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    const settings = page.getByRole("dialog").filter({ has: page.locator(".settings-sidebar") });
    const openSettings = () => page.evaluate(async () => {
      const { openModal } = await import(/* @vite-ignore */ `${location.origin}/src/components/ui.tsx`);
      openModal({ kind: "userSettings" });
    });
    await openSettings();
    await settings.getByRole("button", { name: "Integrações", exact: true }).click();
    const content = settings.locator(".account-integrations");
    await expect(content.getByRole("heading", { name: "Integrações" })).toBeVisible();
    await expect(content).toContainText("sem sair de onde você está");
    // This fixture has no Annoy cloud session: the catalog fails, says so and offers to retry in place.
    await expect(content).toContainText("Não foi possível carregar a Loja.");
    await content.getByRole("button", { name: "Tentar de novo" }).click();
    await expect(content.getByRole("button", { name: "Tentar de novo" })).toBeVisible();
    await settings.getByRole("searchbox", { name: "Buscar configurações" }).fill("chave api");
    await expect(settings.locator(".settings-sidebar nav button")).toHaveText(["Integrações"]);
    // Still in the server: managing integrations never navigated to the Store.
    expect(await page.evaluate(async () => { const { getState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); return getState().view.kind; })).toBe("server");
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
    // Integrations belong to the Annoy account: without one the page is not offered.
    await page.evaluate(async () => { const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); setState((s: any) => { s.global = null; }); });
    await openSettings();
    await expect(settings.locator(".settings-sidebar nav")).toBeVisible();
    await expect(settings.getByRole("button", { name: "Integrações", exact: true })).toHaveCount(0);
  } finally { await close(); }
});

test("emoji reactions toggle, the Annoy set shows for everyone and the library imports and restores packs", async()=>{
  const {app,page,close}=await launch();
  try{
    await seed(page);await annoySetFixture(page);
    await page.evaluate(async()=>{const {setState}=await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);setState((s:any)=>{s.instances.test.instance={...s.instances.test.instance,reactions:true};});});
    const reactions = await uiReactionFixture(app);
    const row=page.locator('[data-message-id="message"]');await row.hover();
    await row.getByRole("button",{name:"Adicionar reação",exact:true}).click();
    await page.getByRole("dialog",{name:"Escolher reação"}).getByRole("button",{name:"positivo gostei",exact:true}).click();
    const reaction=row.getByRole("button",{name:"👍: 1 reação",exact:true});await expect(reaction).toHaveAttribute("aria-pressed","true");
    await reaction.click();await expect(reaction).toHaveCount(0);expect(reactions.writes).toEqual(["PUT","DELETE"]);
    await page.getByRole("button",{name:"Emojis, GIFs e figurinhas",exact:true}).click();
    const picker=page.getByRole("dialog",{name:"Emojis, GIFs e figurinhas"});
    await picker.getByRole("button",{name:"sorriso feliz",exact:true}).click();
    await expect(page.locator(".composer textarea")).toHaveValue("😀");
    await page.getByRole("button",{name:"Emojis, GIFs e figurinhas",exact:true}).click();await picker.getByRole("button",{name:"Gerenciar",exact:true}).click();
    await page.getByLabel("Importar imagens da biblioteca",{exact:true}).setInputFiles("tests/fixtures/profile-animation.gif");
    await expect(page.locator(".media-library-settings .expression-installed")).toContainText("Minha coleção");
    await page.screenshot({path:join(capture,"media-store-dark.png")});
    await page.getByRole("button",{name:"Fechar",exact:true}).last().click();
    await page.getByRole("button",{name:"Emojis, GIFs e figurinhas",exact:true}).click();await picker.getByRole("tab",{name:"Figurinhas",exact:true}).click();
    await expect(picker.locator(".expression-group").filter({hasText:"Annoy"}).locator(".sticker-grid img")).toHaveCount(2);
    await page.screenshot({path:join(capture,"sticker-library-dark.png")});
    const sent=await uiSendFixture(app);
    await picker.getByRole("button",{name:"Gato",exact:true}).click();await expect.poll(()=>sent.sends.map((send)=>send.content)).toEqual([`https://cdn.experience.test/i/${"1".repeat(40)}.png`]);await expect(page.locator(".composer textarea")).toHaveValue("😀");await expect(page.locator(".pending-file")).toHaveCount(0);
    // The GIF tab has only Favorites and GIPHY; imported GIFs stay in Manage.
    await page.getByRole("button",{name:"Emojis, GIFs e figurinhas",exact:true}).click();await picker.getByRole("tab",{name:"GIFs",exact:true}).click();
    await expect(picker.getByRole("button",{name:"profile-animation.gif",exact:true})).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.setViewportSize({width:940,height:620});
    await page.evaluate(async()=>{const {setState}=await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);setState((s:any)=>{s.settings.theme="light";});});
    await page.getByRole("button",{name:"Emojis, GIFs e figurinhas",exact:true}).click();await picker.getByRole("tab",{name:"Figurinhas",exact:true}).click();
    await fullyInside(page,".expression-picker",0);await page.screenshot({path:join(capture,"sticker-library-light-minimum.png")});
    await picker.getByRole("button",{name:"Gerenciar",exact:true}).click();await page.screenshot({path:join(capture,"media-store-light-minimum.png")});
    await page.reload();
    const saved=await page.evaluate(async()=>{const {readPacks}=await import(/* @vite-ignore */ `${location.origin}/src/features/expression/library.ts`);return(await readPacks()).map((pack)=>({name:pack.name,count:pack.items.length,blob:pack.items[0]?.blob?.size}));});
    expect(saved.map((pack)=>pack.name)).toEqual(["Minha coleção"]);
    expect(saved.some((pack)=>pack.name==="Minha coleção"&&pack.count===1&&pack.blob!>0)).toBe(true);
  }finally{await close();}
});

test("GIPHY goes through cdnannoy with no key in the app and shares a link without copying media",async()=>{
 const {page,close}=await launch();
 try{
  await seed(page);
  const gifRequests:string[]=[];
  await page.route("https://api.giphy.com/**",(route)=>{gifRequests.push(route.request().url());return route.abort();});
  await page.route(/^https:\/\/cdn\.experience\.test\/v1\/gifs/,(route)=>{gifRequests.push(route.request().url());return route.fulfill({contentType:"application/json",headers:{"access-control-allow-origin":"*"},body:JSON.stringify({data:[{id:"syntheticGIF",title:"GIF sintético de teste",images:{fixed_height:{url:"https://media.giphy.com/media/synthetic/giphy.gif"},original:{url:"https://media.giphy.com/media/synthetic/giphy.gif"}}}],pagination:{offset:0,count:1,total_count:1}})});});
  await page.route("https://media.giphy.com/**",async(route)=>route.fulfill({contentType:"image/gif",body:await readFile("tests/fixtures/profile-animation.gif")}));
  await page.getByRole("button",{name:"Emojis, GIFs e figurinhas",exact:true}).click();
  const picker=page.getByRole("dialog",{name:"Emojis, GIFs e figurinhas"});await picker.getByRole("tab",{name:"GIFs",exact:true}).click();await picker.getByRole("button",{name:"GIPHY",exact:true}).click();
  await expect(picker.getByRole("button",{name:"GIF sintético de teste"})).toBeVisible();await expect(picker.getByAltText("Powered by GIPHY")).toBeVisible();
  await page.screenshot({path:join(capture,"giphy-picker-dark.png")});
  await picker.getByRole("button",{name:"GIF sintético de teste"}).click();await expect(page.locator(".composer textarea")).toHaveValue("https://giphy.com/gifs/syntheticGIF");
  expect(await page.evaluate(async()=>{const {readPacks}=await import(/* @vite-ignore */ `${location.origin}/src/features/expression/library.ts`);return(await readPacks()).length;})).toBe(0);
  expect(gifRequests.length).toBeGreaterThan(0);
  expect(gifRequests.every((url)=>url.startsWith("https://cdn.experience.test/v1/gifs")&&!url.includes("api_key"))).toBe(true);
 }finally{await close();}
});

test("stream start has a distinct room cue and message senders stay silent",async()=>{
 const {page,close}=await launch();let socket:WebSocketRoute;
 try{
  await seed(page,(ws)=>{socket=ws;});
  await page.evaluate(async()=>{
   const {setState}=await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
   const create=AudioContext.prototype.createOscillator;(window as any).feedbackFrequencies=[];
   AudioContext.prototype.createOscillator=function(){const oscillator=create.call(this),start=oscillator.start.bind(oscillator);oscillator.start=function(...args){(window as any).feedbackFrequencies.push(oscillator.frequency.value);start(...args);};return oscillator;};
   setState((s:any)=>{s.voice={accountId:"test",serverId:"server",channelId:"voice",status:"connected",canStream:true,camera:false,screen:false};const state=(userId:string)=>({userId,serverId:"server",channelId:"voice",selfMute:false,selfDeaf:false,serverMute:false,speaking:false,screen:false,video:false});s.instances.test.serverStates.server.voiceStates=[state("person"),state("peer")];});
  });
  const frequencies=()=>page.evaluate(()=>(window as any).feedbackFrequencies as number[]);
  const stream=(userId:string,channelId="voice")=>socket.send(JSON.stringify({t:"VOICE_STATE_UPDATE",d:{userId,serverId:"server",state:{userId,serverId:"server",channelId,selfMute:false,selfDeaf:false,serverMute:false,speaking:false,screen:true,video:false}}}));
  stream("peer");await expect.poll(frequencies).toEqual([523,784,1047,784]);stream("peer");expect(await frequencies()).toHaveLength(4);
  stream("person");await expect.poll(async()=>(await frequencies()).length).toBe(8);stream("other","elsewhere");
  const message=(id:string,author:string)=>socket.send(JSON.stringify({t:"MESSAGE_CREATE",d:{id,channelId:"general",author:{id:author,username:author,profile: { displayName: author, avatarUrl: null }},content:id,createdAt:new Date().toISOString(),editedAt:null,replyToId:null,attachments:[],mentionIds:[],mentionsEveryone:false}}));
  message("own-message","person");await expect(page.getByText("own-message",{exact:true})).toBeVisible();expect(await frequencies()).toHaveLength(8);
  message("received-message","peer");await expect.poll(async()=>(await frequencies()).length).toBe(10);expect((await frequencies()).slice(-2)).toEqual([880,1175]);
 }finally{await close();}
});


test("media pack export round-trips blobs and rejects malformed packages",async()=>{
 const {page,close}=await launch();
 try{
  const result=await page.evaluate(async()=>{
   const {installPack,readPacks,exportPack,parsePack,removePack}=await import(/* @vite-ignore */ `${location.origin}/src/features/expression/library.ts`);
   const png="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
   await installPack(parsePack({name:"Pacote de teste",author:"Annoy",license:"CC0",source:"local",items:Array.from({length:6},(_,i)=>({name:`item ${i}`,kind:"sticker",url:png}))}));const first=(await readPacks())[0]!;
   const exported=JSON.parse(await (await exportPack(first)).text());const imported=parsePack(exported);await installPack(imported);
   const copy=(await readPacks()).find((pack)=>pack.id===imported.id)!;
   const same=Array.from(new Uint8Array(await first.items[0]!.blob!.arrayBuffer())).join()===Array.from(new Uint8Array(await copy.items[0]!.blob!.arrayBuffer())).join();
   let rejected=0;for(const raw of [null,{}, {...exported,items:[{name:"invalid",kind:"emoji",emoji:"<script>"}]}, {...exported,items:Array(61).fill(exported.items[0])}]){try{parsePack(raw);}catch{rejected++;}}
   await removePack(first.id);return {same,count:copy.items.length,rejected,remaining:(await readPacks()).length};
  });expect(result).toEqual({same:true,count:6,rejected:4,remaining:1});
 }finally{await close();}
});


test("packaged renderer shows the Annoy stickers without a development server URL",async()=>{
 const {app,page,close}=await launch({packaged:true});
 try{
  await annoySetFixture(page);
  expect(page.url()).toMatch(/^file:/);
  const user={id:"production",username:"production",profile: { displayName: "Pessoa", avatarUrl: null }};
  const server={id:"packaged-server",name:"Servidor",ownerId:user.id,iconUrl:null};
  const channel={id:"packaged-general",serverId:server.id,type:"text",name:"geral",topic:"",parentId:null,position:0,overwrites:[]};
  await page.route("https://packaged.test/api/**",(route)=>route.fulfill({contentType:"application/json",headers:{"access-control-allow-origin":"*"},body:JSON.stringify(new URL(route.request().url()).pathname.endsWith(`/servers/${server.id}`)?{server,channels:[channel],roles:[{id:server.id,serverId:server.id,name:"Membros",permissions:2147483647,position:0,color:null}],members:[{user,nick:null,presence:"online",roleIds:[server.id],joinedAt:new Date().toISOString()}],voiceStates:[],permissions:2147483647}:[])}));
  await page.routeWebSocket("wss://packaged.test/gateway",(socket)=>socket.onMessage((raw)=>{const message=JSON.parse(String(raw));if(message.op==="identify")socket.send(JSON.stringify({t:"READY",d:{user,servers:[server],dms:[],relationships:[],presences:{[user.id]:"online"},activities:{},instance:{isAdmin:false,registration:"open",voiceBackend:"builtin",reactions:true,groupActivity:true}}}));if(message.op==="heartbeat")socket.send(JSON.stringify({t:"HEARTBEAT_ACK",d:null}));}));
  // Synthetic legacy-token fixture exercises one-time migration; production
  // persistence writes token-empty metadata and uses the OS secret store.
  await page.evaluate(async({user,server,channel})=>{const account={id:"packaged",url:"https://packaged.test",token:"synthetic",userId:user.id,instanceName:"Instância"};const saved=await window.annoy!.secrets.set("accounts",JSON.stringify([account]));localStorage.setItem("annoy.accounts",JSON.stringify([{...account,token:saved?"":account.token}]));localStorage.setItem("annoy.view",JSON.stringify({kind:"server",accountId:"packaged",serverId:server.id,channelId:channel.id}));localStorage.setItem("annoy.settings",JSON.stringify({shareActivity:false}));},{user,server,channel});
  await page.reload();await page.getByRole("button",{name:"Emojis, GIFs e figurinhas",exact:true}).click();const picker=page.getByRole("dialog",{name:"Emojis, GIFs e figurinhas"});await picker.getByRole("tab",{name:"Figurinhas",exact:true}).click();await expect(picker.locator(".sticker-grid img")).toHaveCount(2);for(const image of await picker.locator(".sticker-grid img").all())await expect.poll(()=>image.evaluate((element:HTMLImageElement)=>element.naturalWidth)).toBeGreaterThan(0);
 }finally{await close();}
});

test("packaged renderer keeps settings saved under the old distopic.* keys (the store must not read before the move)",async()=>{
 const {page,close}=await launch({packaged:true});
 try{
  expect(page.url()).toMatch(/^file:/);
  const filters={gate:{enabled:false,openDb:-26,closeDb:-79,attackMs:25,holdMs:200,releaseMs:150},eq:{enabled:true,lowDb:6.5,midDb:-1,highDb:-8},gain:{enabled:false,db:-1.5},compressor:{enabled:true,thresholdDb:-10,ratio:6,attackMs:37,releaseMs:230,outputDb:3},limiter:{enabled:true,thresholdDb:-6,releaseMs:60}};
  // An install updated from 0.10.0-alpha.4: only the old keys exist.
  await page.evaluate((filters)=>{const current=JSON.parse(localStorage.getItem("annoy.settings")??"{}");localStorage.clear();localStorage.setItem("distopic.settings",JSON.stringify({...current,noiseFilter:"max",vadThreshold:1,appIcon:"classic",micFilters:filters,userVolumes:{"[\"a\",\"b\"]":200}}));},filters);
  await page.reload();
  await page.waitForLoadState("domcontentloaded");
  const after=await page.evaluate(()=>({stored:JSON.parse(localStorage.getItem("annoy.settings")??"null"),old:localStorage.getItem("distopic.settings")}));
  expect(after.old).toBeNull();
  expect(after.stored).toMatchObject({noiseFilter:"max",vadThreshold:1,appIcon:"classic",micFilters:filters,userVolumes:{"[\"a\",\"b\"]":200}});
  // The store must have loaded them: saving any setting writes the whole settings object back.
  await page.getByRole("button",{name:"Configurações",exact:true}).click();
  await page.getByRole("button",{name:"Aparência",exact:true}).click();
  await page.getByLabel("Claro",{exact:true}).click();
  await page.getByRole("button",{name:"Salvar alterações",exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem("annoy.settings")!).theme)).toBe("light");
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem("annoy.settings")!))).toMatchObject({noiseFilter:"max",vadThreshold:1,appIcon:"classic",micFilters:filters});
 }finally{await close();}
});

test("shared reaction chips group participants and ignore a stale native response", async () => {
  const { app, page, close } = await launch();
  let socket: WebSocketRoute;
  let release: (() => Promise<void>) | undefined;
  try {
    await seed(page, (ws) => { socket = ws; });
    const message = await page.evaluate(async () => {
      const { getState, setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        s.instances.test.instance = { ...s.instances.test.instance, reactions: true };
        s.instances.test.messages.general.items[0].reactions = [{ emoji: "👍", userIds: ["peer"] }];
      });
      return getState().instances.test!.messages.general!.items[0]!;
    });
    const reactions = await uiReactionFixture(app);reactions.delay=true;
    release=async()=>{reactions.release?.();};
    const row = page.locator('[data-message-id="message"]');
    await expect(row.getByRole("button", { name: "👍: 1 reação", exact: true })).toHaveAttribute("aria-pressed", "false");
    await row.hover();
    await expect(row.locator(".reaction-quick")).toHaveCount(3);
    await row.getByRole("button", { name: "Reagir com 👍", exact: true }).click();
    await expect.poll(() => !!reactions.release).toBe(true);
    // A newer server update arrives while the reply is late: the late reply must not undo it.
    socket!.send(JSON.stringify({ t: "MESSAGE_UPDATE", d: { ...message, reactions: [{ emoji: "👍", userIds: ["peer", "person", "other"] }] } }));
    await expect(row.getByRole("button", { name: "👍: 3 reações", exact: true })).toHaveAttribute("aria-pressed", "true");
    await release!();
    await expect(row.getByRole("button", { name: "Reagir com 👍", exact: true })).toBeEnabled();
    await expect(row.locator(".message-reactions .reaction")).toHaveCount(1);
    await expect(row.getByRole("button", { name: "👍: 3 reações", exact: true })).toBeVisible();
    const media = await row.locator(".attachments").boundingBox(), chips = await row.locator(".message-reactions").boundingBox();
    expect(chips!.y).toBeGreaterThan(media!.y + media!.height);
    await page.screenshot({ path: join(capture, "shared-reactions-dark.png") });
    await page.setViewportSize({ width: 940, height: 620 });
    await page.evaluate(async () => { const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); setState((s: any) => { s.settings.theme = "light"; }); });
    await row.locator(".message-reactions").scrollIntoViewIfNeeded(); await row.hover();
    await page.screenshot({ path: join(capture, "shared-reactions-light-minimum.png") });
    await row.getByRole("button", { name: "👍: 3 reações", exact: true }).click();
    await expect(row.getByRole("button", { name: "👍: 2 reações", exact: true })).toHaveAttribute("aria-pressed", "false");
  } finally { if (release) await release().catch(() => undefined); await close(); }
});

test("clean navigation starts with direct messages and keeps secondary destinations accessible", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        const instance = s.instances.test;
        instance.servers.push({ id: "second", name: "Outro servidor", ownerId: "person", iconUrl: null });
        instance.dms = [{ id: "old-dm", recipients: [{ id: "friend", username: "amiga", profile: { displayName: "Amiga", avatarUrl: null } }], lastMessageId: "last" }];
        s.services = [{ id: "discord", kind: "discord", name: "Discord", url: "https://discord.com/app" }];
      });
    });
    const rail = page.locator(".topbar");
    await expect(rail.getByRole("button").first()).toHaveAccessibleName("Mensagens diretas");
    await expect(rail.locator(".rail-section-label")).toHaveCount(0);
    await expect(rail.locator(".dm-shortcut")).toHaveCount(0);
    await expect(rail.getByRole("button", { name: "Discord", exact: true })).toBeVisible();
    await expect(rail.getByRole("button", { name: "Comunidade de teste · Instância de teste", exact: true })).toBeVisible();
    await expect(rail.getByRole("button", { name: "Nova aba", exact: true })).toBeVisible();
    await page.screenshot({ path: join(capture, "clean-rail-dark.png") });
    await rail.getByRole("button", { name: "Mensagens diretas", exact: true }).click();
    await expect(page.locator(".chat-header h1")).toHaveText("Amigos");
    await expect(rail.getByRole("button", { name: "Mensagens diretas", exact: true })).toHaveAttribute("aria-current", "page");
    await rail.getByRole("button", { name: "Novidades do Annoy", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Novidades do Annoy", exact: true })).toBeVisible();
    await page.setViewportSize({ width: 940, height: 620 });
    await page.evaluate(async () => { const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); setState((s: any) => { s.settings.theme = "light"; s.view = { kind: "server", accountId: "test", serverId: "server", channelId: "general" }; }); });
    await page.screenshot({ path: join(capture, "clean-rail-light-minimum.png") });
    await page.evaluate(async () => { const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); setState((s: any) => { s.settings.barPosition = "top"; }); });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(rail.getByRole("button", { name: "Mensagens diretas", exact: true })).toBeVisible();
    await page.screenshot({ path: join(capture, "clean-rail-top-light-minimum.png") });
  } finally { await close(); }
});

test("Annoy stickers are sent as their cdnannoy link and drawn at their admannoy size", async () => {
  const { app, page, close } = await launch();
  try {
    await seed(page);
    await annoySetFixture(page);
    // The colored app icon (white shell, dark visor), not a single-color mask.
    await expect(page.locator(".brand img").first()).toHaveAttribute("src", /linearGradient/);
    // Attachments go to the server with the message.
    const sent = await uiSendFixture(app);
    await page.locator(".composer textarea").fill("rascunho");
    await page.getByRole("button", { name: "Emojis, GIFs e figurinhas", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Emojis, GIFs e figurinhas" });
    await picker.getByRole("tab", { name: "Figurinhas", exact: true }).click();
    await expect.poll(() => picker.getByRole("button", { name: "Gato", exact: true }).locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await page.screenshot({ path: join(capture, "usable-stickers-dark.png") });
    await picker.getByRole("button", { name: "Gato", exact: true }).click();
    const link = `https://cdn.experience.test/i/${"1".repeat(40)}.png`;
    // Sent at once as its own message; the draft stays.
    await expect.poll(() => sent.sends.map((send) => send.content)).toEqual([link]);
    await expect(page.locator(".composer textarea")).toHaveValue("rascunho");
    expect(sent.sends.flatMap((send) => send.files)).toEqual([]);
    // A received sticker message: no link text, the image at 96 px.
    await page.evaluate(async (content) => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => { s.instances.test.messages.general.items[0].content = content; });
    }, link);
    const sticker = page.locator('[data-message-id="message"] .annoy-sticker');
    await expect(sticker).toHaveCSS("width", "96px");
    await expect.poll(() => sticker.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await expect(page.locator('[data-message-id="message"] .message-content')).toHaveCount(0);
    await expect(page.locator(".pending-file")).toHaveCount(0);
    const add = page.getByRole("button", { name: "Nova aba", exact: true });
    await expect(add).toHaveCSS("border-top-style", "dashed");
    expect(await add.evaluate((element) => !!element.closest(".tabs-strip"))).toBe(true);
    await add.focus();
    await expect(page.getByRole("tooltip")).toHaveText("Adicionar servidor ou serviço");
    await add.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("tab", { name: "Serviços e sites", exact: true })).toBeVisible();
  } finally { await close(); }
});

test("a local account has only Excluir conta in the user settings, with a second confirmation; the Annoy account has no separate page", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.getByRole("button", { name: "Configurações", exact: true }).click();
    await expect(page.locator(".global-signin-form")).toHaveCount(0);
    const local = page.locator(".local-account");
    await expect(local).toContainText("Instância de teste");
    await expect(page.getByLabel("Nome de exibição de tester", { exact: true })).toHaveCount(0);
    await expect(local.getByRole("button")).toHaveCount(1);
    let deletes = 0;
    await page.route("https://experience.test/api/users/@me", (route) => { if (route.request().method() === "DELETE") deletes++; return route.fulfill({ contentType: "application/json", body: "{}" }); });
    await local.getByRole("button", { name: "Excluir conta", exact: true }).click();
    await expect(page.getByText("Esta é uma conta local de Instância de teste, sem conta Annoy. Não será possível recuperar os dados depois.")).toBeVisible();
    await page.getByLabel("Digite @tester para confirmar").fill("tester");
    await page.getByRole("button", { name: "Excluir conta", exact: true }).last().click();
    await expect(page.getByText("Excluir a conta local de Instância de teste? Os dados não poderão ser recuperados.")).toBeVisible();
    await page.getByRole("button", { name: "Cancelar", exact: true }).last().click();
    expect(deletes).toBe(0);
    await page.screenshot({ path: join(capture, "local-account-delete.png") });
    // The Annoy account lives in "Meu perfil e contas": no separate page and no sign-in form here.
    await expect(page.getByRole("button", { name: "Conta global", exact: true })).toHaveCount(0);
    await expect(page.locator(".global-signin-form")).toHaveCount(0);
  } finally { await close(); }
});
test("friend message reactions explain an old server and work when support is advertised", async () => {
  const { app, page, close } = await launch();
  try {
    await seed(page);
    const reactions = await uiReactionFixture(app);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      setState((s: any) => {
        const i = s.instances.test, friend = { id: "friend", username: "bruna", profile: { displayName: "Bruna", avatarUrl: null } };
        i.relationships = [{ user: friend, status: "friend" }];
        i.dms = [{ id: "dm-friend", recipients: [friend] }];
        i.messages["dm-friend"] = { items: [{ ...i.messages.general.items[0], channelId: "dm-friend", author: friend, attachments: [], protection: "e2ee", reactions: [{ emoji: "👍", userIds: ["friend"] }] }], hasMore: false, loading: false };
        s.view = { kind: "home", accountId: "test", dmId: "dm-friend" };
      });
    });
    const message = page.locator('[data-message-id="message"]');
    await message.hover();
    await message.getByRole("button", { name: "Adicionar reação", exact: true }).click();
    await expect(page.getByText("Esta instância ainda não oferece reações.", { exact: false })).toBeVisible();
    await page.screenshot({ path: join(capture, "reaction-server-requirement-dark.png") });
    await page.evaluate(async () => { const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); setState((s: any) => { s.instances.test.instance = { ...s.instances.test.instance, reactions: true }; }); });
    await message.getByRole("button", { name: "Reagir com 👍", exact: true }).click();
    const reaction = message.getByRole("button", { name: "👍: 2 reações", exact: true });
    await expect(reaction).toHaveAttribute("aria-pressed", "true");
    await reaction.click();
    await expect(message.getByRole("button", { name: "👍: 1 reação", exact: true })).toHaveAttribute("aria-pressed", "false");
    expect(reactions.writes).toEqual(["PUT", "DELETE"]);
  } finally { await close(); }
});

test("compact reactions expand and search while library management lives in settings", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.evaluate(async () => { const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); setState((s: any) => { s.instances.test.instance = { ...s.instances.test.instance, reactions: true }; s.instances.test.messages.general.items[0].protection = "e2ee"; }); });
    const row = page.locator('[data-message-id="message"]');
    await row.hover();
    await row.getByRole("button", { name: "Adicionar reação", exact: true }).click();
    const reactions = page.getByRole("dialog", { name: "Escolher reação" });
    await expect(reactions.locator(".emoji-grid button")).toHaveCount(16);
    await page.screenshot({ path: join(capture, "compact-reactions-dark.png") });
    await reactions.getByRole("button", { name: "Ver todos os emojis", exact: true }).click();
    expect(await reactions.locator(".emoji-grid button").count()).toBeGreaterThan(16);
    await reactions.getByRole("button", { name: "Mostrar menos", exact: true }).click();
    await expect(reactions.locator(".emoji-grid button")).toHaveCount(16);
    await reactions.getByLabel("Buscar emoji para reação", { exact: true }).fill("unicornio");
    await expect(reactions.getByRole("button", { name: "unicórnio", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator(".composer textarea").fill("Meu rascunho continua aqui");
    await page.getByRole("button", { name: "Emojis, GIFs e figurinhas", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Emojis, GIFs e figurinhas" });
    await expect(picker.getByRole("tab")).toHaveCount(3);
    await expect(picker.getByRole("tab", { name: "Loja", exact: true })).toHaveCount(0);
    await expect(picker.getByLabel("Chave de cliente GIPHY")).toHaveCount(0);
    await page.screenshot({ path: join(capture, "simple-media-picker-dark.png") });
    await picker.getByRole("button", { name: "Gerenciar", exact: true }).click();
    const library = page.locator(".media-library-settings");
    await expect(library).toBeVisible();
    await expect(page.getByRole("button", { name: "Emojis e mídia", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(library.getByLabel("Chave de cliente GIPHY")).toHaveCount(0);
    await page.screenshot({ path: join(capture, "media-settings-dark.png") });
    await page.setViewportSize({ width: 940, height: 620 });
    await page.evaluate(async () => { const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); setState((s: any) => { s.settings.theme = "light"; }); });
    expect(await page.locator(".settings-content").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: join(capture, "media-settings-light-minimum.png") });
    await library.getByLabel("Importar imagens da biblioteca", { exact: true }).setInputFiles("tests/fixtures/profile-animation.gif");
    await library.getByRole("button", { name: "Usar Minha coleção", exact: true }).click();
    await page.getByRole("dialog", { name: "Salvar suas alterações?" }).getByRole("button", { name: "Descartar alterações", exact: true }).click();
    await expect(picker.getByRole("tab", { name: "GIFs", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".composer textarea")).toHaveValue("Meu rascunho continua aqui");
    await fullyInside(page, ".expression-picker", 0);
    await page.screenshot({ path: join(capture, "simple-media-picker-light-minimum.png") });
    await page.keyboard.press("Escape");
    await row.scrollIntoViewIfNeeded(); await row.hover();
    await row.getByRole("button", { name: "Adicionar reação", exact: true }).click();
    await fullyInside(page, ".reaction-picker", 0);
    await expect(reactions.locator(".emoji-grid button")).toHaveCount(16);
    await page.screenshot({ path: join(capture, "compact-reactions-light-minimum.png") });
  } finally { await close(); }
});

test("using media from settings respects unsaved settings and works without an active chat", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.getByRole("button", { name: "Configurações", exact: true }).click();
    // Any unsaved user setting: a theme change.
    await page.getByRole("button", { name: "Aparência", exact: true }).click();
    await page.getByLabel("Claro", { exact: true }).click();
    await page.getByRole("button", { name: "Emojis e mídia", exact: true }).click();
    const library = page.locator(".media-library-settings");
    await library.getByLabel("Importar imagens da biblioteca", { exact: true }).setInputFiles("tests/fixtures/profile-animation.gif");
    await library.getByRole("button", { name: "Usar Minha coleção", exact: true }).click();
    const guard = page.getByRole("dialog", { name: "Salvar suas alterações?" });
    await expect(guard).toBeVisible();
    await guard.getByRole("button", { name: "Continuar editando", exact: true }).click();
    await expect(library).toBeVisible();
    await library.getByRole("button", { name: "Usar Minha coleção", exact: true }).click();
    await guard.getByRole("button", { name: "Descartar alterações", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Emojis, GIFs e figurinhas" });
    await expect(picker).toBeVisible();
    await page.keyboard.press("Escape");
    await page.evaluate(async () => { const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`); setState((s: any) => { s.view = { kind: "home", accountId: "test", dmId: null }; }); });
    await page.getByRole("button", { name: "Configurações", exact: true }).click();
    await page.getByRole("button", { name: "Emojis e mídia", exact: true }).click();
    await expect(library.getByRole("button", { name: "Usar Minha coleção", exact: true })).toBeDisabled();
    await expect(library).toContainText("Abra uma conversa para usar seus pacotes.");
  } finally { await close(); }
});

test("curated themes preview, follow system mode, reset overrides and persist only after saving", async () => {
  const { page, close } = await launch();
  try {
    const open = async () => {
      await page.getByRole("button", { name: "Configurações", exact: true }).click();
      await page.getByRole("button", { name: "Aparência", exact: true }).click();
    };
    await open();
    const gallery = page.getByRole("group", { name: "Temas", exact: true });
    const root = page.locator("html");
    for (const mode of ["Claro", "Escuro"]) {
      await page.getByRole("button", { name: mode, exact: true }).click();
      for (const [name, id] of [["Clássico", "classic"], ["Meia-noite", "midnight"], ["Oceano", "ocean"], ["Aurora", "aurora"], ["Sakura", "sakura"], ["Café", "coffee"]]) {
        await gallery.getByRole("button", { name, exact: true }).click();
        await expect(root).toHaveAttribute("data-theme-preset", id!);
        await expect(gallery.getByRole("button", { name, exact: true })).toHaveAttribute("aria-pressed", "true");
        // Every curated palette must keep body text and interactive accents readable.
        const ratios = await page.evaluate(() => {
          const style = getComputedStyle(document.documentElement);
          const lum = (hex: string) => {
            const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4);
            return rgb[0]! * .2126 + rgb[1]! * .7152 + rgb[2]! * .0722;
          };
          const ratio = (a: string, b: string) => { const x = lum(style.getPropertyValue(a).trim()), y = lum(style.getPropertyValue(b).trim()); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
          return [ratio("--text", "--bg-main"), ratio("--accent-strong", "--bg-main"), ratio("--on-accent", "--accent")];
        });
        for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(4.5);
      }
    }
    await gallery.getByRole("button", { name: "Oceano", exact: true }).click();
    await page.screenshot({ path: join(capture, "themes-ocean-dark.png") });
    await page.getByRole("button", { name: "Sistema", exact: true }).click();
    await page.emulateMedia({ colorScheme: "light" });
    await expect(root).toHaveAttribute("data-theme", "light");
    await page.screenshot({ path: join(capture, "themes-ocean-light.png") });
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(root).toHaveAttribute("data-theme", "dark");
    await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
    await page.reload();
    await expect(root).toHaveAttribute("data-theme-preset", "ocean");
    await open();
    await gallery.getByRole("button", { name: "Sakura", exact: true }).click();
    await page.getByRole("button", { name: "Fechar", exact: true }).click();
    await page.getByRole("button", { name: "Descartar alterações", exact: true }).click();
    await expect(root).toHaveAttribute("data-theme-preset", "ocean");
    await open();
    await gallery.getByRole("button", { name: "Clássico", exact: true }).click();
    expect(await root.evaluate(el => el.style.getPropertyValue("--bg-main"))).toBe("");
    await page.getByRole("button", { name: "Cor de destaque", exact: true }).click();
    await page.getByRole("textbox", { name: "Código hexadecimal de Cor de destaque", exact: true }).fill("#ff8877");
    await page.locator(".color-popover").getByRole("button", { name: "Usar cor", exact: true }).click();
    await expect(page.getByRole("button", { name: "Restaurar cores originais", exact: true })).toBeEnabled();
    await gallery.getByRole("button", { name: "Oceano", exact: true }).click();
    await expect(page.getByRole("button", { name: "Restaurar cores originais", exact: true })).toBeDisabled();
  } finally { await close(); }
});

test("own screen share fullscreen button toggles and tracks browser fullscreen changes", async () => {
  const { page, close } = await launch();
  try {
    await seed(page);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      const { putTile } = await import(/* @vite-ignore */ `${location.origin}/src/media.ts`);
      const canvas = document.createElement("canvas"); canvas.width = 640; canvas.height = 360;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#143552"; context.fillRect(0, 0, canvas.width, canvas.height);
      putTile({ key: "local:screen", userId: "person", source: "screen", stream: canvas.captureStream(1), local: true });
      setState((s: any) => {
        s.view = { kind: "server", accountId: "test", serverId: "server", channelId: "voice" };
        s.voice = { accountId: "test", serverId: "server", channelId: "voice", status: "connected", canStream: true, camera: false, screen: true };
        s.instances.test.serverStates.server.voiceStates = [{ userId: "person", channelId: "voice", selfMute: false, selfDeaf: false, serverMute: false, speaking: false, video: false, screen: true }];
      });
    });
    const card = page.locator(".stage-card.video.screen");
    await expect(card).toBeVisible();
    const toggle = card.locator(".stage-corner button").last();
    await card.hover();
    await toggle.click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await card.hover();
    await toggle.click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
    await expect(toggle).toHaveAttribute("title", "Tela cheia");
    await toggle.click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await expect(toggle).toHaveAttribute("title", "Sair da tela cheia");
    // Browser-initiated exit emits fullscreenchange, just as leaving with Escape does.
    await page.evaluate(() => document.exitFullscreen());
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
    await expect(toggle).toHaveAttribute("title", "Tela cheia");
    await expect(card.locator("video")).toBeVisible();
  } finally { await close(); }
});

test("screen sources and quality change on both voice backends without ending the stream", async () => {
  const { page, close } = await launch();
  try {
    for (const backend of ["builtin", "cloudflare"]) {
      const result = await page.evaluate(async backend => {
        const { VoiceSession } = await import(/* @vite-ignore */ `${location.origin}/src/voice.ts`);
        const { CloudflareVoiceSession } = await import(/* @vite-ignore */ `${location.origin}/src/voice-cloudflare.ts`);
        const { getState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
        const { videoTiles } = await import(/* @vite-ignore */ `${location.origin}/src/media.ts`);
        const original = navigator.mediaDevices.getDisplayMedia;
        const canvas = document.createElement("canvas"); canvas.width = 640; canvas.height = 360;
        const tracks: MediaStreamTrack[] = [], caps: number[] = [], constraints: any[] = [];
        let cancelled = false, replaced = 0, closed = 0, publications = 0, rejectReplace = false, rejectQuality = false;
        navigator.mediaDevices.getDisplayMedia = async () => {
          if (cancelled) throw new DOMException("Cancelled", "NotAllowedError");
          const track = canvas.captureStream(1).getVideoTracks()[0]!; tracks.push(track);
          const apply = track.applyConstraints.bind(track);
          track.applyConstraints = async options => { constraints.push(options); await apply(options); };
          return new MediaStream([track]);
        };
        const replace = async () => { if (rejectReplace) throw new Error("replacement failed"); replaced++; };
        const bitrate = async (cap: number) => { if (rejectQuality) { rejectQuality = false; throw new Error("encoder failed"); } caps.push(cap); };
        const producer = { id: "same-screen", replaceTrack: replace, setRtpEncodingParameters: async ({ maxBitrate }: any) => bitrate(maxBitrate), close: () => { closed++; } };
        const sender = { replaceTrack: replace, getParameters: () => ({ encodings: [{}] }), setParameters: async ({ encodings }: any) => bitrate(encodings[0].maxBitrate) };
        const Session = backend === "builtin" ? VoiceSession : CloudflareVoiceSession;
        const session: any = new Session({ voice: async () => ({}) } as any, "channel", "me", { ...getState().settings, screenAudio: false }, () => {}, () => {}, "account");
        session.canStream = true;
        session.send = { produce: async () => { publications++; return producer; } };
        session.pc = { close() {} };
        session.publish = async () => { publications++; return { trackName: "same-screen", transceiver: { sender } }; };
        const audio = new AudioContext(), sound = audio.createMediaStreamDestination().stream.getAudioTracks()[0]!;
        try {
          await session.startVideo("screen");
          const entry = session.video.get("screen"), initial = entry.track;
          session.screenAudio = backend === "builtin" ? { producer, track: sound } : { trackName: "sound", transceiver: { sender }, track: sound };
          cancelled = true;
          try { await session.replaceScreen(); } catch { /* OS picker was cancelled. */ }
          const cancellationKept = entry.track === initial && initial.readyState === "live";
          cancelled = false;
          await session.replaceScreen();
          const current = entry.track;
          initial.dispatchEvent(new Event("ended"));
          const keptSender = session.video.get("screen") === entry;
          await session.updateScreenQuality({ screenHeight: 720, screenFps: 60 });
          const updated = constraints.at(-1), savedFps = session.settings.screenFps;
          rejectQuality = true;
          try { await session.updateScreenQuality({ screenHeight: 480, screenFps: 15 }); } catch { /* Roll back the capture and encoder together. */ }
          const rolledBack = session.settings.screenFps === savedFps && constraints.at(-1).frameRate.max === 60;
          rejectReplace = true;
          try { await session.replaceScreen(); } catch { /* Failed sender replacement also preserves the old capture. */ }
          const failureKept = entry.track === current && current.readyState === "live";
          const preview = videoTiles().find((tile: any) => tile.key === "local:screen");
          const result = { cancellationKept, keptSender, failureKept, rolledBack, oldEnded: initial.readyState === "ended", audioLive: sound.readyState === "live", previewMatches: preview?.stream.getVideoTracks()[0] === current, publications, replaced, closed, fps: updated.frameRate.max, height: updated.height.max, caps: caps.length, failedTrackEnded: tracks.at(-1)!.readyState === "ended" };
          // A share ending while the system picker is open must not revive it.
          session.unpublish = async () => {};
          const capture = navigator.mediaDevices.getDisplayMedia;
          let release!: (value: MediaStream) => void;
          navigator.mediaDevices.getDisplayMedia = () => new Promise(resolve => { release = resolve; });
          rejectReplace = false;
          const pending = session.replaceScreen();
          await session.stopVideo("screen");
          const stale = canvas.captureStream(1);
          release(stale); await pending;
          return { ...result, stoppedStaysStopped: !session.isSharing("screen") && stale.getTracks().every(track => track.readyState === "ended") };
        } finally { navigator.mediaDevices.getDisplayMedia = original; tracks.forEach(track => track.stop()); sound.stop(); await audio.close(); }
      }, backend);
      expect(result).toEqual({ cancellationKept: true, keptSender: true, failureKept: true, rolledBack: true, oldEnded: true, audioLive: true, previewMatches: true, publications: 1, replaced: 1, closed: 0, fps: 60, height: 720, caps: 2, failedTrackEnded: true, stoppedStaysStopped: true });
    }
  } finally { await close(); }
});

test("camera keeps the full frame and call window shares controls and returns media on close", async () => {
  const { app, page, close } = await launch();
  try {
    await seed(page);
    await page.evaluate(async () => {
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      const { putTile } = await import(/* @vite-ignore */ `${location.origin}/src/media.ts`);
      const canvas = document.createElement("canvas"); canvas.width = 640; canvas.height = 480;
      const ctx = canvas.getContext("2d")!; ctx.fillStyle = "#143552"; ctx.fillRect(0, 0, 640, 480);
      ctx.fillStyle = "#f0b429"; for (const [x, y] of [[0, 0], [560, 0], [0, 400], [560, 400]]) ctx.fillRect(x!, y!, 80, 80);
      putTile({ key: "local:camera", userId: "person", source: "camera", stream: canvas.captureStream(1), local: true });
      setState((s: any) => {
        s.view = { kind: "server", accountId: "test", serverId: "server", channelId: "voice" };
        s.voice = { accountId: "test", serverId: "server", channelId: "voice", status: "connected", canStream: true, camera: true, screen: false };
        s.instances.test.serverStates.server.voiceStates = [{ userId: "person", channelId: "voice", selfMute: false, selfDeaf: false, serverMute: false, speaking: false, video: true, screen: false }];
        const peer = { id: "peer", username: "peer", profile: { displayName: "Pessoa na chamada", avatarUrl: null } };
        s.instances.test.serverStates.server.members.push({ user: peer, nick: null, presence: "online", roleIds: ["server"], joinedAt: new Date().toISOString() });
        s.instances.test.serverStates.server.voiceStates.push({ userId: peer.id, channelId: "voice", selfMute: false, selfDeaf: false, serverMute: false, speaking: false, video: false, screen: false });
      });
    });
    const camera = page.locator(".stage-card.camera");
    await expect(camera).toBeVisible();
    await expect(camera.locator("video")).toHaveCSS("object-fit", "contain");
    const openWindow = page.getByRole("button", { name: "Abrir chamada em janela separada", exact: true });
    await expect(openWindow).toHaveCount(1);
    await expect(page.locator(".stage-window-controls").getByRole("button", { name: "Abrir chamada em janela separada", exact: true })).toBeVisible();
    const controlBounds = await page.locator(".stage-controls").boundingBox(), buttonBounds = await openWindow.boundingBox();
    expect(buttonBounds!.y).toBeGreaterThanOrEqual(controlBounds!.y);
    expect(buttonBounds!.x).toBeGreaterThan(controlBounds!.x + controlBounds!.width / 2);
    await expect(page.locator(".chat-header, .voice-panel").getByRole("button", { name: "Abrir chamada em janela separada", exact: true })).toHaveCount(0);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.setWindowOpenHandler(() => ({ action: "deny" })));
    await openWindow.click();
    await expect(page.getByRole("status").filter({ hasText: "Não foi possível abrir a janela da chamada" })).toBeVisible();
    await expect(camera).toBeVisible();
    expect(app.windows()).toHaveLength(1);
    await page.screenshot({ path: join(capture, "call-window-bottom-button.png") });
    // The existing media-window policy must also accept the call window.
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]!.webContents.setWindowOpenHandler(({ url, frameName }) => ({
        action: url === "about:blank" && frameName.startsWith("annoy-stream:") ? "allow" : "deny",
      }));
    });
    const popupEvent = app.waitForEvent("window");
    await page.getByRole("button", { name: "Abrir chamada em janela separada", exact: true }).first().click();
    const popup = await popupEvent;
    const remoteCamera = popup.locator(".stage-card.camera");
    await expect(remoteCamera).toBeVisible();
    await expect(camera).toHaveCount(0);
    await expect(remoteCamera.locator("video")).toHaveCSS("object-fit", "contain");
    await popup.locator(".stage-card.person .profile-trigger").click();
    await expect(popup.locator(".member-profile")).toBeVisible();
    await expect(page.locator(".member-profile")).toHaveCount(0);
    await popup.keyboard.press("Escape");
    const mic = popup.locator(".stage-controls button").first();
    await mic.click();
    expect(await page.evaluate(async () => (await import(/* @vite-ignore */ `${location.origin}/src/store.ts`)).getState().settings.selfMute)).toBe(true);
    await remoteCamera.hover();
    await remoteCamera.getByRole("button", { name: "Tela cheia", exact: true }).click();
    await expect.poll(() => popup.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await expect(remoteCamera.locator("video")).toHaveCSS("object-fit", "contain");
    await remoteCamera.getByRole("button", { name: "Sair da tela cheia", exact: true }).click();
    await expect.poll(() => popup.evaluate(() => document.fullscreenElement === null)).toBe(true);
    const bounds = await remoteCamera.boundingBox(), controls = await popup.locator(".stage-controls").boundingBox();
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(controls!.y + 1);
    // Capture through Electron after leaving native fullscreen; CDP capture of
    // the detached surface can wait indefinitely for the old fullscreen frame.
    const popupWindow = await app.browserWindow(popup);
    const picture = await popupWindow.evaluate(async window => (await window.capturePage()).toPNG().toString("base64"));
    expect(Buffer.from(picture, "base64").length).toBeGreaterThan(0);
    await writeFile(join(capture, "call-window-camera.png"), Buffer.from(picture, "base64"));
    await popup.getByRole("button", { name: "Voltar para a janela principal", exact: true }).click();
    await expect(camera).toBeVisible();
    const nextWindow = app.waitForEvent("window");
    await page.getByRole("button", { name: "Abrir chamada em janela separada", exact: true }).first().click();
    const next = await nextWindow; await expect(next.locator(".stage-card.camera")).toBeVisible();
    await next.close();
    await expect(camera).toBeVisible();
    expect(await page.evaluate(async () => (await import(/* @vite-ignore */ `${location.origin}/src/media.ts`)).videoTiles()[0].stream.getVideoTracks()[0].readyState)).toBe("live");
  } finally { await close(); }
});

test("live stream settings switch sources and apply resolution and FPS from the call controls", async () => {
  const { app, page, close } = await launch();
  try {
    await seed(page);
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler("screen:mode"); ipcMain.handle("screen:mode", () => "app");
      ipcMain.removeHandler("screen:sources"); ipcMain.handle("screen:sources", () => [
        { id: "screen:test", name: "Tela de teste", kind: "screen", thumbnail: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" },
        { id: "window:test", name: "Janela de teste", kind: "window", thumbnail: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" },
      ]);
    });
    await page.evaluate(async () => {
      const { VoiceSession } = await import(/* @vite-ignore */ `${location.origin}/src/voice.ts`);
      const { joinVoice, startScreenShare } = await import(/* @vite-ignore */ `${location.origin}/src/client.ts`);
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      const canvas = document.createElement("canvas"); canvas.width = 640; canvas.height = 360;
      (window as any).screenCaptures = []; (window as any).cancelScreenCapture = false;
      navigator.mediaDevices.getDisplayMedia = async () => {
        if ((window as any).cancelScreenCapture) throw new DOMException("cancelled", "NotAllowedError");
        const stream = canvas.captureStream(1); (window as any).screenCaptures.push(stream); return stream;
      };
      VoiceSession.prototype.start = async function () {
        const session = this as any; session.canStream = true;
        session.send = { close() {}, produce: async () => ({ id: "screen", close() {}, replaceTrack: async () => {}, setRtpEncodingParameters: async () => {} }) };
      };
      setState((s: any) => { s.settings.screenAudio = false; s.view = { kind: "server", accountId: "test", serverId: "server", channelId: "voice" }; });
      await joinVoice("test", "server", "voice");
      await startScreenShare(null);
    });
    const camera = page.locator(".stage-card.video.screen");
    await expect(camera).toBeVisible();
    await page.getByRole("button", { name: "Configurar transmissão", exact: true }).first().click();
    const settings = page.getByRole("dialog", { name: "Configurar transmissão", exact: true });
    await expect(settings).toBeVisible();
    await settings.getByRole("combobox", { name: "FPS da transmissão", exact: true }).click();
    await page.getByRole("option", { name: "60 FPS", exact: true }).click();
    await expect(settings.getByRole("combobox", { name: "FPS da transmissão", exact: true })).toHaveText("60 FPS");
    await settings.getByRole("combobox", { name: "Resolução da transmissão", exact: true }).click();
    await page.getByRole("option", { name: "720p HD", exact: true }).click();
    await expect(settings.getByRole("combobox", { name: "Resolução da transmissão", exact: true })).toHaveText("720p HD");
    await settings.getByRole("button", { name: "Janelas", exact: true }).click();
    await settings.getByRole("button", { name: "Janela de teste", exact: true }).click();
    await expect(settings).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).screenCaptures.map((stream: MediaStream) => stream.getVideoTracks()[0]!.readyState))).toEqual(["ended", "live"]);
    await page.getByRole("button", { name: "Configurar transmissão", exact: true }).first().click();
    await page.evaluate(() => { (window as any).cancelScreenCapture = true; });
    await settings.getByRole("button", { name: "Tela de teste", exact: true }).click();
    await expect(settings).toBeVisible();
    await settings.getByRole("button", { name: "Fechar", exact: true }).click();
    await expect(camera).toBeVisible();
    expect(await page.evaluate(async () => {
      const { getState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      return { sharing: getState().voice!.screen, busy: getState().voice!.screenBusy, resolution: getState().settings.screenHeight, fps: getState().settings.screenFps, captures: (window as any).screenCaptures.length };
    })).toEqual({ sharing: true, busy: false, resolution: 720, fps: 60, captures: 2 });
    await page.evaluate(async () => {
      const { VoiceSession } = await import(/* @vite-ignore */ `${location.origin}/src/voice.ts`);
      const { setState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      (window as any).pttEvents = [];
      VoiceSession.prototype.setPushToTalk = function (down: boolean) { (window as any).pttEvents.push(down); };
      setState((s: any) => { s.settings.inputMode = "ptt"; s.settings.pttKey = "Space"; });
    });
    const popupEvent = app.waitForEvent("window");
    await page.getByRole("button", { name: "Abrir chamada em janela separada", exact: true }).first().click();
    const popup = await popupEvent;
    await expect(popup.locator(".stage-card.screen")).toBeVisible();
    await popup.keyboard.press("Space");
    expect(await page.evaluate(() => (window as any).pttEvents)).toEqual([true, false]);
    await popup.close();
  } finally { await close(); }
});

test("microphone audio keeps flowing when the app is covered, hidden and restored", async () => {
  const { app, page, close } = await launch({ fakeMedia: true });
  try {
    const policy = await app.evaluate(({ app, BrowserWindow }) => ({
      platform: process.platform,
      occlusionDisabled: app.commandLine.hasSwitch("disable-backgrounding-occluded-windows"),
      rendererPriorityKept: app.commandLine.hasSwitch("disable-renderer-backgrounding"),
      backgroundThrottling: BrowserWindow.getAllWindows()[0]!.webContents.getBackgroundThrottling(),
    }));
    if (policy.platform === "win32") {
      expect(policy.occlusionDisabled).toBe(true);
      expect(policy.rendererPriorityKept).toBe(true);
    }
    expect(policy.backgroundThrottling).toBe(false);
    await page.evaluate(async () => {
      const { MicGate } = await import(/* @vite-ignore */ `${location.origin}/src/mic.ts`);
      const { getState } = await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);
      const original = navigator.mediaDevices.getUserMedia;
      const input = new AudioContext(), tone = input.createOscillator(), gain = input.createGain(), source = input.createMediaStreamDestination();
      tone.frequency.value = 440; gain.gain.value = .3;
      tone.connect(gain).connect(source); tone.start(); await input.resume();
      navigator.mediaDevices.getUserMedia = async () => new MediaStream(source.stream.getAudioTracks().map(track => track.clone()));
      const gate = new MicGate({ ...getState().settings, selfMute: false, selfDeaf: false, noiseFilter: "off", inputMode: "vad", vadThreshold: 1 });
      const sender = new RTCPeerConnection({ iceServers: [] }), receiver = new RTCPeerConnection({ iceServers: [] });
      const player = new Audio(); player.autoplay = true;
      const remoteTrack = new Promise<void>(resolve => { receiver.ontrack = event => { player.srcObject = new MediaStream([event.track]); resolve(); }; });
      sender.onicecandidate = event => { if (event.candidate) void receiver.addIceCandidate(event.candidate); };
      receiver.onicecandidate = event => { if (event.candidate) void sender.addIceCandidate(event.candidate); };
      try {
        const track = await gate.start();
        sender.addTrack(track);
        await sender.setLocalDescription(await sender.createOffer());
        await receiver.setRemoteDescription(sender.localDescription!);
        await receiver.setLocalDescription(await receiver.createAnswer());
        await sender.setRemoteDescription(receiver.localDescription!);
        await remoteTrack; await player.play();
      } finally { navigator.mediaDevices.getUserMedia = original; }
      (window as any).backgroundVoice = { input, tone, gate, sender, receiver, player };
    });
    const stats = () => page.evaluate(async () => {
      const { gate, receiver } = (window as any).backgroundVoice;
      const reports = [...(await receiver.getStats()).values()];
      const inbound = reports.find((report: any) => report.type === "inbound-rtp" && report.kind === "audio");
      return { packets: inbound?.packetsReceived ?? 0, energy: inbound?.totalAudioEnergy ?? 0, context: gate.output.context.state, track: gate.track.readyState, enabled: gate.track.enabled };
    });
    await expect.poll(async () => (await stats()).energy).toBeGreaterThan(0);
    for (const phase of ["covered", "hidden", "restored"] as const) {
      await app.evaluate(async ({ BrowserWindow }, phase) => {
        const main = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes("127.0.0.1:5178"))!;
        if (phase === "covered") {
          const cover = new BrowserWindow({ ...main.getBounds(), frame: false, alwaysOnTop: true, backgroundColor: "#202020", show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
          await cover.loadURL("data:text/html,<title>Audio background test</title><body style='background:%23202020'>Test window</body>");
          cover.showInactive();
        } else if (phase === "hidden") main.hide();
        else { for (const window of BrowserWindow.getAllWindows()) if (window !== main) window.destroy(); main.showInactive(); }
      }, phase);
      // Give the native occlusion/background policy time to settle before sampling RTP.
      await page.waitForTimeout(1500);
      const before = await stats();
      await page.waitForTimeout(1500);
      const after = await stats();
      expect(after.context, phase).toBe("running");
      expect(after.track, phase).toBe("live");
      expect(after.enabled, phase).toBe(true);
      expect(after.packets - before.packets, phase).toBeGreaterThan(20);
      expect(after.energy - before.energy, phase).toBeGreaterThan(0.001);
    }
  } finally {
    await page.evaluate(async () => {
      const audio = (window as any).backgroundVoice;
      if (!audio) return;
      audio.gate.stop(); audio.sender.close(); audio.receiver.close(); audio.player.pause(); audio.player.srcObject = null;
      audio.tone.stop(); await audio.input.close();
    }).catch(() => undefined);
    await close();
  }
});

test("reacting never moves the message: every chip has the sticker's height and the add button stays put", async()=>{
  const {app,page,close}=await launch();
  try{
    await seed(page);
    const sticker=`https://cdn.experience.test/i/${"1".repeat(40)}.png`;
    await page.evaluate(async(sticker)=>{const {setState}=await import(/* @vite-ignore */ `${location.origin}/src/store.ts`);setState((s:any)=>{s.instances.test.instance={...s.instances.test.instance,reactions:true};const m=s.instances.test.messages.general.items.find((x:any)=>x.id==="message");m.reactions=[{emoji:"😂",userIds:["peer"]},{emoji:sticker,userIds:["peer"]}];});},sticker);
    await page.route("https://cdn.experience.test/i/**", async route => route.fulfill({ contentType: "image/png", body: await readFile("build/icon.png") }));
    const reactions=await uiReactionFixture(app);
    const row=page.locator('[data-message-id="message"]'), chips=row.locator(".message-reactions");
    await expect(chips.locator(".reaction")).toHaveCount(2);
    // An emoji takes the same 24px box as a sticker picture.
    const box=(selector:string)=>chips.locator(selector).first().evaluate((e)=>{const r=e.getBoundingClientRect();return [Math.round(r.width),Math.round(r.height)];});
    await expect.poll(()=>box(".reaction:not(.sticker) > span:first-child")).toEqual([24,24]);
    await expect.poll(()=>box(".reaction.sticker .reaction-sticker")).toEqual([24,24]);
    // The size the app really applies, and the glyph it draws at that size.
    const emoji=await chips.locator(".reaction:not(.sticker) > span:first-child").first().evaluate((span)=>{
      const style=getComputedStyle(span), c=document.createElement("canvas");c.width=c.height=80;
      const g=c.getContext("2d")!;g.font=`${style.fontSize} ${style.fontFamily}`;g.textBaseline="middle";g.textAlign="center";g.fillText(span.textContent||"",40,40);
      const d=g.getImageData(0,0,80,80).data;let top=80,bottom=0;for(let y=0;y<80;y++)for(let x=0;x<80;x++)if(d[(y*80+x)*4+3]>40){top=Math.min(top,y);bottom=Math.max(bottom,y);}
      return { fontSize: style.fontSize, glyph: bottom-top+1 };
    });
    expect(emoji.fontSize).toBe("22px");
    expect(emoji.glyph).toBeGreaterThanOrEqual(20);
    const heights=()=>chips.locator(":scope > *").evaluateAll(els=>els.map(e=>Math.round(e.getBoundingClientRect().height)));
    await expect.poll(heights).toEqual([32,32,32]);
    // Every frame while a reaction goes out and comes back: where the message is and how tall.
    const watch=()=>page.evaluate(()=>{const w=window as any;w.__frames=new Set<string>();const tick=()=>{const r=document.querySelector('[data-message-id="message"]')!.getBoundingClientRect();w.__frames.add(`${Math.round(r.top)}:${Math.round(r.height)}`);w.__raf=requestAnimationFrame(tick);};tick();});
    const frames=()=>page.evaluate(()=>{const w=window as any;cancelAnimationFrame(w.__raf);return [...w.__frames];});
    reactions.delay=true;
    await watch();
    await chips.locator(".reaction").first().click();
    await expect(chips.getByRole("button",{name:"Adicionar reação",exact:true})).toBeDisabled();
    reactions.release?.();
    await expect(chips.locator(".reaction.selected")).toHaveCount(1);
    await page.waitForTimeout(300);
    expect(await frames()).toHaveLength(1);
    await watch();
    await chips.getByRole("button",{name:"Adicionar reação",exact:true}).click();
    await page.getByRole("dialog",{name:"Escolher reação"}).getByRole("button",{name:"positivo gostei",exact:true}).click();
    await expect(chips.locator(".reaction")).toHaveCount(3);
    await page.waitForTimeout(300);
    expect(await frames()).toHaveLength(1);
    await expect.poll(heights).toEqual([32,32,32,32]);
    await chips.screenshot({path:join(capture,"reaction-chips-uniform-dark.png")});
    expect(reactions.writes).toEqual(["PUT","PUT"]);
  } finally { await close(); }
});
