#!/usr/bin/env bash
# Start both CDP servers detached and idempotently. Logs in ~/.cache/browser-lite/.
# Usage: serve.sh [restart]   restart = kill both engines first.
set -euo pipefail
LP_BIN="${LIGHTPANDA_BIN:-lightpanda}"
OB_BIN="${OBSCURA_BIN:-obscura}"
LP_PORT="${LP_PORT:-9222}"
OB_PORT="${OBSCURA_PORT:-9223}"
LOG_DIR="${BROWSER_LITE_LOG_DIR:-$HOME/.cache/browser-lite}"
mkdir -p "$LOG_DIR"

if [[ "${1:-}" == restart ]]; then
  # -x matches the binary name only; -f would also match this script's own cmdline.
  pkill -x lightpanda 2>/dev/null || true
  pkill -x obscura 2>/dev/null || true
  sleep 0.5
fi

start() {
  local bin=$1 port=$2
  shift 2
  if curl -sf "http://127.0.0.1:$port/json/version" >/dev/null 2>&1; then
    echo "$bin already live on $port"
    return
  fi
  setsid nohup "$bin" serve --host 127.0.0.1 --port "$port" "$@" \
    >"$LOG_DIR/$bin-$port.log" 2>&1 < /dev/null &
  for _ in $(seq 1 50); do
    if curl -sf "http://127.0.0.1:$port/json/version" >/dev/null 2>&1; then
      echo "$bin live on $port (log: $LOG_DIR/$bin-$port.log)"
      return
    fi
    sleep 0.2
  done
  echo "$bin failed to open $port; see $LOG_DIR/$bin-$port.log" >&2
  exit 1
}

start "$LP_BIN" "$LP_PORT"
start "$OB_BIN" "$OB_PORT"