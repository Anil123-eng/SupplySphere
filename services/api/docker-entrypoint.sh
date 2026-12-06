#!/bin/sh
# ---------------------------------------------------------------------------
# API container entrypoint.
#   * RUN_MIGRATIONS=true (default for the api service) applies pending
#     Prisma migrations exactly once. The worker leaves this disabled.
#   * The process is exec'd so Node receives SIGTERM directly and can shut
#     down gracefully (server.ts closes HTTP + Prisma + Redis).
# ---------------------------------------------------------------------------
set -eu

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "Applying database migrations..."
  node /app/node_modules/prisma/build/index.js migrate deploy
fi

exec "$@"
