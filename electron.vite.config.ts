import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "electron-vite";

export default defineConfig({
  main: {
    resolve: {
      // The torrent engine (src/torrent) goes without the optional native modules of webtorrent.
      alias: [
        { find: "webrtc-polyfill", replacement: resolve(import.meta.dirname, "src/torrent/stubs/webrtc.ts") },
        { find: "@silentbot1/nat-api", replacement: resolve(import.meta.dirname, "src/torrent/stubs/nat.ts") },
        { find: /^(?:utp-native|bufferutil|utf-8-validate)$/, replacement: resolve(import.meta.dirname, "src/torrent/stubs/missing.cjs") },
      ],
    },
    build: { rollupOptions: { input: { index: resolve(import.meta.dirname, "src/main/index.ts"), "torrent-engine": resolve(import.meta.dirname, "src/torrent/engine.ts") } } },
  },
  preload: {
    // Sandboxed preloads must be CommonJS.
    build: {
      rollupOptions: {
        input: { index: resolve(import.meta.dirname, "src/preload/index.ts"), theater: resolve(import.meta.dirname, "src/preload/theater.ts"), overlay: resolve(import.meta.dirname, "src/preload/overlay.ts") },
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    root: resolve(import.meta.dirname, "src/renderer"),
    resolve: { alias: { "@": resolve(import.meta.dirname, "src/renderer/src") } },
    plugins: [react(), tailwindcss()],
    build: { minify: true, cssMinify: true, rollupOptions: { input: { index: resolve(import.meta.dirname, "src/renderer/index.html"), overlay: resolve(import.meta.dirname, "src/renderer/overlay.html") } } },
  },
});
