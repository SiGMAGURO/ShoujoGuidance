#!/usr/bin/env bash
set -euo pipefail

# 切換到專案根目錄
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

ensure_node_in_path() {
  if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
    return 0
  fi

  # 1. 優先透過 fnm env 載入（支援 .node-version）
  if command -v fnm >/dev/null 2>&1; then
    eval "$(fnm env --shell bash 2>/dev/null)" || true
    if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
      return 0
    fi
  fi

  # 2. 常見 Node 版本管理器路徑 fallback
  local candidates=(
    "$HOME/.local/share/fnm/aliases/default/bin"
    "$HOME/.volta/bin"
    "$HOME/.local/share/mise/shims"
    "$HOME/.asdf/shims"
  )

  # 加入 fnm / nvm 已安裝版本的 bin 目錄（取最新版本優先）
  if [ -d "$HOME/.local/share/fnm/node-versions" ]; then
    while IFS= read -r dir; do
      candidates+=("$dir")
    done < <(ls -1d "$HOME/.local/share/fnm/node-versions"/*/installation/bin 2>/dev/null | sort -rV)
  fi

  if [ -d "$HOME/.nvm/versions/node" ]; then
    while IFS= read -r dir; do
      candidates+=("$dir")
    done < <(ls -1d "$HOME/.nvm/versions/node"/*/bin 2>/dev/null | sort -rV)
  fi

  local dir
  for dir in "${candidates[@]}"; do
    if [ -x "$dir/node" ] && [ -x "$dir/npm" ]; then
      export PATH="$dir:$PATH"
      return 0
    fi
  done

  echo "錯誤：找不到 node 或 npm。請確認已安裝 Node.js（或 fnm / nvm / volta / mise）。" >&2
  return 127
}

ensure_node_in_path

if [ "$#" -eq 0 ]; then
  exec npm run check:all
else
  exec npm "$@"
fi

