#!/usr/bin/env bash
# 仅本地编排入口：全部 Issue 输入均通过 argv/JSON 传递，绝不 eval。
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
GH_BIN="$(command -v gh || true)"
if [[ -z "$GH_BIN" && -x /opt/homebrew/bin/gh ]]; then GH_BIN=/opt/homebrew/bin/gh; fi
if [[ -z "$GH_BIN" && -x /usr/local/bin/gh ]]; then GH_BIN=/usr/local/bin/gh; fi
if [[ -z "$GH_BIN" ]]; then printf '需要只读 gh CLI，未找到\n' >&2; exit 2; fi
export GH="$GH_BIN"
exec node "$SCRIPT_DIR/intake.js" "$@"
