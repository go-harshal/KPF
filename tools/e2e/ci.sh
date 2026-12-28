#!/usr/bin/env bash
# Starts the whole system against a throwaway database and runs the end-to-end journey (see tools/e2e/README.md). Test data only.
# Needs: a MongoDB replica set at MONGODB_URI, `npm ci` at the root and in apps/mobile, python3 with playwright, Google Chrome,
# and the line `127.0.0.1 kpfapi` in /etc/hosts.
set -euo pipefail
cd "$(dirname "$0")/../.."
WORK="$(mktemp -d)"

export NODE_ENV=development PORT=3000 LOG_LEVEL=warn
export MONGODB_URI="${MONGODB_URI:-mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true}" MONGODB_DB=kpf_e2e
# Keys made for this run only; nothing here is a real secret.
SESSION_HMAC_SECRET="$(openssl rand -hex 32)"
MFA_SECRET_ENCRYPTION_KEY="$(openssl rand -base64 32)"
export SESSION_HMAC_SECRET MFA_SECRET_ENCRYPTION_KEY
# E2E_API_PUBLIC_URL: the address a phone or emulator uses to reach the API (an HTTPS front started below), for the device run.
export PUBLIC_WEB_BASE_URL=http://localhost:3001 API_PUBLIC_URL="${E2E_API_PUBLIC_URL:-http://localhost:3000}"
export EMAIL_TRANSPORT=smtp EMAIL_FROM_ADDRESS=no-reply@kpf.test SMTP_HOST=127.0.0.1 SMTP_PORT=2525 SMTP_TLS=none
export ASSET_STORAGE_DIR="$WORK/assets" STATE="$WORK/state.json" SHOTS="${SHOTS:-$WORK/shots}"

pids=()
cleanup() {
  status=$?
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  if [ "$status" -ne 0 ]; then tail -n 40 "$WORK"/*.log || true; fi
}
trap cleanup EXIT

node tools/e2e/reset.mjs
node apps/api/scripts/ensure-collections.js >"$WORK/ensure.log"
# With E2E_LEAST_PRIVILEGE=1 (a server that enforces access control) the API and the worker get only the application's database role,
# so a feature that would change an evidence collection, or uses one the role does not list, fails here.
APP_URI="$MONGODB_URI"
if [ "${E2E_LEAST_PRIVILEGE:-}" = 1 ]; then APP_URI="$(node tools/e2e/app-user.mjs)"; fi
node tools/e2e/smtp-catcher.mjs >"$WORK/mail.log" 2>&1 &
pids+=($!)
MONGODB_URI="$APP_URI" node apps/api/src/server.js >"$WORK/api.log" 2>&1 &
pids+=($!)
MONGODB_URI="$APP_URI" node apps/api/src/worker/run.js >"$WORK/worker.log" 2>&1 &
pids+=($!)
env -u NODE_ENV npm run web:build >"$WORK/webbuild.log" 2>&1
rm -f apps/web/AGENTS.md
(cd apps/web && exec env NODE_ENV=production KPF_API_ORIGIN=http://kpfapi:3000 KPF_API_ORIGIN_PRIVATE_HTTP=true \
  KPF_CONTACT_EMAIL=help@kpf.test node "$(node -p "require.resolve('next/dist/bin/next')")" start --port 3001) >"$WORK/web.log" 2>&1 &
pids+=($!)
# Safari's engine keeps the portal's "Secure" cookies only over https, so the other browsers sign in through this front.
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -addext 'subjectAltName=DNS:localhost' \
  -keyout "$WORK/tls.key" -out "$WORK/tls.crt" >/dev/null 2>&1
node tools/e2e/tls-proxy.mjs "$WORK/tls.key" "$WORK/tls.crt" 3443 3001 >"$WORK/tls.log" 2>&1 &
pids+=($!)
if [ -n "${E2E_DEVICE_TLS_KEY:-}" ]; then
  node tools/e2e/tls-proxy.mjs "$E2E_DEVICE_TLS_KEY" "$E2E_DEVICE_TLS_CERT" 8443 3000 >"$WORK/device-tls.log" 2>&1 &
  pids+=($!)
fi
for url in http://localhost:3000/api/v1/health http://localhost:3001/login http://localhost:8025; do
  for _ in $(seq 1 60); do curl -sf -o /dev/null "$url" && break; sleep 1; done
  curl -sf -o /dev/null "$url" || { echo "not reachable: $url"; exit 1; }
done

portal() { echo "--- portal: $*"; python3 tools/e2e/run.py "$@"; }
app() { echo "--- customer app: $1"; (cd apps/mobile && E2E_STAGE="$1" npx jest --ci --silent --testRegex 'e2e/.*\.e2e\.js$'); }

portal setup
portal seed
portal publish
portal live
portal money
portal drafts
portal content
portal stale-sign-in
portal notices-on
app register
portal approve-customer
E2E_EMAIL=second@kpf.test E2E_MOBILE='98765 00088' app register
portal override-rejected
portal wait-price
# With E2E_THEN set, the system set up so far (an approved customer, a priced product in stock) is used for that command instead of the
# rest of the journey: CI runs the Android app on an emulator against it.
if [ -n "${E2E_THEN:-}" ]; then
  echo "--- then: $E2E_THEN"
  bash -euo pipefail -c "$E2E_THEN"
  echo "Device run passed."
  exit 0
fi
app order
portal approve-order
app track
portal counter-cash
app cash-confirm
portal cash-ready
app collect
app statement
portal statements
portal books
portal tour
portal other-engines
portal offers
app support
portal answer-ticket
app support-read
portal reopen-policy
app support-reopen
portal wait-offer
app offer
app forgot
portal customer-reset
app signin-new
portal assisted
portal staff gm
portal staff am
portal staff mk
portal account
portal drafts-check
portal public-pages
echo "End-to-end journey passed."
