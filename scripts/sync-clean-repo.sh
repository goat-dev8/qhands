#!/usr/bin/env bash
# Copies the CURRENT tree (tracked and new, non-ignored files) into an existing clean clone (made by make-clean-repo.sh) and removes files that no longer exist,
# so the clone's next commit is a plain, reviewable diff. Does not commit. Usage: scripts/sync-clean-repo.sh <clone-dir>
set -euo pipefail
TARGET="${1:?usage: sync-clean-repo.sh <clone-dir>}"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
[ -d "$TARGET/.git" ] || { echo "target is not a git clone" >&2; exit 1; }
LIST="$(mktemp)"; trap 'rm -f "$LIST"' EXIT
( cd "$SRC" && git ls-files -co --exclude-standard -z | while IFS= read -r -d '' f; do [ -f "$f" ] && printf '%s\0' "$f"; done ) > "$LIST"
# remove clone files that are gone from the source (never touches .git)
( cd "$TARGET" && git ls-files -z ) | while IFS= read -r -d '' f; do
  if ! grep -qzxF -- "$f" "$LIST"; then rm -f "$TARGET/$f"; fi
done
xargs -0 -a "$LIST" -I{} cp --parents "{}" "$TARGET" 2>/dev/null || ( cd "$SRC" && xargs -0 -I{} cp --parents "{}" "$TARGET" < "$LIST" )
BAD=$(cd "$TARGET" && find . -path ./node_modules -prune -o -path ./.git -prune -o -type f \( -name '*.private.*' -o -name '.env*' -o -name '*.pem' -o -name '*.key' -o -path './data/*' -o -path './lab/*' \) -print || true)
if [ -n "$BAD" ]; then echo "refusing: secret-looking files in the clone:" >&2; echo "$BAD" >&2; exit 1; fi
echo "synced into $TARGET"
