#!/usr/bin/env bash
set -euo pipefail

read -r -d '' payload || true

parsed="$(printf '%s' "$payload" | python3 -c '
import json, sys
try:
    d = json.load(sys.stdin)
    args = (d.get("toolCall") or {}).get("args") or {}
    p = args.get("Path") or args.get("TargetFile") or ""
    cwd = d.get("cwd") or ""
    print(f"{p}\t{cwd}")
except Exception:
    print("\t")
')"

file_path="${parsed%%$'\t'*}"
cwd_path="${parsed#*$'\t'}"

# Skip non-code/non-data files (docs, markdown, .agent customizations)
case "$file_path" in
  *.md|*/.agent/*|*/.agents/*|"")
    printf '{}\n'
    exit 0
    ;;
esac

# Only run when editing files inside SWH01 workspace
if [ -n "$cwd_path" ] && [ -x "$cwd_path/tools/npmw.sh" ]; then
  if ! output="$(cd "$cwd_path" && ./tools/npmw.sh run check:all 2>&1)"; then
    printf '%s\n' "$output" >&2
    printf '{}\n'
    exit 1
  fi
fi

printf '{}\n'
