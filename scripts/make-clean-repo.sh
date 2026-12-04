#!/usr/bin/env bash
# Exports the CURRENT tree (tracked files plus new non-ignored files) into a brand new git repository with a single commit, so no earlier history travels with it.
# Does not touch this repo's history. Usage: scripts/make-clean-repo.sh <target-dir>
# Author and committer come from GIT_AUTHOR_NAME / GIT_AUTHOR_EMAIL (default: gowe hanter).
set -euo pipefail
TARGET="${1:?usage: make-clean-repo.sh <target-dir>}"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
NAME="${GIT_AUTHOR_NAME:-gowe hanter}"; EMAIL="${GIT_AUTHOR_EMAIL:-246204126+goat-dev8@users.noreply.github.com}"
if [ -e "$TARGET" ] && [ -n "$(ls -A "$TARGET" 2>/dev/null)" ]; then echo "target must be empty or absent" >&2; exit 1; fi
mkdir -p "$TARGET"
# tracked-or-new files that are not git-ignored (so .env, *.private.*, data/ keys never travel); deleted tracked files are skipped
( cd "$SRC" && git ls-files -co --exclude-standard -z | while IFS= read -r -d '' f; do [ -f "$f" ] && printf '%s\0' "$f"; done | xargs -0 -I{} cp --parents "{}" "$TARGET" )
# refuse by file NAME first: secret-looking files must never be exported
BAD=$(cd "$TARGET" && find . -path ./node_modules -prune -o -type f \( -name '*.private.*' -o -name '.env*' -o -name '*.pem' -o -name '*.key' -o -path './data/*' -o -path './lab/*' \) -print || true)
if [ -n "$BAD" ]; then echo "refusing: secret-looking files in the export:" >&2; echo "$BAD" >&2; exit 1; fi
# then by content
if grep -rIlE "13220|Pay[O]nce|BEGIN [A-Z ]*PRIVATE KEY|ghp_[A-Za-z0-9]{20}|github_pat_" "$TARGET" --exclude-dir=node_modules --exclude=make-clean-repo.sh --exclude=secret-scan.ts >/dev/null; then
  echo "refusing: forbidden strings found in the export" >&2; exit 1
fi
cd "$TARGET"
git init -q -b main
git -c user.name="$NAME" -c user.email="$EMAIL" add -A
GIT_AUTHOR_NAME="$NAME" GIT_AUTHOR_EMAIL="$EMAIL" GIT_COMMITTER_NAME="$NAME" GIT_COMMITTER_EMAIL="$EMAIL" git -c commit.gpgsign=false commit -q -m "QHands: initial tree" -m "Fresh history exported from a working repository."
echo "clean repo at $TARGET ($(git rev-parse --short HEAD))"
