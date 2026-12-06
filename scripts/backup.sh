#!/usr/bin/env bash
# Nightly database backup: dump, check the dump is readable, copy it off-site.
#
#   scripts/backup.sh            (from the repository root on the server; run by cron)
#
# Off-site copies go to $BACKUP_REMOTE (an rclone remote, e.g. "b2crypt:library"),
# read from deploy/.env. Use an rclone *crypt* remote: the dump holds your writing.
# Retention: daily copies for 30 days, monthly copies (1st of the month) for a year,
# and the last 7 dumps on the server itself.
set -euo pipefail

cd "$(dirname "$0")/.."
set -a; [ -f deploy/.env ] && . deploy/.env; set +a
: "${BACKUP_REMOTE:?BACKUP_REMOTE is not set (deploy/.env)}"
# "b2crypt:" and "b2crypt:library/" both work.
remote=${BACKUP_REMOTE%/}
case "$remote" in *:) ;; *) remote="$remote/" ;; esac

LOCAL_DIR=${BACKUP_DIR:-/var/backups/rlw}
DUMP_CMD=${DUMP_CMD:-docker compose -f deploy/compose.yaml exec -T db pg_dump -U rlw_owner -d rlw}
RESTORE_LIST_CMD=${RESTORE_LIST_CMD:-docker compose -f deploy/compose.yaml exec -T db pg_restore --list}

mkdir -p "$LOCAL_DIR"
stamp=$(date -u +%Y-%m-%dT%H%MZ)
file="$LOCAL_DIR/rlw-$stamp.dump"

$DUMP_CMD --format=custom --no-owner > "$file.partial"
# A dump that pg_restore cannot list is not a backup.
$RESTORE_LIST_CMD < "$file.partial" > /dev/null
mv "$file.partial" "$file"
echo "dumped $(du -h "$file" | cut -f1) to $file"

rclone copy "$file" "${remote}daily/"
if [ "$(date -u +%d)" = "01" ]; then
  rclone copy "$file" "${remote}monthly/"
fi
rclone delete --min-age 31d "${remote}daily/"
rclone delete --min-age 366d "${remote}monthly/"

ls -1t "$LOCAL_DIR"/rlw-*.dump | tail -n +8 | xargs -r rm --
echo "backup complete: ${remote}daily/$(basename "$file")"

# Library files (imported originals, terms snapshots, later uploads) are
# content-addressed and never change, so an incremental copy is enough and
# nothing is ever deleted off-site.
FILES_DIR=${FILES_DIR:-$(docker volume inspect --format '{{ .Mountpoint }}' rlw_library_files 2>/dev/null || true)}
if [ -n "$FILES_DIR" ] && [ -d "$FILES_DIR" ]; then
  rclone copy --immutable "$FILES_DIR" "${remote}files/"
  echo "library files copied to ${remote}files/"
fi
