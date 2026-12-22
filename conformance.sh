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
blood build client_peer.main -o "$work/client"
"$work/server" "$port" 2>"$work/server.txt" &
server=$!
for _ in $(seq 50); do
  curl -s -o /dev/null "http://localhost:$port/mcp" && break
  sleep 0.1
done

(cd "$work" && npm init -y >/dev/null && npm install --silent @modelcontextprotocol/conformance@0.2.0 @modelcontextprotocol/ext-apps@2.2.0 @modelcontextprotocol/sdk@1.32.3)
cp page_host.mjs standing_host.mjs "$work"
node "$work/page_host.mjs" "$work/page"
node client_host.mjs "$work/client"

run() {
  local side="$1" out="$work/$1-$2-$3.txt" target=(--url "http://localhost:$port/mcp")
  [ "$side" = server ] || target=(--command "$work/client")
  if (cd "$work" && npx conformance "$side" "${target[@]}" --spec-version "$2" --scenario "$3" >"$out" 2>&1 </dev/null); then
    echo "ok   $side $2 $3"
  else
    echo "FAIL $side $2 $3"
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

MCP_CONFORMANCE_SCENARIO=against-this-server "$work/client" "http://localhost:$port/mcp" 2>"$work/client.txt" || { cat "$work/client.txt"; exit 1; }
[ "$(grep -c '^progress ' "$work/client.txt")" = 3 ] || { echo "FAIL the client does not hear the server's progress"; cat "$work/client.txt"; exit 1; }
echo "ok   the client and the server of this library talk to each other"

{ sed 's/^/server /' conformance.txt; sed 's/^/client /' conformance_client.txt; } | xargs -P 4 -L 1 bash -c 'run "$1" "$2" "$3"' _
echo "conformance ok ($(cat conformance.txt conformance_client.txt | wc -l) scenarios)"

call_old() {
  curl -s -m 5 -o /dev/null "http://localhost:$port/mcp" -H 'Content-Type: application/json' -H "Accept: $2" -H 'MCP-Protocol-Version: 2025-11-25' \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"'"$1"'"}}'
}
call_old wait_until_left text/event-stream &
sleep 0.3
node "$work/standing_host.mjs" "http://localhost:$port/mcp"
for _ in $(seq 100); do kill -0 "$server" 2>/dev/null || break; sleep 0.1; done
if kill -0 "$server" 2>/dev/null; then echo "FAIL the server does not stop"; exit 1; fi
wait "$server" || { echo "FAIL the server stopped with an error"; exit 1; }
server=""
"$work/server" "$port" 2>>"$work/server.txt" &
server=$!
sleep 0.3
MCP_CONFORMANCE_SCENARIO=changes "$work/client" "http://localhost:$port/mcp" 2>"$work/changes.txt" || true
wait "$server"
server=""
diff "$work/changes.txt" - <<'EOF' || { echo "FAIL the client does not follow the server's changes"; exit 1; }
note notifications/subscriptions/acknowledged
note notifications/resources/updated
note notifications/tools/list_changed
the stream ended
EOF
echo "ok   the client follows the server's changes until it stops"
echo "ok   the server stops cleanly while a tool runs"
