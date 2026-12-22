#!/usr/bin/env bash
# Mac每分钟经已有SSH连接接收resume指令；无对外监听端口。
set -euo pipefail
LABEL=com.xiaoshengkai.beike-control
ROOT="$(cd "$(dirname "$0")/../../../../.." && pwd)"
NODE_BIN="$(command -v node)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
[ "$(uname -s)" = Darwin ] && [ "$(id -u)" != 0 ] || { echo '请在Mac以普通登录用户执行'; exit 1; }
if [ "${1:-install}" = uninstall ]; then
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"
  exit 0
fi
[ "${1:-install}" = install ] || exit 1
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$LABEL</string>
<key>WorkingDirectory</key><string>$ROOT</string>
<key>ProgramArguments</key><array><string>$NODE_BIN</string><string>scripts/log-wrap.js</string><string>beike-control</string><string>--</string><string>$NODE_BIN</string><string>--env-file=.env</string><string>packages/tasks/tasks/beike-houses/control/worker.js</string></array>
<key>EnvironmentVariables</key><dict><key>LOG_GROUP</key><string>tasks</string><key>PATH</key><string>/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
<key>StartInterval</key><integer>60</integer>
<key>StandardOutPath</key><string>/dev/null</string><key>StandardErrorPath</key><string>/dev/null</string>
</dict></plist>
EOF
plutil -lint "$PLIST"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo '已安装恢复指令接收器；每分钟检查，不直接采集。请先部署服务器代码。'
