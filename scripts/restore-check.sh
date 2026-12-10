#!/usr/bin/env bash
# Restore drill: prove the latest off-site backup restores, without touching
# the running database. Run monthly from cron (docs/operations.md §4).
#
#   scripts/restore-check.sh
#
# 1. Fetches the newest dump from ${BACKUP_REMOTE}daily/ (rclone).
# 2. Restores it into a throwaway Postgres container (the production image).
# 3. Checks the restored database holds users, editions, passages and the
#    migrations, and that a sample of library files exists off-site.
# 4. On failure, and if ALERT_URL is set in deploy/.env, posts a message there
#    (an ntfy.sh topic or any webhook that takes a plain-text POST).
#
# The container and the downloaded dump are removed afterwards either way.
set -euo pipefail

cd "$(dirname "$0")/.."
set -a; [ -f deploy/.env ] && . deploy/.env; set +a
: "${BACKUP_REMOTE:?BACKUP_REMOTE is not set (deploy/.env)}"
remote=${BACKUP_REMOTE%/}
case "$remote" in *:) ;; *) remote="$remote/" ;; esac
IMAGE=${RESTORE_CHECK_IMAGE:-pgvector/pgvector:pg16}
name="rlw-restore-check-$$"
tmp=$(mktemp -d)

alert() {
  echo "restore check FAILED: $1" >&2
  if [ -n "${ALERT_URL:-}" ]; then
    curl -fsS -m 20 -H "Title: Scroll & Quill backup check failed" -d "$1" "$ALERT_URL" > /dev/null || true
  fi
  exit 1
}
cleanup() {
  docker rm -f "$name" > /dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
trap 'alert "the check stopped at line $LINENO"' ERR

latest=$(rclone lsf --files-only "${remote}daily/" | grep '^rlw-.*\.dump$' | sort | tail -n 1)
[ -n "$latest" ] || alert "no dump found in ${remote}daily/"
rclone copy "${remote}daily/$latest" "$tmp/"
echo "fetched $latest ($(du -h "$tmp/$latest" | cut -f1))"

# The dump's date: a backup older than two days means the nightly job stopped.
stamp=${latest#rlw-}; stamp=${stamp%%T*}
age_days=$(( ( $(date -u +%s) - $(date -u -d "$stamp" +%s) ) / 86400 ))
[ "$age_days" -le 2 ] || alert "the newest backup ($latest) is $age_days days old"

docker run -d --name "$name" -e POSTGRES_PASSWORD=check -e POSTGRES_DB=rlw "$IMAGE" > /dev/null
for _ in $(seq 1 60); do
  docker exec "$name" pg_isready -U postgres -d rlw > /dev/null 2>&1 && break
  sleep 1
done
# The roles the dump's grants name.
docker exec "$name" psql -q -U postgres -d rlw -c "create role rlw_app; create role rlw_owner;" > /dev/null
docker exec -i "$name" pg_restore -U postgres -d rlw --no-owner --exit-on-error < "$tmp/$latest" \
  || alert "pg_restore failed on $latest"

count() {
  docker exec "$name" psql -U postgres -d rlw -Atc "$1"
}
users=$(count "select count(*) from core.app_user")
editions=$(count "select count(*) from library.edition")
passages=$(count "select count(*) from library.passage")
migrations=$(count "select count(*) from public.schema_migration")
documents=$(count "select count(*) from writing.document")
echo "restored: $users users, $editions editions, $passages passages, $documents documents, $migrations migrations"
[ "$users" -gt 0 ] || alert "$latest restored with no users"
[ "$editions" -gt 0 ] && [ "$passages" -gt 0 ] || alert "$latest restored with no library"
[ "$migrations" -gt 0 ] || alert "$latest restored without its migrations table"

# Library files: every stored original the database names should be off-site.
# A sample keeps this quick; the nightly copy is incremental and never deletes.
missing=0
for key in $(count "select storage_key from library.source_file order by random() limit 20" 2>/dev/null || true); do
  rclone lsf "${remote}files/$key" > /dev/null 2>&1 || { echo "missing off-site: $key"; missing=$((missing + 1)); }
done
[ "$missing" -eq 0 ] || alert "$missing of 20 sampled library files are not in ${remote}files/"

echo "restore check passed: $latest"
