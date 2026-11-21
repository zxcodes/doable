#!/usr/bin/env bash
set -euo pipefail

[[ $# == 2 && $2 == *.zip ]] || { echo 'Usage: bash infra/web/package.sh NITRO_OUTPUT ARCHIVE.zip' >&2; exit 1; }
web_dir=$(cd "$(dirname "$0")" && pwd)
output=$(cd "$1" && pwd -P)
destination_dir=$(cd "$(dirname "$2")" && pwd -P)
destination=$destination_dir/$(basename "$2")
[[ $destination != "$output/"* && ! -d $destination ]] || {
  echo 'Choose a ZIP file path outside the Nitro output directory' >&2
  exit 1
}
[[ $(jq -er .preset "$output/nitro.json") == node-server && -f $output/server/index.mjs && -d $output/public ]] || {
  echo 'Expected a standalone Nitro node-server build' >&2
  exit 1
}

scratch=$(mktemp -d "$destination_dir/.doable-web.XXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
archive=$scratch/web.zip
install -m 755 "$web_dir/lambda/run.sh" "$scratch/run.sh"
zip -q -j "$archive" "$scratch/run.sh"
(cd "$output" && zip -q -r "$archive" server public nitro.json)
mv -f -- "$archive" "$destination"
shasum -a 256 "$destination"
