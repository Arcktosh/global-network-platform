#!/usr/bin/env bash
# Single host, HTTPS reverse proxy, external PostgreSQL. Schedule a maintenance window.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
umask 077
exec 9>deploy/.release.lock
flock -n 9 || { echo 'A release is already running' >&2; exit 1; }
for name in web migrate operations monitor mail; do
  file="deploy/$name.env"
  [[ -f "$file" && ! -L "$file" && $(stat -c %a "$file") =~ ^[46]00$ ]] ||
    { echo "Missing or unsafe $file (use mode 600 or 400)" >&2; exit 1; }
done
export GNP_IMAGE_TAG="candidate-$(date -u +%Y%m%d%H%M%S)-$$"
compose() { docker compose -f compose.yml --profile jobs "$@"; }
compose config --quiet
compose build web
if [[ ${1:-} == --build-only ]]; then echo "Built gnp-platform:$GNP_IMAGE_TAG"; exit 0; fi
[[ $# == 0 ]] || { echo 'Usage: bash scripts/release.sh [--build-only]' >&2; exit 1; }
compose run --rm --no-deps migrate node dist/src/release-db.js
for service in web operations monitor; do
  compose run --rm --no-deps "$service" node dist/src/deployment-check.js "$service"
done
# Keep the local tag used by existing maintenance timers on the previous image
# until the newly created container passes the HTTP readiness check.
compose up -d --no-build --no-deps --wait --wait-timeout 100 web
docker tag "gnp-platform:$GNP_IMAGE_TAG" gnp-platform:local
echo "Web ready. Scheduled jobs now use gnp-platform:$GNP_IMAGE_TAG via the local tag."
