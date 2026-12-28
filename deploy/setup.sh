#!/usr/bin/env bash
# First start and every update, run on the server from anywhere.
#
#   deploy/setup.sh                             the first time: writes deploy/.env and backup.passphrase, then stops
#   deploy/setup.sh [--test-mail you@address]   after .env is filled in, and after every "git pull": build, check, start
#
# It prints no password or secret. Running it again changes nothing that is already in place.
set -euo pipefail
cd "$(dirname "$0")"
umask 077

if [ ! -f .env ]; then
  # the two secrets are written by the shell itself, so that they appear in no process list
  while IFS= read -r line || [ -n "$line" ]; do
    case $line in
      SESSION_HMAC_SECRET=) printf '%s%s\n' "$line" "$(openssl rand -base64 48 | tr -d '\n')" ;;
      MFA_SECRET_ENCRYPTION_KEY=) printf '%s%s\n' "$line" "$(openssl rand -base64 32)" ;;
      *) printf '%s\n' "$line" ;;
    esac
  done <env.production.example >.env
  chmod 600 .env
  [ -f backup.passphrase ] || openssl rand -base64 32 >backup.passphrase
  cat <<TEXT
Written: $PWD/.env (the two secrets are already filled in) and backup.passphrase.

1. Fill in these lines of .env (nano .env): MONGODB_URI, EMAIL_FROM_ADDRESS, SMTP_HOST, SMTP_USER, SMTP_PASSWORD.
   Online payment, push messages and the contact address can be filled in later.
2. Copy .env and backup.passphrase into your password manager.
3. Run:  ./setup.sh --test-mail your-email-address
TEXT
  exit 0
fi

mail=()
if [ $# -gt 0 ]; then
  [ "$1" = --test-mail ] && [ $# = 2 ] || { echo 'usage: ./setup.sh [--test-mail your-email-address]' >&2; exit 2; }
  mail=(--send-to "$2")
fi

docker compose build
echo 'Checking the settings, the database and the e-mail login...'
docker compose run --rm --no-deps -T api node apps/api/scripts/preflight.js --before-start "${mail[@]}" </dev/null ||
  { echo 'Nothing was started. Fix the lines that say FAIL (nano .env) and run this again.' >&2; exit 1; }
docker compose up -d --wait --wait-timeout 600
docker compose ps
echo 'Running. On the very first start, create your account now:  ./first-admin.sh your-email-address "Your Name"'
