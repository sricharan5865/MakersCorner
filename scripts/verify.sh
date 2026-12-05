#!/usr/bin/env bash
# Project verification: typecheck the frontend and server, then optionally build.
# Usage: scripts/verify.sh [--build]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

RUN_BUILD=0
for arg in "$@"; do
  case "$arg" in
    --build) RUN_BUILD=1 ;;
    -h|--help)
      echo "Usage: scripts/verify.sh [--build]"
      echo "  (no args)  typecheck frontend + server"
      echo "  --build    also run the production Vite build"
      exit 0
      ;;
    *)
      echo "verify: unknown option '$arg' (try --help)" >&2
      exit 2
      ;;
  esac
done

# Resolve tsc explicitly so the script works outside an npm script too (no node_modules/.bin
# on PATH when launched from scripts/verify.cmd).
if [ -f ./node_modules/typescript/bin/tsc ]; then
  TSC=(node ./node_modules/typescript/bin/tsc)
  SERVER_TSC=(node ./server/node_modules/typescript/bin/tsc --noEmit -p server/tsconfig.json)
else
  TSC=(npx --no-install tsc)
  SERVER_TSC=(npm --prefix server run typecheck)
fi

echo "==> Frontend typecheck (tsc --noEmit)"
"${TSC[@]}" --noEmit

echo "==> Server typecheck (tsc --noEmit)"
"${SERVER_TSC[@]}"

if [ "$RUN_BUILD" -eq 1 ]; then
  echo "==> Production build (vite build)"
  npm run build
fi

echo "==> verify: OK"
