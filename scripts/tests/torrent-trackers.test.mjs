import { test } from "node:test";
import assert from "node:assert/strict";
import { publicTrackers } from "../../src/torrent/trackers.ts";

test("only udp, http and https trackers on public hosts: a torrent can't aim the app at the home network", () => {
  const good = ["udp://tracker.example.org:1337/announce", "https://tracker.example.org/abc/announce", "http://8.8.8.8/announce"];
  const bad = ["wss://tracker.example.org", "file:///etc/passwd", "http://localhost/announce", "udp://127.0.0.1:80", "http://192.168.0.1/admin", "http://10.0.0.1/", "http://172.16.5.5/", "http://169.254.169.254/latest", "http://[::1]/", "http://router.local/", "nope"];
  assert.deepEqual(publicTrackers([...good, ...bad]), good);
});
