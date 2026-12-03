// The engine only calls other peers; nobody calls it. Listening on the network would open a port and
// make Windows ask about the firewall, so its TCP server stays on this computer's own address.
import net from "node:net";

const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (this: net.Server, port?: unknown, ...rest: unknown[]) {
  const ready = rest.find((item) => typeof item === "function") as (() => void) | undefined;
  return (listen as (this: net.Server, options: net.ListenOptions, ready?: () => void) => net.Server).call(this, { port: typeof port === "number" ? port : 0, host: "127.0.0.1" }, ready);
} as typeof listen;
