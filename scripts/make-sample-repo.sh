#!/usr/bin/env bash
# Usage: make-sample-repo.sh <dir>  -- creates a throwaway git repo with the sample speckit feature.
set -euo pipefail
dir=${1:?usage: make-sample-repo.sh <dir>}
if [ -d "$dir" ] && [ -n "$(ls -A "$dir")" ]; then
  echo "refusing: $dir exists and is not empty" >&2; exit 1
fi
src=$(cd "$(dirname "$0")/../tests/fixtures/sample-001" && pwd)
src2=$(cd "$(dirname "$0")/../tests/fixtures/sample-002-impossible" && pwd)
mkdir -p "$dir"
cd "$dir"
git init -q -b main
git config user.name "Factory Sample"
git config user.email "sample@example.invalid"
mkdir -p specs/001-sample
cp -r "$src"/. specs/001-sample/
mkdir -p specs/002-word-count
cp "$src2"/spec.md "$src2"/plan.md "$src2"/tasks.md specs/002-word-count/
printf '# Sample repo\n' > README.md
printf '# Agent instructions\n\n- Keep changes small and tested.\n- Use `node:test` for tests.\n' > AGENTS.md
git add -A
git commit -q -m "Initial commit: sample feature specs"
echo "$PWD"
