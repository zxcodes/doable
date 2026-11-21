#!/usr/bin/env bash
set -euo pipefail

./node_modules/.bin/oxlint --config runtime/oxlint.json --disable-nested-config --deny-warnings runtime
for file in runtime/*.mjs runtime/template/*.mjs; do
  node --check "$file"
done
for file in runtime/*.sh; do
  bash -n "$file"
done
