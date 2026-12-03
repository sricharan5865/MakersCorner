#!/bin/sh
set -e

echo "[entrypoint] Running Prisma migrations..."
./node_modules/.bin/prisma migrate deploy

echo "[entrypoint] Starting MakersCorner server..."
exec node dist/index.js
