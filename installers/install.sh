#!/usr/bin/env bash
# MAJORIS 2.0 — Cross-Platform Installer (macOS launchd, Linux systemd, Android Termux)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/halifaabdourahmane93-wq/majoris-2/main/installers/install.sh | bash
#   bash installers/install.sh --uninstall

set -euo pipefail

REPO_URL="${MAJORIS_REPO_URL:-https://github.com/halifaabdourahmane93-wq/majoris-2.git}"
INSTALL_DIR="${MAJORIS_DIR:-$HOME/.local/share/majoris-2}"
BIN_DIR="${MAJORIS_BIN_DIR:-$HOME/.local/bin}"
DATA_DIR="${MAJORIS_DATA_DIR:-$HOME/.majoris}"
PORT="${MAJORIS_PORT:-7777}"
LABEL="io.majoris.daemon"

if [ "${1:-}" = "--uninstall" ]; then
  echo "Uninstalling MAJORIS 2.0..."
  if [ "$(uname -s)" = "Darwin" ]; then
    PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
    if [ -f "$PLIST" ]; then
      launchctl unload "$PLIST" >/dev/null 2>&1 || true
      rm -f "$PLIST"
    fi
  elif command -v systemctl >/dev/null 2>&1; then
    systemctl --user disable --now majoris-2.service >/dev/null 2>&1 || true
    rm -f "$HOME/.config/systemd/user/majoris-2.service"
    systemctl --user daemon-reload >/dev/null 2>&1 || true
  fi
  rm -f "$HOME/.termux/boot/majoris-2.sh" "$BIN_DIR/majoris"
  rm -rf "$INSTALL_DIR"
  echo "MAJORIS 2.0 removed (data preserved at $DATA_DIR)."
  exit 0
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js >= 22 is required. Install Node.js 22+ and re-run." >&2
  exit 1
fi

NODE_BIN="$(command -v node)"
NODE_MAJOR="$("$NODE_BIN" -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Error: Node.js >= 22 required (detected v$("$NODE_BIN" -v))." >&2
  exit 1
fi

mkdir -p "$INSTALL_DIR" "$BIN_DIR" "$DATA_DIR/logs"

if [ -d "$INSTALL_DIR/.git" ]; then
  git -C "$INSTALL_DIR" pull --ff-only
else
  git clone --depth 1 "$REPO_URL" "$INSTALL_DIR"
fi

cat > "$BIN_DIR/majoris" <<EOF
#!/usr/bin/env bash
exec "$NODE_BIN" "$INSTALL_DIR/cli.mjs" "\$@"
EOF
chmod +x "$BIN_DIR/majoris"

OS="$(uname -s)"
if [ "$OS" = "Darwin" ]; then
  PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
  mkdir -p "$(dirname "$PLIST")"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE_BIN}</string>
    <string>${INSTALL_DIR}/cli.mjs</string>
    <string>start</string>
    <string>--port</string>
    <string>${PORT}</string>
    <string>--data-dir</string>
    <string>${DATA_DIR}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${DATA_DIR}/logs/majoris.out.log</string>
  <key>StandardErrorPath</key><string>${DATA_DIR}/logs/majoris.err.log</string>
</dict>
</plist>
EOF
  launchctl unload "$PLIST" >/dev/null 2>&1 || true
  launchctl load "$PLIST"
  echo "MAJORIS 2.0 installed via macOS launchd (http://127.0.0.1:${PORT})."
elif [ -d "/data/data/com.termux" ] || command -v termux-wake-lock >/dev/null 2>&1; then
  mkdir -p "$HOME/.termux/boot"
  cat > "$HOME/.termux/boot/majoris-2.sh" <<EOF
#!/usr/bin/env bash
termux-wake-lock || true
exec "$NODE_BIN" "$INSTALL_DIR/cli.mjs" start --port "$PORT" --data-dir "$DATA_DIR" >> "$DATA_DIR/logs/majoris.log" 2>&1
EOF
  chmod +x "$HOME/.termux/boot/majoris-2.sh"
  echo "MAJORIS 2.0 installed for Android Termux boot (http://127.0.0.1:${PORT})."
elif command -v systemctl >/dev/null 2>&1; then
  SVC="$HOME/.config/systemd/user/majoris-2.service"
  mkdir -p "$(dirname "$SVC")"
  cat > "$SVC" <<EOF
[Unit]
Description=MAJORIS 2.0 Autonomous Local Intelligence OS Daemon
After=network.target

[Service]
Type=simple
ExecStart=${NODE_BIN} ${INSTALL_DIR}/cli.mjs start --port ${PORT} --data-dir ${DATA_DIR}
Restart=always
RestartSec=3
StandardOutput=append:${DATA_DIR}/logs/majoris.out.log
StandardError=append:${DATA_DIR}/logs/majoris.err.log

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now majoris-2.service
  loginctl enable-linger "$USER" >/dev/null 2>&1 || true
  echo "MAJORIS 2.0 installed via systemd --user (http://127.0.0.1:${PORT})."
else
  echo "Installed wrapper at $BIN_DIR/majoris. Start manually with: majoris start --port $PORT"
fi
