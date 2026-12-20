#!/usr/bin/env bash
set -euo pipefail
umask 077

root="$HOME/.github-trending-backups"
mkdir -p "$root"
directory="$(mktemp -d "$root/backup-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")"
backup="$directory/github-trending.sql"
tables=(snapshots notification_runs digest_editions sync_runs summary_cache model_usage)

if [[ "${1:-}" == "--before-upgrade" ]]; then
  tables=(snapshots notification_runs sync_runs summary_cache)
elif [[ $# -ne 0 ]]; then
  printf 'Usage: npm run backup:d1 [-- --before-upgrade]\n' >&2
  exit 2
fi

if ! npx --no-install wrangler d1 export github-trending --remote -y --output "$backup" --table "${tables[@]}" >/dev/null 2>&1; then
  printf 'Production export failed; no restore attempted. Check Wrangler authorization and table availability.\n' >&2
  exit 1
fi
test -s "$backup"
if ! npx --no-install wrangler d1 execute github-trending --local --persist-to "$directory/restore" --file "$backup" --yes >/dev/null 2>&1; then
  printf 'Isolated restore failed; SQL backup retained at %s\n' "$backup" >&2
  exit 1
fi
npx --no-install tsx scripts/verify-d1-restore.ts "$directory/restore"
printf 'Backup saved: %s\nIsolated D1 restore: %s\n' "$backup" "$directory/restore"
