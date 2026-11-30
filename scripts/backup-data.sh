#!/bin/bash
# 部署/重启前备份运行数据（服务器侧，独立于 Mac 端 sync.sh 备份，避免备份链失效导致数据不可恢复）。
# 备份到 data/backups/<dir>-<ts>/，只保留最近 30 份。
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

TS=$(date +%Y%m%d-%H%M%S)
BACKUP_ROOT="$ROOT/data/backups"
mkdir -p "$BACKUP_ROOT"

# 需要防误删备份的目录（新增工具在这里补一行）
for d in merchant-takeout; do
  if [ -d "data/$d" ]; then
    cp -a "data/$d" "$BACKUP_ROOT/$d-$TS"
    echo "  ✓ data/$d → data/backups/$d-$TS"
  fi
done

# 每类保留最近 30 份
for d in merchant-takeout; do
  ls -1dt "$BACKUP_ROOT/$d-"* 2>/dev/null | tail -n +31 | xargs -r rm -rf
done

echo "✅ 运行数据备份完成"
