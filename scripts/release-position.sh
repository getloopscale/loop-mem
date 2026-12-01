#!/bin/sh
# Print where a commit sits relative to main: identical, behind, ahead or diverged.
#
# The release guards in publish.yml and publish-npm.yml read this answer. It uses plain git so
# the same guard runs on GitHub Actions and on the company forge's runner, which has neither
# `gh` nor a GitHub API to call. The caller needs the history of both refs (fetch-depth: 0).
#
#   identical -> the commit is the head of main
#   behind    -> the commit is an ancestor of main; main moved on
#   ahead     -> the commit has commits main does not have
#   diverged  -> each side has commits the other does not
set -eu

if [ "$#" -ne 2 ]; then
  echo "usage: release-position.sh <commit-sha> <main-ref>" >&2
  exit 2
fi

sha="$(git rev-parse --verify --quiet "$1^{commit}")" || {
  echo "release-position: commit '$1' does not resolve in this repository" >&2
  exit 1
}
main="$(git rev-parse --verify --quiet "$2^{commit}")" || {
  echo "release-position: ref '$2' does not resolve; fetch it with the full history first" >&2
  exit 1
}

if [ "$sha" = "$main" ]; then
  echo identical
elif git merge-base --is-ancestor "$sha" "$main"; then
  echo behind
elif git merge-base --is-ancestor "$main" "$sha"; then
  echo ahead
else
  echo diverged
fi
