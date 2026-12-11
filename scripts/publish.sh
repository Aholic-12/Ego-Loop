#!/usr/bin/env bash
# 创建 GitHub 仓库并推送当前工程。
# 用法：GITHUB_TOKEN=你的PAT bash scripts/publish.sh [仓库名]
# 令牌只在本次进程中使用，不写入仓库或 git config。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

REPO="${1:-egolink}"
USER="${GITHUB_USER:-$(git config --global user.name || true)}"

if [ -z "${GITHUB_TOKEN:-}" ]; then
  echo "缺少 GITHUB_TOKEN。请设置带 repo 权限的 Personal Access Token 后重试。" >&2
  exit 1
fi
if [ -z "$USER" ]; then
  echo "无法确定 GitHub 用户名，请设置 GITHUB_USER。" >&2
  exit 1
fi

echo "目标仓库：https://github.com/$USER/$REPO"

# 仓库不存在则创建；已存在则复用（422 视为已存在）。
CODE=$(curl -s -o /tmp/egolink-create.json -w '%{http_code}' \
  -X POST https://api.github.com/user/repos \
  -H "Authorization: Bearer $GITHUB_TOKEN" \
  -H "Accept: application/vnd.github+json" \
  -d "{\"name\":\"$REPO\",\"description\":\"Ego Link 端云协同交互原型 - AI交互原型与用户体验设计课程作业\",\"private\":false}")
if [ "$CODE" != "201" ] && [ "$CODE" != "422" ]; then
  echo "创建仓库失败（HTTP $CODE）：" >&2
  cat /tmp/egolink-create.json >&2
  exit 1
fi

git remote remove origin 2>/dev/null || true
git remote add origin "https://github.com/$USER/$REPO.git"
git branch -M main
git push "https://$GITHUB_TOKEN@github.com/$USER/$REPO.git" main

echo "完成：https://github.com/$USER/$REPO"
