#!/usr/bin/env bash
# Runs a site image the way the infrastructure repository does (uid 101, read-only root, writable
# /tmp and nginx cache) and audits it with audit.mjs: axe, links, page weight, Lighthouse and
# screenshots (README.md here).
#
#   scripts/quality/run-image.sh <image> <site> [host port] [audit.mjs options]
#
# This file is a copy: change it in the shared packages' repository (shared/), whose tools/repos.py keeps every copy the same.
# Needs `npm ci --prefix scripts/quality` first, and Chrome ($CHROME, else the usual places).
# The report goes to quality-report/<site>/ unless the options name another --out.
set -euo pipefail

image=${1:?usage: run-image.sh <image> <site> [host port] [audit options]}
site=${2:?usage: run-image.sh <image> <site> [host port] [audit options]}
port=${3:-18090}
shift $(($# < 3 ? $# : 3))
name="quality-${site}-$$"

docker run -d --name "$name" -p "127.0.0.1:${port}:8080" --read-only \
  --tmpfs /tmp --tmpfs /var/cache/nginx "$image" >/dev/null
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT

for _ in $(seq 1 30); do
  curl -fsS "http://127.0.0.1:${port}/health" >/dev/null 2>&1 && break
  sleep 1
done

node "$(dirname "$0")/audit.mjs" --site "$site" --base "http://127.0.0.1:${port}" "$@"
