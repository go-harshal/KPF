#!/usr/bin/env bash
# Attack-scans the running CI stack with OWASP ZAP (PRD 21.3). Called by smoke.sh, from deploy/, while the throwaway stack is up.
# Three scans: the web pages are crawled and checked as a stranger (nothing is attacked); every operation in the API contract is called
# and attacked as a stranger; then again with a throwaway Super Admin signed in. Malformed requests are then sent to every operation as
# that Super Admin and as a throwaway approved customer. Any request the API answers with a server error (500) also fails the build.
# It is not a penetration test: the signed-in web pages and multi-step misuse are not tried.
set -euo pipefail

work=$PWD/ci/certs/zap
mkdir -p "$work"
chmod 777 "$work" # the scanner runs as its own user
node -e '
  const fs = require("fs");
  const spec = JSON.parse(fs.readFileSync("../03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.1.json", "utf8"));
  spec.servers = [{ url: process.argv[1] + "/api/v1" }];
  fs.writeFileSync(process.argv[2], JSON.stringify(spec));
  // signed in: without the operations that would end or replace the session in use
  for (const path of Object.keys(spec.paths)) if (path.startsWith("/auth/") || path.startsWith("/me/sessions")) delete spec.paths[path];
  fs.writeFileSync(process.argv[3], JSON.stringify(spec));
' https://kpf.test:18443 "$work/openapi.json" "$work/openapi-signed-in.json"

auth=() # extra docker arguments, set for the signed-in scan
zap() {
  local rc=0
  docker run --rm --network host --add-host kpf.test:127.0.0.1 -v "$work:/zap/wrk:rw" "${auth[@]}" ghcr.io/zaproxy/zaproxy:stable "$@" || rc=$?
  # 0 to 2 say what was found, which zap-report.mjs judges; anything else means the scan itself did not run
  [ "$rc" -le 2 ] || { echo "the scanner failed (exit $rc)" >&2; exit 1; }
}
zap zap-baseline.py -t https://kpf.test:18443 -J web.json -I
zap zap-api-scan.py -t /zap/wrk/openapi.json -f openapi -J api.json -I -z '-config scanner.maxScanDurationInMins=10'


setup=$(docker compose exec -T api node apps/api/scripts/create-bootstrap-claim.js --email scan@kpf.test --name 'Attack Scan' </dev/null |
  sed -n 's/^Setup token.*: //p')
token=$(docker compose exec -T -e DAST_EMAIL=scan@kpf.test -e DAST_SETUP_TOKEN="$setup" api node --input-type=module - <ci/dast-session.mjs)
still_signed_in() {
  docker compose exec -T -e TOKEN="$token" api node -e \
    'fetch("http://127.0.0.1:3000/api/v1/admin/users",{headers:{authorization:"Bearer "+process.env.TOKEN}}).then(r=>process.exit(r.ok?0:1))' </dev/null
}
still_signed_in
auth=(-e "ZAP_AUTH_HEADER_VALUE=Bearer $token")
zap zap-api-scan.py -t /zap/wrk/openapi-signed-in.json -f openapi -J signed-in.json -I -z '-config scanner.maxScanDurationInMins=10'
# then requests built to be wrong, field by field; what matters is in the API log, read below
docker compose exec -T -e TOKEN="$token" api node --input-type=module - <ci/dast-fuzz.mjs
docker compose exec -T -e ONLY='^/auth/' api node --input-type=module - <ci/dast-fuzz.mjs # the sign-up and sign-in operations, as a stranger
still_signed_in || { echo 'the scan lost its sign-in part of the way through' >&2; exit 1; }
customer=$(docker compose exec -T api node --input-type=module - <ci/dast-customer.mjs)
docker compose exec -T -e TOKEN="$customer" api node --input-type=module - <ci/dast-fuzz.mjs # the same requests as a customer

failed=0
node ci/zap-report.mjs "$work/web.json" "$work/api.json" "$work/signed-in.json" || failed=1
docker compose logs --no-log-prefix --no-color api | node ci/api-log-check.mjs || failed=1
exit "$failed"
