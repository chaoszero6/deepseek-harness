#!/usr/bin/env bash
set -euo pipefail

mkdir -p "$HOME/.vnc"

# VNC password (VNC only uses the first 8 characters)
printf '%s\n' "${VNC_PASSWORD:-changeme}" | vncpasswd -f > "$HOME/.vnc/passwd"
chmod 600 "$HOME/.vnc/passwd"

cat > "$HOME/.vnc/xstartup" <<'XS'
#!/bin/sh
unset SESSION_MANAGER
unset DBUS_SESSION_BUS_ADDRESS
exec dbus-launch --exit-with-session startxfce4
XS
chmod +x "$HOME/.vnc/xstartup"

# Remove stale locks left by an unclean stop
rm -f /tmp/.X1-lock /tmp/.X11-unix/X1

vncserver :1 \
  -geometry "${VNC_RESOLUTION:-1600x900}" \
  -depth 24 \
  -localhost no \
  -xstartup "$HOME/.vnc/xstartup" \
  -SecurityTypes VncAuth \
  -passwd "$HOME/.vnc/passwd"

echo "Desktop ready: http://localhost:6080/vnc.html  (raw VNC on :5901)"
exec websockify --web /usr/share/novnc 6080 localhost:5901
