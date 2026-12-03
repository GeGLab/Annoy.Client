import { isIP } from "node:net";

/** Addresses of this computer or its network: a shared torrent must not make the app call them. */
function privateHost(host: string): boolean {
  const name = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (name === "localhost" || /\.(?:localhost|local|internal|lan|home\.arpa)$/.test(name) || (!isIP(name) && !name.includes("."))) return true;
  if (isIP(name) === 4) {
    const [a, b] = name.split(".").map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168);
  }
  // Only global unicast; addresses that embed an IPv4 one are refused too.
  return isIP(name) === 6 && (!/^[23]/.test(name) || /^(?:2002:|64:ff9b:)/.test(name));
}

/** The trackers the engine may ask: udp and http(s), on public addresses. */
export function publicTrackers(list: readonly string[]): string[] {
  return [...new Set(list)].filter((tracker) => {
    try {
      const url = new URL(tracker);
      // Node keeps the host of udp: addresses as written; http normalizes odd IPv4 forms.
      return ["udp:", "http:", "https:"].includes(url.protocol) && !privateHost(new URL(tracker.replace(/^udp:/i, "http:")).hostname);
    } catch {
      return false;
    }
  }).slice(0, 100);
}
