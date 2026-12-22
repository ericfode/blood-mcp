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
"$work/server" "$port" 2>"$work/server.txt" &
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

curl -s -m 0.5 -o /dev/null "http://localhost:$port/mcp" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2026-07-28' -H 'Mcp-Method: tools/call' -H 'Mcp-Name: wait_until_left' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"wait_until_left","_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}' || true
sleep 0.3
grep -q "the client left" "$work/server.txt" || { echo "FAIL a tool does not hear that its client left"; exit 1; }
echo "ok   a tool hears that its client left"

xargs -P 4 -L 1 bash -c 'run "$1" "$2"' _ <conformance.txt
echo "conformance ok ($(wc -l <conformance.txt) scenarios)"

call_old() {
  curl -s -m 5 -o /dev/null "http://localhost:$port/mcp" -H 'Content-Type: application/json' -H "Accept: $2" -H 'MCP-Protocol-Version: 2025-11-25' \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"'"$1"'"}}'
}
call_old wait_until_left text/event-stream &
sleep 0.3
call_old stop_server application/json
for _ in $(seq 100); do kill -0 "$server" 2>/dev/null || break; sleep 0.1; done
if kill -0 "$server" 2>/dev/null; then echo "FAIL the server does not stop"; exit 1; fi
wait "$server" || { echo "FAIL the server stopped with an error"; exit 1; }
server=""
echo "ok   the server stops cleanly while a tool runs"
