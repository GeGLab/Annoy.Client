import { ShortcutsModal } from "./features/shortcuts/Shortcuts.tsx";
import { bindVoiceShortcuts } from "./lib/voice-shortcuts.ts";
import { CallWindow } from "./components/CallWindow.tsx";
import {useLocalization,applyTextPreferences} from "./lib/localization.ts";
import {requestNavigation} from "./lib/navigation-guard.ts";
import {flushChatState} from "./chat-state.ts";
import {t as translate} from "../../shared/localization/index.ts";
import { lazy, Suspense, useEffect, useRef } from "react";
import { SongDock } from "./features/channels/PlaybackRooms.tsx";
import { LazyMotion, MotionConfig } from "framer-motion";
import { applyTheme } from "./lib/theme.ts";
import { useDialogOpen } from "./lib/open-dialogs.ts";
import { useUnreadBadge } from "./lib/unread-badge.ts";
import { TooltipProvider } from "./components/ui/tooltip.tsx";
import { ChatSkeleton } from "./components/ui/skeleton.tsx";
import { TitleBar } from "./components/TitleBar.tsx";
import { ConnectionOverlay, useConnectionBlocked } from "./components/ConnectionOverlay.tsx";
import { VoiceStatusBar } from "./components/VoiceStatusBar.tsx";
import { SettingsGuard } from "./components/settings/SettingsGuard.tsx";
import { useDesktopActivity } from "./features/activity/use-activity.ts";
import { useTorrentEngine } from "./features/torrents/downloads.ts";
import { useAwayStatus } from "./features/activity/use-away.ts";
import { disconnectDirectCall } from "./features/direct-calls.ts";
import { DirectCallPanel } from "./components/DirectCallPanel.tsx";
import { News } from "./components/News.tsx";
import { ActionDialogHost } from "./components/ui/action-dialog.tsx";
import { connectAll, leaveVoice, navigate, showServiceView } from "./client.ts";
import { getState, setState, useStore } from "./store.ts";
import { initSocial, setWhere } from "./social/index.ts";
import { requestServerProfiles } from "./social/profiles.ts";
import { fetchInfo } from "./api.ts";
import { AuthGate } from "./components/AuthGate.tsx";
import { Home } from "./components/Home.tsx";
import { ServerView } from "./components/ServerView.tsx";
import { AddTabModal, ServicePlaceholder, ServiceSettingsModal, TeamSpeakView } from "./components/Services.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { ServerDirectory } from "./components/ServerDirectory.tsx";
import { ScreenPickerModal } from "./components/VoiceStage.tsx";
import { BANNER_HEIGHT, isBlocking, MandatoryUpdate, UpdateBanner, useBannerVisible, useUpdateState } from "./components/Updates.tsx";
import { AnnouncementsDialog, useDueAnnouncements } from "./features/announcements/Announcements.tsx";
import { TermsGate } from "./components/TermsGate.tsx";

const AddAccountModal = lazy(() => import("./components/AccountModals.tsx").then(m => ({ default: m.AddAccountModal })));
const SwitchAccountModal = lazy(() => import("./components/AccountModals.tsx").then(m => ({ default: m.SwitchAccountModal })));
const CreateServerModal = lazy(() => import("./components/AccountModals.tsx").then(m => ({ default: m.CreateServerModal })));
const ImportDiscordModal = lazy(() => import("./components/ImportModal.tsx").then(m => ({ default: m.ImportDiscordModal })));
const DeleteAccountModal = lazy(() => import("./components/DeleteAccountModal.tsx").then(m => ({ default: m.DeleteAccountModal })));
const UserSettingsModal = lazy(() => import("./components/Settings.tsx").then(m => ({ default: m.UserSettingsModal })));
const ServerSettingsModal = lazy(() => import("./components/Settings.tsx").then(m => ({ default: m.ServerSettingsModal })));
const ChannelSettingsModal = lazy(() => import("./components/Settings.tsx").then(m => ({ default: m.ChannelSettingsModal })));
const CreateChannelModal = lazy(() => import("./components/Settings.tsx").then(m => ({ default: m.CreateChannelModal })));
const InviteModal = lazy(() => import("./components/Settings.tsx").then(m => ({ default: m.InviteModal })));
const motionFeatures = () => import("./lib/motion-features.ts").then(m => m.default);
const Store = lazy(() => import("./features/integrations/Store.tsx"));
const SearchDialog = lazy(() => import("./features/search/SearchDialog.tsx"));

function Modals() {
  const modal = useStore((s) => s.modal);
  if (!modal) return null;
  switch (modal.kind) {
    case "switchAccount": return <SwitchAccountModal />;
    case "shortcuts": return <ShortcutsModal />;
    case "search": return <SearchDialog accountId={modal.accountId} serverId={modal.serverId} channelId={modal.channelId}/>;
    case "addAccount":
      return <AddAccountModal key={modal.address ?? modal.accountId ?? modal.rememberedId ?? "new"} />;
    case "createServer":
      return <CreateServerModal accountId={modal.accountId} initialMode={modal.initialMode} />;
    case "serverSettings":
      return <SettingsGuard><ServerSettingsModal accountId={modal.accountId} serverId={modal.serverId} initialPage={modal.page} /></SettingsGuard>;
    case "channelSettings":
      return <SettingsGuard><ChannelSettingsModal accountId={modal.accountId} serverId={modal.serverId} channelId={modal.channelId} /></SettingsGuard>;
    case "createChannel":
      return <CreateChannelModal accountId={modal.accountId} serverId={modal.serverId} parentId={modal.parentId} type={modal.type} />;
    case "invite":
      return <InviteModal accountId={modal.accountId} serverId={modal.serverId} />;
    case "userSettings":
      return <UserSettingsModal />;
    case "screenPicker":
      return <ScreenPickerModal />;
    case "deleteAccount":
      return <DeleteAccountModal accountId={modal.accountId} />;
    case "importDiscord":
      return <ImportDiscordModal accountId={modal.accountId} serverId={modal.serverId} />;
    case "addTab":
      return <AddTabModal />;
    case "serviceSettings":
      return <ServiceSettingsModal serviceId={modal.serviceId} />;
  }
}

/** Existing sessions show the migration notice as soon as the host changes policy. */
function AccountPolicyNotice() {
  const accounts = useStore(s => s.accounts);
  const instances = useStore(s => s.instances);
  const modal = useStore(s => s.modal);
  const shown = useRef(new Set<string>());
  useEffect(() => {
    if (modal) return;
    const account = accounts.find(a => instances[a.id]?.status === "invalid" && !shown.current.has(a.id));
    if (!account) return;
    let active = true;
    void fetchInfo(account.url).then(info => {
      if (!active || !info.accountMode) return;
      shown.current.add(account.id);
      setState(s => { if (!s.modal) s.modal = { kind: "addAccount", accountId: account.id }; });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [accounts, instances, modal]);
  return null;
}

/** "Which server I'm in" for the Annoy account: the voice channel of an Annoy-account server. */
function useWhere() {
  const where = useStore((s) => {
    const v = s.voice;
    const state = v && s.instances[v.accountId];
    if (!v || !state?.instance?.annoySocial) return null;
    const server = state.serverStates[v.serverId];
    if (!server) return null;
    return JSON.stringify({ server: server.server.name, channel: server.channels.find((c) => c.id === v.channelId)?.name ?? null });
  });
  const cloud = useStore((s) => s.social.status);
  useEffect(() => {
    if (cloud === "ready") void setWhere(where ? JSON.parse(where) : null);
  }, [where, cloud]);
}

function WorkspaceActivity() {
  useDesktopActivity();
  useAwayStatus();
  useTorrentEngine();
  useWhere();
  useEffect(() => () => { void window.annoy?.activity.configure({ games: false, music: false, development: false }); }, []);
  return null;
}


/** Start-up of the app: access state, saved accounts, the Annoy session and the cloud. Runs once per page. */
export function useAppStartup() {
  useEffect(()=>window.annoy?.desktop?.onQuitRequested(()=>requestNavigation(()=>{flushChatState();void window.annoy?.desktop?.quit().catch(()=>{});})),[]);
  useEffect(() => {
    const auth = window.annoy?.auth;
    let revision = 0;
    let active = true;
    const update = (next: import("../../shared/app-access.ts").AppAccessState) => {
      if (!active) return;
      const revoked = getState().access.global && !next.global;
      if (getState().access.allowed && !next.allowed) {
        leaveVoice();
        for (const account of getState().accounts) disconnectDirectCall(account.id);
        setState(s => { s.modal = null; });
      }
      setState(s => { s.access = next; if (!next.global) s.global = null; });
      // The server refused the session: back to sign-in, nothing is deleted. Only "Sair" wipes.
      if (revoked) void import("./auth/session.ts").then(g => g.endSession());
    };
    const off = auth?.onState(next => { revision++; update(next); });
    const started = revision;
    void auth?.get().then(next => { if (revision === started) update(next); });
    return () => { active = false; off?.(); };
  }, []);

  useEffect(() => {
    void import("./store.ts").then(s=>s.restoreSavedAccounts()).then(()=>import("./features/integrations/vpngo.ts")).then(v=>v.initVpngoRoutes()).then(()=>{connectAll();void import("./auth/session.ts").then(g=>g.restoreSession()).then(()=>{initSocial();requestServerProfiles();});});
    if (getState().view.kind !== "home") navigate(getState().view);
    const services = window.annoy?.services;
    const offBadge = services?.onBadge((id, badge) =>
      setState((s) => {
        s.serviceBadges[id] = badge;
      }),
    );
    const offOpen = services?.onOpenState((id, open) =>
      setState((s) => {
        if (open) s.openServices[id] = true;
        else delete s.openServices[id];
      }),
    );
    void services?.openList().then((ids) =>
      setState((s) => {
        for (const id of ids) s.openServices[id] = true;
      }),
    );
    return () => { offBadge?.(); offOpen?.(); };
  }, []);
}

export function App() {
  useAppStartup();
  return <AppWorkspace />;
}

/** Everything on screen; the web app (annoy-pwa) shows it on computers and runs its own start-up. */
export function AppWorkspace() {
  const localization=useLocalization();
  useEffect(()=>applyTextPreferences(localization),[localization]);
  const access = useStore(s => s.access.allowed);
  const view = useStore((s) => s.view);
  const service = useStore((s) => (s.view.kind === "service" ? s.services.find((sv) => sv.id === (s.view as { serviceId: string }).serviceId) : undefined));
  const dialogOpen = useDialogOpen();
  const modalOpen = useStore((s) => s.modal !== null || s.directCall !== null) || dialogOpen;
  const toast = useStore((s) => s.toast);
  const blocking = useStore((s) => isBlocking(s.update));
  const bannerVisible = useBannerVisible();
  const theme = useStore(s => s.settings.theme);
  const themePreset = useStore(s => s.settings.themePreset);
  const accentColor = useStore(s => s.settings.accentColor);
  const surfaceColor = useStore(s => s.settings.surfaceColor);
  const { accountId: blockedAccountId, continueOffline } = useConnectionBlocked();
  const inVoice = useStore(s => s.voice !== null);
  const barPosition = useStore((s) => s.settings.barPosition);
  const appIcon = useStore((s) => s.settings.appIcon);
  const mainRef = useRef<HTMLElement>(null);
  useUpdateState();
  useDueAnnouncements();
  // The window and tray icon live in the main process; keep them on the chosen icon.
  useEffect(() => { void window.annoy?.appIcon?.set(appIcon).catch(() => undefined); }, [appIcon]);
  // Windows throttles covered apps; during a call that crackles everyone's voice.
  useEffect(() => { window.annoy?.voiceActive?.(inVoice); }, [inVoice]);
  useUnreadBadge();

  // Glass panels read these: blur behind and how much of the panel is solid.
  const glassBlur = useStore((s) => s.settings.glassBlur);
  const glassTransparency = useStore((s) => s.settings.glassTransparency);
  useEffect(() => {
    document.documentElement.style.setProperty("--glass-blur", `${glassBlur}px`);
    document.documentElement.style.setProperty("--glass-fill", `${100 - glassTransparency}%`);
  }, [glassBlur, glassTransparency]);

  useEffect(() => {
    applyTheme(theme, { accentColor, surfaceColor, themePreset });
    const media = matchMedia("(prefers-color-scheme: dark)");
    const change = () => applyTheme(theme, { accentColor, surfaceColor, themePreset });
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, [theme, accentColor, surfaceColor, themePreset]);


  // Browser services are a native layer above the page; hide it while a modal or any dialog (terms, announcements, confirmations) is open.
  useEffect(() => {
    if (view.kind !== "service") return;
    if (!access || modalOpen || blocking) window.annoy?.services.hide();
    else showServiceView(view);
  }, [access, modalOpen, blocking, view]);

  // Keep the update banner visible above service views.
  useEffect(() => {
    // The native view covers exactly the page's main area, wherever the bar and banners put it.
    const main = mainRef.current;
    if (!main) return;
    const report = () => {
      const rect = main.getBoundingClientRect();
      window.annoy?.services.setBounds({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(main);
    return () => observer.disconnect();
  }, [access, barPosition, bannerVisible, inVoice]);

  useEffect(() => bindVoiceShortcuts(window), []);

  return (
    <MotionConfig reducedMotion="user"><LazyMotion features={motionFeatures} strict><TooltipProvider delayDuration={300}>
    <div className={`app live-redesign bar-${barPosition}`}>
      <TitleBar />
      {!access ? <AuthGate /> : <>
      <WorkspaceActivity />
      <div className="workspace">
      <TopBar />
      <div className="content">
      <UpdateBanner />
      <VoiceStatusBar />
      <SongDock />
      <main className="main" ref={mainRef}>
        <div className="connection-content" inert={!!blockedAccountId}>
        {view.kind === "news" ? <News /> : view.kind === "servers" ? <ServerDirectory /> : view.kind === "service" ? (
          !service ? (
            <Home accountId={null} dmId={null} />
          ) : service.kind === "teamspeak" ? (
            <TeamSpeakView service={service} />
          ) : (
            <ServicePlaceholder service={service} />
          )
        ) : view.kind === "marketplace" ? (
          <Suspense fallback={<ChatSkeleton />}><Store /></Suspense>
        ) : view.kind === "server" ? (
          <ServerView accountId={view.accountId} serverId={view.serverId} channelId={view.channelId} />
        ) : (
          <Home accountId={view.accountId} dmId={view.dmId} />
        )}
        </div>
        {!blocking && blockedAccountId && <ConnectionOverlay key={blockedAccountId} accountId={blockedAccountId} onContinue={continueOffline} />}
      </main>
      </div>
      </div>
      </>}
      <Suspense fallback={<div className="overlay-loading" role="status">{translate("common.0911dfa616da")}</div>}><AccountPolicyNotice /><Modals /></Suspense>
      <MandatoryUpdate />
      {access && !blocking && <AnnouncementsDialog />}
      {access && !blocking && <TermsGate />}
      <ActionDialogHost />
      {access && <DirectCallPanel />}
      {access && <CallWindow />}
      {toast && (
        <div className="toast" key={toast.id} role="status">
          {toast.text}
        </div>
      )}
    </div>
    </TooltipProvider></LazyMotion></MotionConfig>
  );
}
