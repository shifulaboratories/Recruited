#!/bin/sh
# The image, end to end, the way a self-hoster runs it: build it, start it with
# docker-compose.yml on an empty database, wait for /api/health, check the setup
# code was printed, then answer one MCP tools/list. Run in CI by
# .github/workflows/image.yml; runs locally too, given Docker.
#
#   sh tools/image-test.sh            # builds recruited:image-test first
#   SKIP_BUILD=1 sh tools/image-test.sh
#
# The connection it uses is written straight into the fresh database, because
# making the owner goes through the setup screen; the server only ever sees a
# token hash, so a hand-made row is exactly what the screen would have made.
set -eu
cd "$(dirname "$0")/.."
IMAGE=recruited:image-test
PROJECT=recruited-image-test
PORT=${PORT:-3999}
OVERRIDE=$(mktemp)
trap 'docker compose -p $PROJECT -f docker-compose.yml -f "$OVERRIDE" down -v >/dev/null 2>&1 || true; rm -f "$OVERRIDE"' EXIT

[ -n "${SKIP_BUILD:-}" ] || docker build -f docker/Dockerfile -t $IMAGE .
cat > "$OVERRIDE" <<YAML
services:
  app:
    image: $IMAGE
YAML
export PORT
compose() { docker compose -p $PROJECT -f docker-compose.yml -f "$OVERRIDE" "$@"; }
compose up -d db app

echo "waiting for /api/health"
i=0
until health=$(curl -fsS "http://127.0.0.1:$PORT/api/health" 2>/dev/null); do
  i=$((i + 1))
  if [ $i -gt 90 ]; then compose logs app | tail -40; echo "FAIL: /api/health never answered"; exit 1; fi
  sleep 2
done
echo "$health"
echo "$health" | grep -q '"migrations":"current"' || { echo "FAIL: migrations aren't current"; exit 1; }
compose logs app | grep -q "setup code" || { echo "FAIL: no setup code in the log"; exit 1; }

TOKEN="rct_imagetest$(date +%s)"
HASH=$(printf %s "$TOKEN" | sha256sum | cut -d' ' -f1)
compose exec -T db psql -q -U recruited -d recruited -c \
  "INSERT INTO \"User\" (id, email, \"passwordHash\") VALUES ('image-test-owner', 'owner@image-test.invalid', 'x');
   INSERT INTO \"Connection\" (id, \"userId\", \"tokenHash\") VALUES ('image-test-conn', 'image-test-owner', '$HASH');"

list=$(curl -fsS "http://127.0.0.1:$PORT/api/mcp/$TOKEN" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')
count=$(printf %s "$list" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const m=s.match(/\{.*\}/s);console.log(JSON.parse(m[0]).result.tools.length)})')
[ "$count" -gt 0 ] || { echo "FAIL: tools/list returned no tools"; exit 1; }
bad=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/mcp/rct_wrong" -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')
[ "$bad" = 401 ] || { echo "FAIL: a wrong token got $bad"; exit 1; }
echo "ok   the image starts on an empty database, prints a setup code and lists $count tools over MCP"
