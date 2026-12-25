#!/bin/bash
# Reconnects Claude to ClipForge. Run on the Umbrel: makes a new MCP token,
# puts it in the bridge (mcp-ponte, a Caddy that adds the token to requests on
# a secret path) and prints the address to paste in Claude. The token itself
# is never printed. The previous token stops working.
set -euo pipefail
F="${CADDYFILE:-/home/umbrel/mcp-Caddyfile}"
fail() { echo "ERRO: $*" >&2; exit 1; }

[ -f "$F" ] || fail "não achei $F"
grep -qE 'Bearer [A-Za-z0-9_-]+' "$F" || fail "$F não tem um token (Bearer ...) para trocar"
SECRET=$(sed -nE 's/^[[:space:]]*handle_path[[:space:]]+(\/[^*[:space:]]+)\*.*/\1/p' "$F" | head -1)
SECRET="${SECRET%/}"
[ -n "$SECRET" ] || fail "não achei o caminho secreto (handle_path) em $F"
docker inspect mcp-ponte >/dev/null 2>&1 || fail "o container mcp-ponte não existe"

TOKEN=$(docker exec juntos-clips_web_1 node -e '
  fetch("http://127.0.0.1:" + (process.env.PORT || 3000) + "/api/settings/mcp", { method: "POST" })
    .then((r) => r.json()).then((d) => process.stdout.write(d.token || ""))') || fail "o ClipForge não respondeu; ele está aberto?"
[[ "$TOKEN" =~ ^[A-Za-z0-9_-]+$ ]] || fail "o ClipForge não gerou o token"

cp -p "$F" "$F.bak"
printf 's|Bearer [A-Za-z0-9_-]+|Bearer %s|\n' "$TOKEN" | sed -E -i -f /dev/stdin "$F"
docker restart mcp-ponte >/dev/null
echo "Token trocado na ponte."
sleep 4

TS=$(docker ps --format '{{.Names}}' | grep -i tailscale | head -1 || true)
STATUS=$( { if [ -n "$TS" ]; then docker exec "$TS" tailscale funnel status; else tailscale funnel status; fi; } 2>&1 || true)
HOSTS=$(grep -oE 'https://[a-zA-Z0-9.-]+\.ts\.net(:[0-9]+)?' <<<"$STATUS" | sort -u || true)
PING='{"jsonrpc":"2.0","id":1,"method":"ping"}'
for H in $HOSTS; do
  for U in "$H$SECRET" "$H$SECRET/api/mcp"; do
    CODE=$(curl -s -m 15 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d "$PING" "$U" || true)
    if [ "$CODE" = 200 ]; then
      printf '\nPRONTO. Cole este link no Claude, sem cabeçalho:\n\n%s\n\n' "$U"
      grep -q "Funnel on" <<<"$STATUS" || echo "Atenção: o acesso público (Funnel) parece desligado, então o Claude não vai conseguir chegar."
      exit 0
    fi
    echo "Testei $H: resposta $CODE"
  done
done
printf '\nO link não respondeu. Mande um print disto:\n\n%s\n\n' "$STATUS"
sed -E 's/Bearer [A-Za-z0-9_-]+/Bearer ***/; s#(handle_path /)[^*[:space:]]+#\1***#' "$F"
exit 1
