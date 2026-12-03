import {t as translate} from "../../../../shared/localization/index.ts";
import { Search } from "lucide-react";
import { useEffect } from "react";
import { useStore } from "../../store.ts";
import { openModal } from "../../components/ui.tsx";
import { isShortcut, keysOf, shortcutOf } from "../shortcuts/model.ts";

function useSearch() {
  const view = useStore((s) => s.view),
    accounts = useStore((s) => s.accounts);
  const accountId = "accountId" in view ? view.accountId : accounts[0]?.id;
  const open = () => {
    if (accountId) openModal({ kind: "search", accountId, ...(view.kind === "server" ? { serverId: view.serverId } : {}) });
  };
  return { view, accountId, open };
}

/** Ctrl/Cmd+K (or the key the person chose) opens search from anywhere, without a box taking room in the title bar. */
export function useSearchShortcut() {
  const { view, accountId, open } = useSearch();
  const modal = useStore((s) => s.modal);
  const shortcuts = useStore((s) => s.settings.shortcuts);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && isShortcut(e, shortcuts, "search") && !modal && view.kind !== "service") {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [accountId, view, modal, shortcuts]);
}

/**
 * The visible way into search. `compact` is the title-bar magnifier: no box takes
 * room there, but search stays one click away wherever Ctrl+K works.
 */
export function SearchButton({ compact = false }: { compact?: boolean }) {
  const { view, accountId, open } = useSearch();
  const combo = useStore((s) => shortcutOf(s.settings.shortcuts, "search"));
  const label = translate("common.fd3cfa0ab6b4").replace("Ctrl+K", combo);
  const visible = compact ? view.kind !== "service" : view.kind === "server";
  return accountId && visible ? (
    <button
      className={`titlebar-search${compact ? " titlebar-search-compact" : ""}`}
      onClick={open}
      aria-label={label}
      title={compact ? label : undefined}
    >
      <Search size={14} />
      <span>{view.kind === "server" ? translate("common.f995fa5ca4fd") : translate("common.a85a80ba87f5")}</span>
      <kbd>{combo === "Ctrl+K" ? translate("common.854f7b248f9d") : keysOf(combo).join(" ")}</kbd>
    </button>
  ) : null;
}


