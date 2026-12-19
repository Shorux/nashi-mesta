#!/bin/sh
# Выкладка: версия файлам → коммит → push → ждём сборку GitHub Pages.
# scripts/deploy.sh "что сделано"
set -e
cd "$(dirname "$0")/.."
git pull --no-rebase -q
node scripts/stamp.mjs
git add -A
git commit -qm "$1

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git push -q
c=$(git rev-parse --short HEAD)
for i in $(seq 1 30); do
  s=$(gh api repos/Shorux/nashi-mesta/pages/builds/latest --jq '.status+" "+.commit[0:7]')
  [ "$s" = "built $c" ] && break
  sleep 10
done
echo "$s"
