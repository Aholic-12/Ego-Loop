#!/usr/bin/env bash
# 一条命令自检：环境 → 服务健康 → T01—T12 → 证据文件。
# 用法：bash scripts/verify.sh
set -uo pipefail
cd "$(dirname "$0")/.."

fail=0
say() { printf '%s\n' "$*"; }

say "== 1. 环境 =="
node -v || fail=1
node -e "const s=require('node:sqlite'); const d=new s.DatabaseSync(':memory:'); d.exec('create table t(a int)'); console.log('node:sqlite OK')" || fail=1

say "== 2. 启动服务 =="
PORT=8788 node server/src/index.js >/tmp/egolink-verify.log 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null' EXIT
for i in $(seq 1 30); do
  if curl -sf http://localhost:8788/api/health >/dev/null 2>&1; then break; fi
  sleep 0.3
done
curl -sf http://localhost:8788/api/health | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);if(!j.ok)process.exit(1);console.log('health OK',j.version)})" || fail=1
kill $PID 2>/dev/null || true

say "== 3. T01—T12 =="
node server/test/run-tests.mjs || fail=1

say "== 4. 证据 =="
for f in evidence/latest.json evidence/raw/T01.json evidence/raw/T12.json; do
  if [ -f "$f" ]; then say "  OK $f"; else say "  MISSING $f"; fail=1; fi
done

if [ "$fail" -eq 0 ]; then say "全部通过"; else say "存在失败项，见上方输出"; fi
exit "$fail"
