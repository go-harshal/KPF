#!/usr/bin/env bash
# Once, after the first start: loads the served places and prints the one-time setup code of the Super Admin.
#
#   deploy/first-admin.sh your-email-address "Your Name"
#
# It refuses once a Super Admin exists, before touching the places.
set -euo pipefail
cd "$(dirname "$0")"
[ $# = 2 ] || { echo 'usage: ./first-admin.sh your-email-address "Your Name"' >&2; exit 2; }

claim=$(docker compose exec -T api node apps/api/scripts/create-bootstrap-claim.js --email "$1" --name "$2" </dev/null)
docker compose exec -T api node apps/api/scripts/import-geography.js --file /app/data/geography/geo-master.csv --operator "$2" --yes </dev/null
printf '\n%s\n' "$claim"
domain=$(grep -m1 '^KPF_DOMAIN=' .env | cut -d= -f2-)
echo "Open https://$domain/setup and enter the code."
