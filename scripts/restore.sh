#!/usr/bin/env bash
# Restore a dump made by backup.sh into the running database, replacing its contents.
#
#   scripts/restore.sh path/to/rlw-....dump
#   scripts/restore.sh b2crypt:library/daily/rlw-....dump     (fetched with rclone first)
#
# Stop the API first (docker compose -f deploy/compose.yaml stop api) so nothing
# writes during the restore, and start it again afterwards.
set -euo pipefail

cd "$(dirname "$0")/.."
src=${1:?usage: scripts/restore.sh <dump file or rclone path>}
RESTORE_CMD=${RESTORE_CMD:-docker compose -f deploy/compose.yaml exec -T db pg_restore -U rlw_owner -d rlw}

if [ ! -f "$src" ]; then
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  rclone copy "$src" "$tmp/"
  src="$tmp/$(basename "$src")"
fi

read -r -p "Replace the current database with $(basename "$src")? Type 'restore' to continue: " answer
[ "$answer" = "restore" ] || { echo "cancelled"; exit 1; }

$RESTORE_CMD --clean --if-exists --no-owner --single-transaction --exit-on-error < "$src"
echo "restored $(basename "$src"). Start the API again if you stopped it."
