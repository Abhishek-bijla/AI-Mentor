#!/bin/sh
# Save a rollback point of the working tree without touching the branch, the index or any file.
# Usage: sh scripts/checkpoint.sh <name> "<message>"     Restore: git restore --source=refs/backup/<name> --worktree -- .
set -e
cd "$(dirname "$0")/.."
index=$(mktemp -u)
who=$(git log -1 --format=%an); mail=$(git log -1 --format=%ae)
GIT_INDEX_FILE="$index" git read-tree HEAD
GIT_INDEX_FILE="$index" git add -A 2>/dev/null
tree=$(GIT_INDEX_FILE="$index" git write-tree)
rm -f "$index"
commit=$(printf '%s\n' "$2" | GIT_AUTHOR_NAME="$who" GIT_AUTHOR_EMAIL="$mail" GIT_COMMITTER_NAME="$who" GIT_COMMITTER_EMAIL="$mail" git commit-tree "$tree" -p HEAD)
git update-ref "refs/backup/$1" "$commit"
git log -1 --format='saved %h %s' "refs/backup/$1"
