#!/usr/bin/env bash
# 开发辅助：重启本地服务（Windows/Git Bash 下按端口结束进程）
set -u
PORT="${PORT:-8787}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

pids=$(netstat -ano 2>/dev/null | grep LISTENING | grep ":$PORT" | awk '{print $5}' | sort -u)
for p in $pids; do
  [ -n "$p" ] && taskkill //PID "$p" //F >/dev/null 2>&1 && echo "已停止 PID $p"
done

cd "$ROOT" || exit 1
node server/src/index.js > /tmp/egolink.log 2>&1 &
sleep 2
tail -4 /tmp/egolink.log
