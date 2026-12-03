declare module "webtorrent" {
  import type { EventEmitter } from "node:events";
  export interface Torrent extends EventEmitter {
    name: string;
    length: number;
    ready: boolean;
    destroyed: boolean;
    progress: number;
    downloadSpeed: number;
    uploaded: number;
    numPeers: number;
    files: { path: string; length: number }[];
    addPeer(address: string): boolean;
    destroy(options: { destroyStore: boolean }, done: () => void): void;
  }
  export default class WebTorrent extends EventEmitter {
    constructor(options?: Record<string, unknown>);
    add(source: unknown, options: { path: string; uploads: number }): Torrent;
  }
}
declare module "parse-torrent" {
  export default function parseTorrent(source: string | Uint8Array): Promise<{ infoHash?: string; name?: string; announce?: string[]; [key: string]: unknown }>;
}
declare module "bittorrent-protocol" {
  export default class Wire {
    unchoke(): void;
    piece(index: number, offset: number, buffer: Uint8Array): void;
  }
}
