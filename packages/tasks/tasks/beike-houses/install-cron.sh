#!/usr/bin/env bash
# beike-houses Mac 侧定时触发安装（LaunchAgent，仿 sync.sh install-cron 惯例）
#
# 用法：bash packages/tasks/tasks/beike-houses/install-cron.sh [install|uninstall]
#
# 为什么不用 scheduler.js：Mac 上没有常驻 scheduler（任务跑在服务器），beike-houses
# 只能 Mac 跑；LaunchAgent 调用同一个分时入口。程序检查窗口，错过不集中补跑。
set -euo pipefail

LABEL="com.xiaoshengkai.beike-houses"
ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
NODE_BIN="$(command -v node || echo /usr/local/bin/node)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
ACTION="${1:-install}"

if [ "$(uname -s)" != "Darwin" ]; then echo "仅 macOS（本任务只在 Mac 侧运行）"; exit 1; fi
if [ "$(date +%z)" != "+0800" ]; then echo "请先将 macOS 时区设置为 Asia/Shanghai（UTC+8），避免调度时间偏移"; exit 1; fi
# root 防呆：root 的 launchctl load 会把用户 agent 装进 system 域 → 与 gui 域双注册双跑
if [ "$(id -u)" = "0" ]; then
  echo "✗ 请以普通用户（zcy）运行本脚本；root 会把 LaunchAgent 装进 system 域导致双跑"
  exit 1
fi

uninstall() {
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"
  echo "✅ $LABEL 已卸载"
}

install_agent() {
  mkdir -p "$HOME/Library/LaunchAgents" "$ROOT/logs/tasks"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-c</string>
    <string>cd "$ROOT" &amp;&amp; LOG_GROUP=tasks "$NODE_BIN" scripts/log-wrap.js beike-houses -- "$NODE_BIN" --env-file=.env packages/tasks/tasks/beike-houses/index.js</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
$(for day in 1 2 3 4 5; do for hour in {10..21}; do for minute in 0 30; do
  printf '    <dict><key>Weekday</key><integer>%s</integer><key>Hour</key><integer>%s</integer><key>Minute</key><integer>%s</integer></dict>\n' "$day" "$hour" "$minute"
done; done
printf '    <dict><key>Weekday</key><integer>%s</integer><key>Hour</key><integer>22</integer><key>Minute</key><integer>0</integer></dict>\n' "$day"
done)
  </array>
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>/dev/null</string>
</dict>
</plist>
EOF
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  echo "✅ ${LABEL} 已装载（工作日10:00–21:30每半小时、22:00汇总；日志 logs/tasks/tasks-YYYY-MM-DD.log）"
  echo "   运行前请确认 macOS 时区为 Asia/Shanghai；不自动 kickstart，防意外访问"
}

case "$ACTION" in
  install) install_agent ;;
  uninstall) uninstall ;;
  *) echo "用法: $0 [install|uninstall]"; exit 1 ;;
esac
