#!/usr/bin/env bash
# Copies the newest weekly database backup to this computer (a home server). It only reaches out to GitHub,
# so no ports need opening at home. Run it daily from cron, e.g.:  15 6 * * *  /path/pull-backup.sh
# Needs: curl, unzip, jq, and a fine-grained GitHub token with read-only "Actions" access to this one repository,
# saved in ~/.cruzy-backup-token (chmod 600). Backups stay encrypted; to open one:
#   gpg -d cruzy-db-YYYY-MM-DD.dump.gpg > cruzy.dump   (asks for BACKUP_PASSPHRASE), then pg_restore.
set -euo pipefail
REPO=skylark18756333/Seshhon
DEST=${CRUZY_BACKUP_DIR:-$HOME/cruzy-backups}
KEEP=${CRUZY_BACKUP_KEEP:-1}    # keep only the newest weekly file: the privacy policy promises backups expire within 7 days
TOKEN=$(cat "$HOME/.cruzy-backup-token")
api() { curl -fsSL -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" "$@"; }
mkdir -p "$DEST"; chmod 700 "$DEST"
read -r id name < <(api "https://api.github.com/repos/$REPO/actions/artifacts?per_page=50" \
  | jq -r '[.artifacts[] | select(.name | startswith("cruzy-db-")) | select(.expired | not)] | sort_by(.created_at) | last | "\(.id) \(.name)"')
[ -n "${id:-}" ] && [ "$id" != "null" ] || { echo "No backup found."; exit 1; }
[ -f "$DEST/$name" ] && { echo "Already have $name."; exit 0; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
api -o "$tmp/a.zip" "https://api.github.com/repos/$REPO/actions/artifacts/$id/zip"
unzip -q "$tmp/a.zip" -d "$tmp"
for f in "$tmp"/*.gpg; do mv "$f" "$DEST/"; chmod 600 "$DEST/$(basename "$f")"; echo "Saved $DEST/$(basename "$f")"; done
ls -1t "$DEST"/cruzy-db-*.dump.gpg | tail -n +$((KEEP + 1)) | xargs -r rm -f
ls -1t "$DEST"/cruzy-photos-*.tar.gpg 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
