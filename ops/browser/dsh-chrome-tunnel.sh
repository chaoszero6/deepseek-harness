#!/usr/bin/env bash
# Forward a remote Chrome DevTools endpoint to 127.0.0.1:9222 for DSH attach mode.
# usage: dsh-chrome-tunnel.sh <user@host> [local-port] [remote-port]
set -euo pipefail
target=${1:?usage: dsh-chrome-tunnel.sh <user@host> [local-port] [remote-port]}
local_port=${2:-9222}
remote_port=${3:-9222}
echo "forwarding 127.0.0.1:${local_port} -> ${target}:127.0.0.1:${remote_port}" >&2
exec ssh -N -o ExitOnForwardFailure=yes -L "${local_port}:127.0.0.1:${remote_port}" "$target"
