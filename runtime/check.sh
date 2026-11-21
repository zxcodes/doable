#!/usr/bin/env bash
set -euo pipefail

# The socket retry and bridge frame pump must await sequentially for backpressure and ordering.
./node_modules/.bin/oxlint --config runtime/oxlint.json --disable-nested-config --deny-warnings runtime
for file in runtime/*.mjs runtime/template/*.mjs; do
  node --check "$file"
done
for file in runtime/*.sh; do
  bash -n "$file"
done
# Pre-commit exports the parent index; fixture repositories must use their own.
while IFS= read -r name; do
  unset "$name"
done < <(git rev-parse --local-env-vars)
node --test runtime/*.test.mjs
