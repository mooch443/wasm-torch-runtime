#!/usr/bin/env bash
# Open one test in Safari and collect its report on loopback.
set -euo pipefail
runner=$(cd "$(dirname "$0")" && pwd)
site=$1
test=$2
log=$3
port=${4:-8773}
python3 "$runner/serve.py" "$site" --port "$port" > "$log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
for ((attempt=0;attempt<30;attempt++)); do
    if curl --silent --fail --head "http://127.0.0.1:$port/index.html" >/dev/null; then break; fi
    sleep 0.1
done
open -a Safari "http://127.0.0.1:$port/?test=$test&report"
for ((attempt=0;attempt<140;attempt++)); do
    if grep -q '"state": "pass"' "$log"; then exit 0; fi
    if grep -Eq '"state": "(failure|timeout)"' "$log"; then exit 1; fi
    sleep 1
done
exit 1
