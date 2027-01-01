#!/usr/bin/env sh
# Regenerates the Tally API types from the published OpenAPI spec.
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
output="$root/packages/tally/src/openapi.ts"
node "$root/scripts/generate-tally-responses.mjs"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# openapi-typescript needs TypeScript 5, so it runs outside the workspace.
cd "$tmp"
npm install --silent --no-audit --no-fund openapi-typescript@7.13.0 typescript@5.9.3
./node_modules/.bin/openapi-typescript https://developers.tally.so/api-reference/openapi.json -o "$output"
