#!/usr/bin/env bash
# One encrypted backup of the database and the uploaded files, in one file (PRD 21.2, 24.3; D-0322). Run on the server, from
# anywhere, by hand or from cron (RUNBOOK.md, "Backups").
#
#   deploy/backup.sh
#
# Needs deploy/backup.passphrase: keep a second copy of it away from the server, or the backups cannot be opened.
#   KPF_BACKUP_DIR        where the files go (default deploy/backups)
#   KPF_BACKUP_KEEP_DAYS  older backup files in that folder are removed (default 30)
set -euo pipefail
cd "$(dirname "$0")"
umask 077

passphrase=$PWD/backup.passphrase
dir=${KPF_BACKUP_DIR:-$PWD/backups}
keep=${KPF_BACKUP_KEEP_DAYS:-30}

[ -s "$passphrase" ] || { echo "no passphrase: create $passphrase first (RUNBOOK.md, \"Backups\")" >&2; exit 1; }
case $keep in '' | *[!0-9]* | 0) echo 'KPF_BACKUP_KEEP_DAYS must be a whole number of days, 1 or more' >&2; exit 1 ;; esac

mkdir -p "$dir"
dir=$(cd "$dir" && pwd)
work=$(mktemp -d "$dir/.work-XXXXXX")
trap 'rm -rf "$work"' EXIT
name=kpf-$(date +%F-%H%M%S).tar.gz.gpg

# The database first: a file is stored before the record that names it, so every file a copied record names is in the copy.
docker compose run --rm --no-deps -T --user "$(id -u):$(id -g)" -v "$work:/backups" api \
  node apps/api/scripts/backup-database.js --out /backups/database </dev/null
# Read by the application's own user, which owns the files, and written out here. "tmp" holds only half-written uploads.
# tar ends with 1 when a file went away while it was read, which a clean-up job can do; anything else is a failure.
docker compose run --rm --no-deps -T --entrypoint tar api czf - --exclude=./tmp -C /data/assets . </dev/null >"$work/assets.tar.gz" ||
  { code=$?; [ "$code" = 1 ] || exit "$code"; echo 'note: a file changed while the uploads were copied' >&2; }
gzip -t "$work/assets.tar.gz"

tar czf - -C "$work" database assets.tar.gz |
  gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$passphrase" --symmetric --cipher-algo AES256 \
    --output "$work/$name"
mv "$work/$name" "$dir/$name"
echo "backup written: $dir/$name"

# only after a new one exists
find "$dir" -maxdepth 1 -type f -name 'kpf-*.tar.gz.gpg' -mtime "+$keep" -print -delete
