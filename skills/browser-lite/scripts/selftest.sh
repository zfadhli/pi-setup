#!/usr/bin/env bash
# Matrix check for browse.mjs. Exits nonzero on the first failed expectation.
# chisle: this is the ONE runnable check — it fails if engine selection, fallback,
# one-shot server flags, or screenshot capture break.
set -uo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${SELFTEST_PORT:-8731}"
FIX="$(mktemp -d)"
SHOT="$(mktemp -d)/shot.png"

python3 - "$FIX" <<'PY'
import pathlib, sys
p = pathlib.Path(sys.argv[1])
# lightpanda loads no sub-resources by default, so worker-rendered text is a real
# thin-DOM case: obscura renders it, lightpanda does not.
p.joinpath("worker.js").write_text("postMessage('WORKER_OK ' + 'x'.repeat(400));")
p.joinpath("index.html").write_text(
    "<html><body><p>LOADING</p><script>"
    "const w = new Worker('worker.js');"
    "w.onmessage = (e) => { document.body.innerHTML = '<p>' + e.data + '</p>'; };"
    "</script></body></html>"
)
PY

# exec so $! is python itself, not a subshell wrapper that outlives the trap
(cd "$FIX" && exec python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1) &
SRV=$!
trap 'kill $SRV 2>/dev/null; rm -rf "$FIX" "$SHOT"' EXIT
sleep 1
"$DIR/serve.sh" >/dev/null

fail=0
check() { # name jq-filter command...
  local name=$1 filter=$2
  shift 2
  local out
  out="$("$@" 2>/dev/null)" || { echo "FAIL $name (command failed)"; fail=1; return; }
  if [[ "$(jq -r "$filter" <<<"$out" 2>/dev/null)" == "true" ]]; then
    echo "ok   $name"
  else
    echo "FAIL $name -> $filter (got: $(jq -c '{engine,fellBack}' <<<"$out" 2>/dev/null))"
    fail=1
  fi
}

check "lightpanda primary"  '.engine == "lightpanda" and .ok and (.reusedServer == true)' \
  node "$DIR/browse.mjs" --url https://example.com --eval "return document.title"
check "fallback on thin DOM" '.engine == "obscura" and .fellBack and (.attempts | length) == 1' \
  node "$DIR/browse.mjs" --url "http://127.0.0.1:$PORT/index.html"
check "render path"         '.engine == "obscura" and (.screenshot | length) > 0' \
  node "$DIR/browse.mjs" --url https://example.com --render --screenshot "$SHOT"
check "load-resources one-shot" '.engine == "lightpanda" and (.reusedServer == false)' \
  node "$DIR/browse.mjs" --url "http://127.0.0.1:$PORT/index.html" --engine lightpanda --load-resources worker
check "stealth one-shot"    '.engine == "obscura" and (.reusedServer == false)' \
  node "$DIR/browse.mjs" --url https://example.com --stealth --eval "return document.title"

[[ -s "$SHOT" ]] && echo "ok   screenshot bytes" || { echo "FAIL screenshot empty"; fail=1; }
exit $fail