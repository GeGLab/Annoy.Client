import {number,localizationPreferences} from "./../../shared/localization/index.ts";
import {t as translate} from "../../shared/localization/index.ts";
import type { ReactNode } from "react";
import { Markdown } from "./features/messages/Markdown.tsx";
import { plainText } from "./features/messages/markdown.ts";

/** Resolves an id to a display name, for <@user> and <#channel> mentions. */
export type NameOf = (id: string) => string | undefined;

/** One line of plain text for previews: markup dropped, mentions resolved, spoilers covered. */
export function previewText(content: string, nameOf: NameOf, channelOf: NameOf = () => undefined): string {
  return plainText(content, { user: (id) => `@${nameOf(id) ?? translate("common.c4197364c8d5")}`, channel: (id) => `#${channelOf(id) ?? translate("common.e113486af161")}` });
}

export function renderContent(content: string, nameOf: NameOf, me: string | null, channelOf: NameOf = () => undefined): ReactNode {
  return <Markdown content={content} nameOf={nameOf} me={me} channelOf={channelOf} />;
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const time = d.toLocaleTimeString(localizationPreferences().region, { hour: "2-digit", minute: "2-digit", hourCycle:localizationPreferences().hourCycle });
  if (d.toDateString() === today.toDateString()) return translate("common.01ab17c3ebca",{p0:(time)});
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return translate("common.2c81730c5698",{p0:(time)});
  return `${d.toLocaleDateString(localizationPreferences().region)} ${time}`;
}

export const formatClock = (iso: string) => new Date(iso).toLocaleTimeString(localizationPreferences().region, { hour: "2-digit", minute: "2-digit", hourCycle:localizationPreferences().hourCycle });

/** Label for a day divider: "Hoje", "Ontem" or a full date. */
export function formatDay(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return translate("common.a46d7cd01bd9");
  if (d.toDateString() === yesterday.toDateString()) return translate("common.358ce4a99328");
  return d.toLocaleDateString(localizationPreferences().region, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${number(bytes)} B`;
  if (bytes < 1024 * 1024) return `${number(bytes / 1024,{minimumFractionDigits:1,maximumFractionDigits:1})} KB`;
  return `${number(bytes / 1024 / 1024,{minimumFractionDigits:1,maximumFractionDigits:1})} MB`;
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

/** Stable pleasant color per id, used for avatars without images. */
export function colorFor(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 45% 45%)`;
}


