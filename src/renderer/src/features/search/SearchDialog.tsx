import { previewText } from "../../format.tsx";
import { personOf } from "../../social/profiles.ts";
import {localizationPreferences} from "../../../../shared/localization/index.ts";
import {t as translate} from "../../../../shared/localization/index.ts";
import { useRef, useState } from "react";
import { Search, SlidersHorizontal, FileSearch, ArrowUpRight } from "lucide-react";
import type { MessageSearchPage } from "@annoy/protocol";
import { apiFor, jumpToMessage } from "../../client.ts";
import { useStore } from "../../store.ts";
import { Modal, Avatar, Field } from "../../components/ui.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Select } from "../../components/ui/select.tsx";
import { DatePicker } from "../../components/ui/date-picker.tsx";
import { useRequestOwner } from "../../lib/use-request-owner.ts";
import { isCancellation } from "../../../../shared/requests.ts";
export default function SearchDialog({ accountId, serverId, channelId }: { accountId: string; serverId?: string; channelId?: string }) {
  const requests = useRequestOwner(JSON.stringify([accountId, serverId]));
  const pending = useRef<AbortController | null>(null);
  const instance = useStore((s) => s.instances[accountId]);
  const [query, setQuery] = useState("");
  const [channel, setChannel] = useState(channelId ?? "");
  const [author, setAuthor] = useState("");
  const [has, setHas] = useState("");
  const [before, setBefore] = useState("");
  const [after, setAfter] = useState("");
  const [filters, setFilters] = useState(false);
  const [results, setResults] = useState<MessageSearchPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const generation = useRef(0);
  const lastParams = useRef("");
  const channels = serverId ? (instance?.serverStates[serverId]?.channels.filter((c) => c.type === "text") ?? []) : [];
  const members = serverId
    ? (instance?.serverStates[serverId]?.members.map((m) => m.user) ?? [])
    : (instance?.relationships.filter((r) => r.status === "friend").map((r) => r.user) ?? []);
  const search = async (more = false) => {
    pending.current?.abort();
    pending.current = new AbortController();
    const signal = AbortSignal.any([pending.current.signal, requests.signal]);
    const current = ++generation.current;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ q: query });
    if (serverId) params.set("serverId", serverId);
    if (channel) params.set("channelId", channel);
    if (author) params.set("authorId", author);
    if (has) params.set("has", has);
    if (before) params.set("before", before);
    if (after) params.set("after", after);
    if (more && results?.nextCursor) params.set("cursor", results.nextCursor);
    else {
      lastParams.current = params.toString();
      setResults(null);
    }
    try {
      const page = await apiFor(accountId).get<MessageSearchPage>(
        `/search/messages?${more ? lastParams.current + `&cursor=${encodeURIComponent(results!.nextCursor!)}` : params}`,
        signal,
      );
      if (signal.aborted || current !== generation.current) return;
      setResults((previous) => (more ? { ...page, items: [...(previous?.items ?? []), ...page.items] } : page));
    } catch (error) {
      if (current === generation.current && !isCancellation(error))
        setError(
          (error as { status?: number }).status === 404
            ? translate("common.74a55d863a39")
            : (error as Error).message,
        );
    } finally {
      if (current === generation.current) setLoading(false);
    }
  };
  return (
    <Modal
      title={serverId ? translate("common.340ea158fc1e",{p0:(instance?.serverStates[serverId]?.server.name ?? "servidor")}) : translate("common.a85a80ba87f5")}
      wide
      className="search-modal"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <div className="search-query">
          <Search size={20} />
          <Input
            aria-label={translate("common.a85a80ba87f5")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={translate("common.e10ecc49312e")}
            autoFocus
            maxLength={200}
          />
          <Button loading={loading} type="submit">{translate("common.5f55edf90089")}</Button>
        </div>
        <div className="search-scope">
          <span>{translate("common.7306ee64b7d1")}</span>
          <Button size="sm" variant="ghost" onClick={() => setFilters((v) => !v)} aria-expanded={filters}>
            <SlidersHorizontal size={15} />{translate("common.57ac13ce3d5b")}</Button>
        </div>
        {filters && (
          <div className="search-filters">
            {channels.length > 0 && (
              <Field label={translate("common.d876b20446cd")}>
                <Select value={channel} onChange={(e) => setChannel(e.target.value)}>
                  <option value="">{translate("common.4884e99d548f")}</option>
                  {channels.map((c) => (
                    <option value={c.id} key={c.id}>
                      #{c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label={translate("common.ac80fe826ae7")}>
              <Select value={author} onChange={(e) => setAuthor(e.target.value)}>
                <option value="">{translate("common.b014ff0d6f76")}</option>
                {members.map((u) => (
                  <option value={u.id} key={u.id}>
                    {personOf(u).displayName} (@{personOf(u).username})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={translate("common.cb15a21f8bf0")}>
              <Select value={has} onChange={(e) => setHas(e.target.value)}>
                <option value="">{translate("common.ffca3a3b6927")}</option>
                {[
                  ["image", translate("common.8fc6b8b69804")],
                  ["video", translate("common.bc10c86c24b5")],
                  ["audio", translate("common.195c60bb2325")],
                  ["file", translate("common.e186297c35aa")],
                  ["link", "Link"],
                ].map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={translate("common.bb25b5d057fd")}>
              <DatePicker label={translate("common.bb25b5d057fd")} value={after} onValueChange={setAfter} />
            </Field>
            <Field label={translate("common.aefae3d43e0e")}>
              <DatePicker label={translate("common.aefae3d43e0e")} value={before} onValueChange={setBefore} />
            </Field>
          </div>
        )}
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="search-results" aria-busy={loading}>
        {results?.items.map(({ message, channelName, serverId: resultServer }) => (
          <button
            className="search-result"
            key={message.id}
            disabled={!!opening}
            onClick={() => {
              setOpening(message.id);
              setError(null);
              void jumpToMessage(accountId, message.channelId, message.id, resultServer, requests.signal).catch((error) => {
                setOpening(null);
                if (!isCancellation(error)) setError((error as Error).message);
              });
            }}
          >
            <Avatar user={message.author} size={32} />
            <div>
              <header>
                <strong>{personOf(message.author).displayName}</strong>
                <time>{new Date(message.createdAt).toLocaleString(localizationPreferences().region,{hourCycle:localizationPreferences().hourCycle})}</time>
              </header>
              <p>{previewText(message.content, () => undefined) || translate("common.36c4a07428f6",{p0:(message.attachments.length)})}</p>
              <small>
                {resultServer ? `#${channelName}` : translate("common.4e19907ae2f0")}
                {message.attachments.length > 0 ? translate("common.97098c55fd0c",{p0:(message.attachments.length)}) : ""}
              </small>
            </div>
            <ArrowUpRight size={17} />
          </button>
        ))}
        {loading && (
          <p role="status" className="muted">{translate("common.da38e754b6a0")}</p>
        )}
        {results?.items.length === 0 && !loading && (
          <div className="search-empty">
            <FileSearch size={32} />
            <h3>{translate("common.f801bb344f03")}</h3>
            <p>{translate("common.3fdb98af4ef5")}</p>
          </div>
        )}
        {!results && !loading && !error && (
          <div className="search-empty">
            <Search size={32} />
            <h3>{translate("common.25e9968c2028")}</h3>
            <p>{translate("common.494f0bf3842a")}</p>
          </div>
        )}
        {results?.nextCursor && (
          <Button variant="secondary" loading={loading} onClick={() => void search(true)}>{translate("common.6135f0879f8c")}</Button>
        )}
      </div>
    </Modal>
  );
}
