#!/usr/bin/env sh
# Regenerates the Tally API types from the published OpenAPI spec.
set -eu
output="$(cd "$(dirname "$0")/.." && pwd)/apps/bot/src/Structures/utils/tallyOpenApi.ts"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# openapi-typescript needs TypeScript 5, so it runs outside the workspace.
cd "$tmp"
npm install --silent --no-audit --no-fund openapi-typescript@7.13.0 typescript@5.9.3
./node_modules/.bin/openapi-typescript https://developers.tally.so/api-reference/openapi.json -o "$output"
