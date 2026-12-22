#!/usr/bin/env bash
# MAJORIS 2.0 — Cross-Platform 24/7 Installer (macOS launchd / Linux systemd / Android Termux)
set -euo pipefail

REPO_URL="https://github.com/halifaabdourahmane93-wq/majoris-2.git"
INSTALL_DIR="${MAJORIS_HOME:-$HOME/.majoris-2}"
PORT="${MAJORIS_PORT:-7777}"

echo "⚡ Installing MAJORIS 2.0 Autonomous J.A.R.V.I.S. Local AI OS..."

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js 20+ is required. Install from https://nodejs.org (or 'pkg install nodejs' on Android Termux)." >&2
  exit 1
fi

if [ -d "$INSTALL_DIR/.git" ]; then
  git -C "$INSTALL_DIR" pull --ff-only
else
  git clone --depth=1 "$REPO_URL" "$INSTALL_DIR"
fi

mkdir -p "$HOME/.local/bin"
cat > "$HOME/.local/bin/majoris" <<EOF
#!/usr/bin/env bash
exec node "$INSTALL_DIR/cli.mjs" "\$@"
EOF
chmod +x "$HOME/.local/bin/majoris"

OS_NAME="$(uname -s)"
if [ "$OS_NAME" = "Darwin" ]; then
  PLIST="$HOME/Library/LaunchAgents/ai.majoris.daemon.plist"
  mkdir -p "$(dirname "$PLIST")"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>ai.majoris.daemon</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(command -v node)</string>
    <string>$INSTALL_DIR/cli.mjs</string>
    <string>start</string>
    <string>--port</string><string>$PORT</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
EOF
  launchctl unload "$PLIST" 2>/dev/null || true
  launchctl load "$PLIST"
  echo "✓ macOS 24/7 LaunchAgent installed & running on http://127.0.0.1:$PORT"
elif [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1; then
  UNIT="$HOME/.config/systemd/user/majoris.service"
  mkdir -p "$(dirname "$UNIT")"
  cat > "$UNIT" <<EOF
[Unit]
Description=MAJORIS 2.0 Autonomous 24/7 Local AI OS
After=network.target

[Service]
ExecStart=$(command -v node) $INSTALL_DIR/cli.mjs start --port $PORT
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now majoris.service
  echo "✓ Linux systemd user daemon active 24/7 on http://127.0.0.1:$PORT"
else
  echo "✓ Installed MAJORIS 2.0 to $INSTALL_DIR"
  echo "  Run now: majoris start --port $PORT --lan"
fi
