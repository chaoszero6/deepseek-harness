// DSH browser proxy — one stable attach endpoint for Playwright MCP.
//
// 127.0.0.1:9224 fans out per connection:
//   1. Container Chrome (claude-desktop's eth0 :9223 forwarder) — the
//      PRIMARY browser by user request: the always-on Linux GUI docker.
//   2. Windows Chrome tunnel (host :9222 <- ssh -R from the Windows box),
//      a silent fallback for when the container browser is away.
//
// Both backends speak raw CDP (HTTP + WebSocket upgrade), so the proxy pipes
// TCP bytes; backend choice happens per connection via a /json/version probe.
import net from 'node:net';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const pexec = promisify(execFile);
const LISTEN_PORT = 9224;
const CONTAINER_NAME = 'claude-desktop';
const CONTAINER_PORT = 9223;
const WINDOWS = { name: 'windows', host: '127.0.0.1', port: 9222 };
const FALLBACK_IP = '172.18.0.2';

let cachedIp = null;
let cachedAt = 0;
async function containerIp() {
  if (cachedIp !== null && Date.now() - cachedAt < 60_000) return cachedIp;
  try {
    const { stdout } = await pexec('docker', ['inspect', '-f',
      '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', CONTAINER_NAME]);
    const ip = stdout.trim().split(/\s+/)[0];
    if (ip) { cachedIp = ip; cachedAt = Date.now(); }
  } catch { /* docker CLI unavailable — keep the cache */ }
  return cachedIp ?? FALLBACK_IP;
}

function probe(host, port) {
  return new Promise((resolve) => {
    // No pooled socket: a keep-alive connection through the ssh tunnel can be
    // dead while the browser is fine, and a reused socket would fail the probe.
    const req = http.get({ host, port, path: '/json/version', timeout: 2500, agent: false }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

net.createServer((client) => {
  void (async () => {
    const backends = [{ name: 'container', host: await containerIp(), port: CONTAINER_PORT }, WINDOWS];
    for (const backend of backends) {
      const ok = await probe(backend.host, backend.port);
      console.log(`dsh-browser-proxy: ${backend.name} (${backend.host}:${backend.port}) ${ok ? 'up' : 'down'}`);
      if (!ok) continue;
      const up = net.connect(backend.port, backend.host);
      up.on('error', () => client.destroy());
      client.on('error', () => up.destroy());
      client.pipe(up).pipe(client);
      return;
    }
    client.destroy(); // both browsers away
  })();
}).listen(LISTEN_PORT, '127.0.0.1', () => {
  console.log(`dsh-browser-proxy: :${LISTEN_PORT} -> windows(:9222) | container(:${CONTAINER_PORT})`);
});
