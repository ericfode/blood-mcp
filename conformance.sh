#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
export PATH="$HOME/.blood/bin:$PATH"

port="${PORT:-3917}"
work="$(mktemp -d)"
server=""
trap '[ -z "$server" ] || kill "$server"; rm -rf "$work"' EXIT

blood build conformance.main -o "$work/server"
blood build page_peer.main -o "$work/page"
"$work/server" "$port" &
server=$!
for _ in $(seq 50); do
  curl -s -o /dev/null "http://localhost:$port/mcp" && break
  sleep 0.1
done

(cd "$work" && npm init -y >/dev/null && npm install --silent @modelcontextprotocol/conformance@0.2.0 @modelcontextprotocol/ext-apps@2.2.0)
cp page_host.mjs "$work"
node "$work/page_host.mjs" "$work/page"

run() {
  local out="$work/$1-$2.txt"
  if (cd "$work" && npx conformance server --url "http://localhost:$port/mcp" --spec-version "$1" --scenario "$2" >"$out" 2>&1 </dev/null); then
    echo "ok   $1 $2"
  else
    echo "FAIL $1 $2"
    cat "$out"
    return 1
  fi
}
export -f run
export work port

xargs -P 4 -L 1 bash -c 'run "$1" "$2"' _ <conformance.txt
echo "conformance ok ($(wc -l <conformance.txt) scenarios)"
