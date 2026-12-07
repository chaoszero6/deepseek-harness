# Browser use — launch locally, attach to Chrome elsewhere

Two mount points share one provider row id, so the same overlay works for either
profile:

| Profile | Default (no overlay) |
|---|---|
| `web` (`~/.dsh/profiles/web`) | Playwright MCP, `mode: launch`, headless Chromium at `/root/.cache/ms-playwright/chromium-1228/chrome-linux64/chrome` |
| `headless` (`~/.dsh/profiles/headless`) | same |

Each **live Session** owns its own launched browser and keeps it across turns.
Disposing the Session closes it. Browser state is not restored from the Session
log.

## Attach to a browser you already use

`browser-attach.patch.yml` replaces the provider config with `mode: attach`.
Nothing else changes; without `--patch` the profiles still launch locally.

```sh
# web (needs a restart of the server; --patch is a launcher flag)
dsh web --patch ~/.dsh/overlays/browser-attach.patch.yml

# one-shot jobs
dsh --profile headless --patch ~/.dsh/overlays/browser-attach.patch.yml "open the dashboard and …"
```

The endpoint defaults to `http://127.0.0.1:9222`. Override it per shell:

```sh
DSH_BROWSER_ENDPOINT=http://127.0.0.1:9333 dsh web --patch ~/.dsh/overlays/browser-attach.patch.yml
```

A `ws://` browser endpoint from `/json/version` also works.

## Chrome on the Windows machine

Chrome binds DevTools to loopback, so this Linux box cannot reach it directly.
Forward the port **and** start Chrome with remote debugging.

### 1. Start Chrome (on Windows)

Chrome 136+ ignores `--remote-debugging-port` when it would use the **default**
user-data directory, so a dedicated `--user-data-dir` is required:

```bat
"C:\Program Files\Google\Chrome\Application\chrome.exe" ^
  --remote-debugging-port=9222 ^
  --remote-allow-origins=* ^
  --user-data-dir="%LOCALAPPDATA%\dsh-chrome-profile"
```

Log in to the sites you need **in that window once**; the profile directory keeps
the cookies between runs. To reuse existing logins, close Chrome and copy
`%LOCALAPPDATA%\Google\Chrome\User Data` to `%LOCALAPPDATA%\dsh-chrome-profile`
first (large, and Chrome must be closed while copying).

Verify on Windows: open <http://127.0.0.1:9222/json/version> — it should print a
`webSocketDebuggerUrl`.

### 2. Forward the port to this Linux box

If Windows runs OpenSSH Server:

```sh
~/.dsh/bin/dsh-chrome-tunnel.sh <windows-user>@<windows-host>
# = ssh -N -L 9222:127.0.0.1:9222 <windows-user>@<windows-host>
```

If instead Windows can reach this box, run the reverse tunnel from Windows:

```bat
ssh -N -R 9222:127.0.0.1:9222 root@<this-linux-host>
```

Verify here:

```sh
curl -s http://127.0.0.1:9222/json/version
```

Only then boot with `--patch`. An unreachable endpoint **fails Session creation**
(it does not fall back to launching a browser), so start the tunnel first.

## Behaviour to expect

- One live Session owns the attachment within this process. A second Session
  gets a reservation error until the first is disposed.
- Cleanup disconnects; the external browser and its pages keep running.
- Tools appear as `mcp__playwright-mcp__*` (24 tools with the pinned
  `@playwright/mcp@0.0.80`).
- Screenshots need an image-capable model route.
- Changing the provider row or the overlay requires a restart (browser rows are
  read at boot; active Sessions are never adopted).
