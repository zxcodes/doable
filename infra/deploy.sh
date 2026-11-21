#!/usr/bin/env bash
set -euo pipefail

infra_dir=$(dirname "$0")
"$infra_dir/web/deploy.sh"
