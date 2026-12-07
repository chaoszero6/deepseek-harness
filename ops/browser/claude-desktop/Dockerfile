FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive \
    DISPLAY=:1 \
    VNC_RESOLUTION=1600x900 \
    LANG=C.UTF-8

# Desktop (XFCE), VNC server, noVNC web client, screenshot/window tools, basic utilities
RUN apt-get update && apt-get install -y --no-install-recommends \
      xfce4 xfce4-terminal dbus-x11 x11-xserver-utils \
      tigervnc-standalone-server tigervnc-tools \
      novnc websockify \
      imagemagick scrot xdotool wmctrl ffmpeg \
      curl wget gnupg ca-certificates sudo git less nano xdg-utils unzip \
      fonts-noto fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/*

# Google Chrome stable (amd64 only). Chromium is NOT supported by the Claude Code integration.
RUN wget -q -O /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb \
    && apt-get update && apt-get install -y /tmp/chrome.deb \
    && rm -f /tmp/chrome.deb && rm -rf /var/lib/apt/lists/*

# Non-root user. Remove the sudoers line if Claude should not have root inside the container.
RUN userdel -r ubuntu 2>/dev/null || true \
    && useradd -m -s /bin/bash -u 1000 agent \
    && echo "agent ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/agent \
    && mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix

COPY --chmod=755 start.sh /usr/local/bin/start.sh
COPY --chmod=755 screenshot.sh /usr/local/bin/screenshot.sh

USER agent
WORKDIR /home/agent

# Claude Code (native installer -> ~/.local/bin/claude)
RUN curl -fsSL https://claude.ai/install.sh | bash
ENV PATH="/home/agent/.local/bin:${PATH}"

# Open Chrome automatically when the desktop starts
RUN mkdir -p /home/agent/.config/autostart /home/agent/workspace \
    && printf '[Desktop Entry]\nType=Application\nName=Google Chrome\nExec=google-chrome --no-first-run --start-maximized\n' \
       > /home/agent/.config/autostart/google-chrome.desktop

EXPOSE 5901 6080
CMD ["/usr/local/bin/start.sh"]
