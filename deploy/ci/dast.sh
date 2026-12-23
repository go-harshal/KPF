#!/usr/bin/env bash
# Attack-scans the running CI stack with OWASP ZAP (PRD 21.3). Called by smoke.sh, from deploy/, while the throwaway stack is up.
# Two scans, both as a stranger with no account: the web pages are crawled and checked (nothing is attacked), and every operation in
# the API contract is called and attacked. It is not a penetration test: nothing behind a sign-in is reached.
set -euo pipefail

work=$PWD/ci/certs/zap
mkdir -p "$work"
chmod 777 "$work" # the scanner runs as its own user
node -e '
  const fs = require("fs");
  const spec = JSON.parse(fs.readFileSync("../03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.1.json", "utf8"));
  spec.servers = [{ url: process.argv[1] + "/api/v1" }];
  fs.writeFileSync(process.argv[2], JSON.stringify(spec));
' https://kpf.test:18443 "$work/openapi.json"

zap() {
  local rc=0
  docker run --rm --network host --add-host kpf.test:127.0.0.1 -v "$work:/zap/wrk:rw" ghcr.io/zaproxy/zaproxy:stable "$@" || rc=$?
  # 0 to 2 say what was found, which zap-report.mjs judges; anything else means the scan itself did not run
  [ "$rc" -le 2 ] || { echo "the scanner failed (exit $rc)" >&2; exit 1; }
}
zap zap-baseline.py -t https://kpf.test:18443 -J web.json -I
zap zap-api-scan.py -t /zap/wrk/openapi.json -f openapi -J api.json -I -z '-config scanner.maxScanDurationInMins=10'

node ci/zap-report.mjs "$work/web.json" "$work/api.json"
