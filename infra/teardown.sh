#!/usr/bin/env bash
set -euo pipefail

infra_dir=$(dirname "$0")
if [[ $# != 1 || $1 != --yes ]]; then
  echo 'Usage: infra/teardown.sh --yes (deletes the Doable web URL, function, role, and logs)' >&2
  exit 2
fi
"$infra_dir/web/teardown.sh" --yes
