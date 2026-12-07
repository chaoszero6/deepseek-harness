#!/usr/bin/env bash
# Keep the always-available container browser (claude-desktop) ready for DSH
# attach mode: container up, Chrome with DevTools :9222, CDP forwarder :9223.
set -u
ensure() {
  docker inspect -f '{{.State.Running}}' claude-desktop 2>/dev/null | grep -q true || {
    docker start claude-desktop >/dev/null 2>&1
    sleep 6
  }
  docker exec claude-desktop pgrep -f 'remote-debugging-port=9222' >/dev/null 2>&1 || \
    docker exec -d -u agent claude-desktop bash -lc "DISPLAY=:1 google-chrome --remote-debugging-port=9222 '--remote-allow-origins=*' --user-data-dir=/home/agent/.config/dsh-chrome-profile --no-first-run --no-default-browser-check about:blank"
  docker exec claude-desktop pgrep -f dsh-cdp-forward >/dev/null 2>&1 || \
    docker exec -d -u agent claude-desktop node /home/agent/dsh-cdp-forward.mjs
}
while true; do ensure; sleep 45; done
