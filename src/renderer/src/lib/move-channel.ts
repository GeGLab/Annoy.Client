import type { Channel, ServerState } from "@annoy/protocol";
import { t as translate } from "../../../shared/localization/index.ts";
import { channelNameTaken, moveInOrder, type ChannelDrop } from "../../../shared/channel-order.ts";
import { apiFor, ensureServer } from "../client.ts";
import { setState, toast } from "../store.ts";

/** Moves a room or category: the list changes at once, and goes back if the server refuses. */
export async function moveChannel(accountId: string, state: ServerState, channel: Channel, drop: ChannelDrop): Promise<void> {
  const current = state.channels;
  const next = moveInOrder(current, channel.id, drop);
  const order = (list: readonly Channel[]) => [...list].sort((a, b) => a.position - b.position).map((c) => `${c.id}:${c.parentId ?? ""}`).join("|");
  if (order(next) === order(current)) return;
  if (channel.type !== "category" && !channel.temporary && (channel.parentId ?? null) !== drop.parentId && channelNameTaken(current, channel.type, channel.name, drop.parentId, channel.id))
    return toast(translate("channels.nameTaken"));
  setState((s) => { const server = s.instances[accountId]?.serverStates[state.server.id]; if (server) server.channels = next; });
  try {
    await apiFor(accountId).post(`/channels/${channel.id}/move`, drop);
  } catch (err) {
    toast((err as Error).message);
    void ensureServer(accountId, state.server.id, true);
  }
}
