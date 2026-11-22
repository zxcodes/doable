#!/usr/bin/env bash
set -euo pipefail

# The socket retry and bridge frame pump must await sequentially for backpressure and ordering.
./node_modules/.bin/oxlint --config runtime/oxlint.json --disable-nested-config --deny-warnings runtime
for file in runtime/*.mjs runtime/template/*.mjs; do
  node --check "$file"
done
bash -n runtime/check.sh
# Pre-commit exports the parent index; fixture repositories must use their own.
while IFS= read -r name; do
  unset "$name"
done < <(git rev-parse --local-env-vars)
# The preview gateway (infra/demo) runs inside the web image; its tests need only Node.
node --test runtime/*.test.mjs infra/demo/*.test.mjs
