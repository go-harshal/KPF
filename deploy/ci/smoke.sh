#!/usr/bin/env bash
# Builds the production images, starts the whole stack against a throwaway database and checks it answers. CI only.
set -euo pipefail
cd "$(dirname "$0")/.."

mkdir -p ci/certs
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=kpf-ci-ca -keyout ci/certs/ca.key -out ci/certs/ca.pem 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj /CN=mongo -keyout ci/certs/server.key -out ci/certs/server.csr 2>/dev/null
openssl x509 -req -in ci/certs/server.csr -CA ci/certs/ca.pem -CAkey ci/certs/ca.key -CAcreateserial -days 2 \
  -extfile <(printf 'subjectAltName=DNS:mongo') -out ci/certs/server.crt 2>/dev/null
cat ci/certs/server.key ci/certs/server.crt > ci/certs/mongo.pem
chmod 644 ci/certs/*

cat > .env <<ENV
KPF_DOMAIN=kpf.test
KPF_TLS_DIRECTIVE=tls internal
MONGODB_URI=mongodb://mongo:27017/?replicaSet=rs0&tls=true&tlsCAFile=/certs/ca.pem
SESSION_HMAC_SECRET=$(openssl rand -hex 32)
MFA_SECRET_ENCRYPTION_KEY=$(openssl rand -base64 32)
EMAIL_TRANSPORT=smtp
EMAIL_FROM_ADDRESS=no-reply@kpf.test
SMTP_HOST=smtp.kpf.test
UPLOAD_SCANNER=none
ENV

dc() { docker compose -f compose.yaml -f ci/compose.ci.yaml "$@"; }
trap 'dc ps -a || true; dc logs --tail 40 || true; dc down -v >/dev/null 2>&1 || true' EXIT

dc build
dc up -d mongo
for _ in $(seq 1 30); do
  dc exec -T mongo mongosh --quiet --tls --tlsCAFile /certs/ca.pem --host mongo --eval 'db.hello().ok' >/dev/null 2>&1 && break
  sleep 2
done
dc exec -T mongo mongosh --quiet --tls --tlsCAFile /certs/ca.pem --host mongo --eval 'rs.initiate({_id:"rs0",members:[{_id:0,host:"mongo:27017"}]})'
dc up -d --wait --wait-timeout 240

# The certificate is Caddy's own, so its root is taken from the proxy and verified like any other.
for _ in $(seq 1 20); do dc cp proxy:/data/caddy/pki/authorities/local/root.crt ci/certs/proxy-root.crt 2>/dev/null && break; sleep 2; done
site() { curl -sS --cacert ci/certs/proxy-root.crt --resolve kpf.test:443:127.0.0.1 "$@"; }
expect() { # status, label, curl arguments
  local want=$1 label=$2 got
  shift 2
  got=$(site -o /dev/null -w '%{http_code}' "$@")
  echo "$label: $got"
  [ "$got" = "$want" ]
}
sleep 5
expect 200 'API health through the proxy' https://kpf.test/api/v1/health
expect 200 'management sign-in page' https://kpf.test/login
expect 200 'privacy policy page' https://kpf.test/legal/privacy
expect 200 'account deletion page' https://kpf.test/legal/account-deletion
# 401 (not 503) shows the web app reaches the API over the private network.
expect 401 'wrong password, web to API' -H 'origin: https://kpf.test' -H 'content-type: application/json' \
  --data '{"email":"nobody@kpf.test","password":"not-a-real-password"}' https://kpf.test/bff/auth/login
dc exec -T api node apps/api/scripts/create-bootstrap-claim.js --email owner@kpf.test --name 'CI Owner' >/dev/null
echo 'bootstrap claim: created'
[ "$(dc ps worker --format '{{.State}}')" = "running" ]
echo 'worker: running'
