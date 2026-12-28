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

printf 'not a real app file' > download/kpf.apk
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
site() { curl -sS --cacert ci/certs/proxy-root.crt --resolve kpf.test:18443:127.0.0.1 "$@"; }
base=https://kpf.test:18443
expect() { # status, label, curl arguments
  local want=$1 label=$2 got
  shift 2
  got=$(site -o /dev/null -w '%{http_code}' "$@")
  echo "$label: $got"
  [ "$got" = "$want" ]
}
sleep 5
expect 200 'API health through the proxy' "$base/api/v1/health"
expect 200 'management sign-in page' "$base/login"
expect 200 'privacy policy page' "$base/legal/privacy"
expect 200 'account deletion page' "$base/legal/account-deletion"
expect 200 'Android app download' "$base/download/kpf.apk"
site -D - -o /dev/null "$base/download/kpf.apk" | grep -qi '^content-type: application/vnd.android.package-archive'
# 401 (not 503) shows the web app reaches the API over the private network.
expect 401 'wrong password, web to API' -H "origin: $base" -H 'content-type: application/json' \
  --data '{"email":"nobody@kpf.test","password":"not-a-real-password"}' "$base/bff/auth/login"
# The runbook's scripts drive this same stack.
export COMPOSE_FILE=compose.yaml:ci/compose.ci.yaml
./first-admin.sh owner@kpf.test 'CI Owner' > ci/certs/first-admin.log
grep -q '^Done: created 5' ci/certs/first-admin.log
grep -q '^Setup token' ci/certs/first-admin.log
grep -q '^Open https://kpf.test/setup' ci/certs/first-admin.log
rm ci/certs/first-admin.log
echo 'served place and bootstrap claim: created'
[ "$(dc ps worker --format '{{.State}}')" = "running" ]
echo 'worker: running'
# An invoice is drawn inside the production image in both languages: the PDF library and the Noto fonts are there. Made-up content.
dc exec -T api sh -c 'cd /app/apps/api && node --input-type=module' <<'JS'
import { renderInvoicePdf } from './src/services/invoice-pdf.js';
import { invoiceRules } from '@kpf/shared';
const lines = invoiceRules.invoiceLines([{ productName: { en: 'Example', hi: 'उदाहरण' }, taxCode: '0000', quantity: '1', unitCode: 'KG', unitPricePaise: 100, lineTotalPaise: 100, gstIncludedPaise: 0, gstRateBps: 0 }]);
const invoice = { kind: 'BILL_OF_SUPPLY', invoiceNumber: 'EX/00-00/000001', orderNumber: 'EXAMPLE', issuedAt: new Date(), supplier: { legalName: 'Example', address: 'Example', stateName: 'Example', stateCode: '00', hi: { legalName: 'उदाहरण' } }, recipient: { name: 'Example' }, lines, totals: invoiceRules.invoiceTotals(lines) };
for (const language of ['en', 'hi']) {
  const pdf = await renderInvoicePdf(invoice, language);
  if (pdf.subarray(0, 5).toString() !== '%PDF-') throw new Error(`no PDF for ${language}`);
}
console.log('invoice PDF: drawn in both languages');
JS
# The pre-deployment check of the runbook, in the production image. The CI mail server does not exist, so that line must fail.
dc run --rm --no-deps -T api node apps/api/scripts/preflight.js </dev/null > ci/certs/preflight.log && exit 1
cat ci/certs/preflight.log
# ... and setup.sh stops there, without starting anything.
./setup.sh </dev/null > ci/certs/setup.log 2>&1 && { cat ci/certs/setup.log; exit 1; }
grep -q '^Nothing was started' ci/certs/setup.log || { cat ci/certs/setup.log; exit 1; }
echo 'setup script: stops at a failed check'
# a first run, in a folder of its own: the settings file is written with the two secrets, readable by its owner only
fresh=$(mktemp -d)
cp setup.sh env.production.example "$fresh"/
"$fresh"/setup.sh > /dev/null
[ "$(stat -c %a "$fresh"/.env)" = 600 ]
grep -Eq '^SESSION_HMAC_SECRET=.{64}$' "$fresh"/.env
grep -Eq '^MFA_SECRET_ENCRYPTION_KEY=.{44}$' "$fresh"/.env
rm -rf "$fresh"
echo 'setup script: writes the settings file'
grep -q '^ok    database' ci/certs/preflight.log
grep -q '^ok    folder for uploaded files' ci/certs/preflight.log
grep -q '^FAIL  e-mail' ci/certs/preflight.log
grep -q '^1 check(s) failed' ci/certs/preflight.log

# Loading the served places, with the runbook's commands. Made-up places, in the throwaway database only.
cat > ci/certs/served-places.csv <<'CSV'
level,code,parent_code,name_en,name_hi,status,sort_order
STATE,EX-ST,,Example State,उदाहरण राज्य,ACTIVE,
DISTRICT,EX-DI,EX-ST,Example District,उदाहरण जिला,ACTIVE,
TALUKA,EX-TA,EX-DI,Example Taluka,उदाहरण तहसील,ACTIVE,
VILLAGE_CITY,EX-VI,EX-TA,Example Town,उदाहरण नगर,ACTIVE,
PIN_CODE,999999,EX-VI,Example PIN,उदाहरण पिन,ACTIVE,
CSV
dc cp ci/certs/served-places.csv api:/tmp/served-places.csv
places() { dc exec -T api node apps/api/scripts/import-geography.js --file /tmp/served-places.csv --operator 'CI Owner' "$@" </dev/null; }
places
places --yes
echo 'served places: loaded'

# The backup the runbook tells the owner to run, and the way back, on the production images.
openssl rand -base64 32 > backup.passphrase
dc exec -T api sh -c 'mkdir -p /data/assets/assets && echo "smoke test file" > /data/assets/assets/smoke.txt'
KPF_BACKUP_DIR="$PWD/ci/certs/backups" ./backup.sh
mkdir -p ci/certs/restore
gpg --batch --quiet --pinentry-mode loopback --passphrase-file backup.passphrase --decrypt ci/certs/backups/kpf-*.tar.gz.gpg |
  tar xzf - -C ci/certs/restore
rm -f backup.passphrase
[ "$(tar xzf ci/certs/restore/assets.tar.gz -O ./assets/smoke.txt)" = 'smoke test file' ]
echo 'uploaded files: in the backup'
# step 4 of the runbook's restore, into the file store after the file has gone
dc exec -T api rm /data/assets/assets/smoke.txt
dc run --rm --no-deps -T --entrypoint tar migrate xzf - -C /data/assets < ci/certs/restore/assets.tar.gz
[ "$(dc exec -T api cat /data/assets/assets/smoke.txt)" = 'smoke test file' ]
echo 'uploaded files: restored from the backup'
dc run --rm --no-deps -T -e MONGODB_DB=kpf_restored -v "$PWD/ci/certs/restore:/restore:ro" --user "$(id -u):$(id -g)" migrate \
  node apps/api/scripts/restore-database.js --from /restore/database --yes </dev/null | tee ci/certs/restore.log
grep -q '^restored into the database kpf_restored' ci/certs/restore.log
echo 'database: restored from the backup'

# set by the CI build: attack-scan the stack while it is still up
if [ "${KPF_DAST:-}" = 1 ]; then ci/dast.sh; fi
