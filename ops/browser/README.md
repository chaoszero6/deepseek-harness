# Always-available browser stack (DSH attach mode)

Every live DSH Session gets browser tools (`mcp__playwright-mcp__*`) through one
stable endpoint. The **primary browser is the Linux GUI docker container**
(`claude-desktop`: Ubuntu 24.04 + XFCE + TigerVNC/noVNC with Google Chrome);
the Windows machine's Chrome is a **silent fallback** for when the container
browser is unavailable. Windows need never be online.

```
DSH Session (browser plugin, --cdp-endpoint)
        │  DSH_BROWSER_ENDPOINT=http://127.0.0.1:9224
        ▼
┌─────────────────────────────┐
│ dsh-browser-proxy  (:9224)  │  per-connection /json/version probe
│  1. container Chrome :9223  │  ← PRIMARY — always on
│  2. Windows Chrome tunnel   │  ← fallback — only when Windows is online
└─────────────────────────────┘
        │                        │
        ▼                        ▼
 claude-desktop container    ssh -R 9222 from Windows
 (Chrome DevTools :9222,     (Chrome with --remote-
  forwarded on eth0 :9223     debugging-port=9222)
  by dsh-cdp-forward.mjs)
```

You can watch (and use) the container browser yourself via noVNC:
`http://<host>:6080` — VNC password from `VNC_PASSWORD` (see `docker-compose.yml`).

## Files in this directory

| File | Lives on the machine at | Role |
|---|---|---|
| `dsh-browser-proxy.mjs` | `/root/.dsh/bin/` | Failover proxy on 127.0.0.1:9224; container first, Windows fallback; re-resolves the container IP via `docker inspect` when needed. |
| `dsh-browser-keepalive.sh` | `/root/.dsh/bin/` | 45s loop: ensures the container is running, Chrome is up with DevTools :9222, and the CDP forwarder is up. |
| `systemd/dsh-browser-proxy.service` | `/etc/systemd/system/` | Runs the proxy; `Restart=always`, enabled. |
| `systemd/dsh-browser-keepalive.service` | `/etc/systemd/system/` | Runs the keepalive loop; `Restart=always`, enabled. |
| `systemd/deepseek-harness.override.conf` | `/etc/systemd/system/deepseek-harness.service.d/` | Boots `dsh web` with `--patch ~/.dsh/overlays/browser-attach.patch.yml` (attach mode). |
| `overlays/browser-attach.patch.yml` | `/root/.dsh/overlays/` | Replaces the browser provider row with `mode: attach`, endpoint `$DSH_BROWSER_ENDPOINT ?? http://127.0.0.1:9222`. |
| `overlays/README-overlay.md` | `/root/.dsh/overlays/README.md` | Upstream docs for the overlay (launch vs attach). |
| `container/dsh-cdp-forward.mjs` | container `/home/agent/` (volume) | Forwards the container's eth0:9223 → loopback:9222; Chrome 136+ binds DevTools to loopback regardless of `--remote-debugging-address`. |
| `container/xstartup.sh` | container `/home/agent/.vnc/xstartup` (volume) | Auto-launches Chrome (DevTools :9222, profile `~/.config/dsh-chrome-profile`) and the forwarder at desktop boot. |
| `claude-desktop/docker-compose.yml`, `Dockerfile`, `start.sh` | `/opt/claude-desktop/` | The GUI container image build context. Its `workspace/` (2 GB) is runtime data, not copied. |
| `dsh-chrome-tunnel.sh` | `/root/.dsh/bin/` | Optional Windows fallback: `ssh -N -L 9222:127.0.0.1:9222 <user@host>` (or the Windows-side `-R` variant). |

## Restore on a fresh machine

1. **Container**: `docker compose up -d` from the `claude-desktop/` directory
   (or rebuild the image from its `Dockerfile`). Copy `container/dsh-cdp-forward.mjs`
   into the agent-home volume and append its two launch lines to
   `.vnc/xstartup` — or skip both and let the keepalive service create them.
2. **systemd**: install the three units from `systemd/`, then
   `systemctl daemon-reload && systemctl enable --now dsh-browser-proxy.service dsh-browser-keepalive.service`.
3. **Overlay**: copy `overlays/browser-attach.patch.yml` to `~/.dsh/overlays/`.
4. **Endpoint env**: add to the repo `.env` (read by the service's
   `EnvironmentFile`): `DSH_BROWSER_ENDPOINT=http://127.0.0.1:9224`.
5. **Restart** `deepseek-harness.service` so Sessions boot in attach mode.
6. *(Optional)* Windows fallback: from Windows run
   `ssh -N -o ServerAliveInterval=30 -R 9222:127.0.0.1:9222 root@<this-host>`
   with Chrome started as documented in `overlays/README-overlay.md`.

## Behaviour notes

- One live Session owns the attachment exclusively; another Session gets a
  reservation error until the owner is disposed.
- If both browsers are away the proxy drops the connection and DSH Session
  creation fails loudly (no silent local launch) — the keepalive loop heals
  the container side within ~45s.
- Chrome profile in the container is on a docker volume: logins persist.
- Ports: 9222 Windows tunnel (host loopback) · 9223 container forwarder
  (container eth0) · 9224 proxy (host loopback).