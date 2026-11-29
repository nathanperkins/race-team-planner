#!/bin/bash
# Weekly backup restore test
# This script validates backup integrity by:
# 1. Finding the latest backup
# 2. Starting a temporary PostgreSQL instance
# 3. Calling the restore script to restore to the temp database
# 4. Reporting success/failure

set -eo pipefail
umask 077

load_missing_env_vars() {
  local env_file="$1"
  shift
  local allowed_keys="$*"
  local line key value allowed
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]] && continue
    [[ "$line" != *=* ]] && continue
    key="${line%%=*}"
    value="${line#*=}"
    if [[ "$value" == \"*\" && "$value" == *\" ]]; then
      value="${value:1:${#value}-2}"
    elif [[ "$value" == \'*\' && "$value" == *\' ]]; then
      value="${value:1:${#value}-2}"
    fi
    for allowed in $allowed_keys; do
      if [ "$key" = "$allowed" ] && [ -z "${!key:-}" ]; then
        export "${key}=${value}"
      fi
    done
  done < "$env_file"
}

# Load only unset BACKUP_ENCRYPTION_KEY from mounted secrets (legacy) or local .env.
# Cloud Run Jobs inject BACKUP_ENCRYPTION_KEY directly via Secret Manager env ref.
if [ -f /secrets/.env ]; then
  load_missing_env_vars /secrets/.env BACKUP_ENCRYPTION_KEY
elif [ -f .env ]; then
  load_missing_env_vars .env BACKUP_ENCRYPTION_KEY
fi

if [ -z "${BACKUP_BUCKET:-}" ]; then
  echo "Error: BACKUP_BUCKET not set" >&2
  exit 1
fi

if [ -z "${BACKUP_ENCRYPTION_KEY:-}" ]; then
  echo "Error: BACKUP_ENCRYPTION_KEY not set" >&2
  exit 1
fi

WORK_DIR="$(mktemp -d)"
PGDATA="${WORK_DIR}/pgdata"
PGLOG="${WORK_DIR}/pg.log"
PGPORT=5433
PG_STARTED=false
SCRIPT_DIR="$(dirname "$0")"

cleanup() {
  if [ "$PG_STARTED" = true ]; then
    echo ""
    echo "Stopping test database..."
    if [ "$(id -u)" = "0" ]; then
      su postgres -c "pg_ctl -D \"$PGDATA\" stop" >/dev/null 2>&1 || true
    else
      pg_ctl -D "$PGDATA" stop >/dev/null 2>&1 || true
    fi
  fi
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

TIMESTAMP=$(date -u +"%Y-%m-%dT%H-%M-%SZ")

echo "============================================"
echo "Weekly Backup Restore Test - ${TIMESTAMP}"
echo "============================================"
echo ""

# 1. Find the latest backup
echo "Finding latest backup..."
LATEST_BACKUP=$(gcloud storage ls "gs://${BACKUP_BUCKET}/hourly/" | sort | tail -1)

if [ -z "$LATEST_BACKUP" ]; then
  echo "❌ ERROR: No backups found in gs://${BACKUP_BUCKET}/hourly/" >&2
  exit 1
fi

echo "Latest backup: $(basename "$LATEST_BACKUP")"

# 2. Initialize and start temporary PostgreSQL
echo "Current user: $(whoami)"
echo "Starting temporary PostgreSQL instance..."
mkdir -p "$PGDATA"

# Run Unix domain socket inside PGDATA so non-root postgres never needs /var/run/postgresql
if [ "$(id -u)" = "0" ]; then
  echo "Running as root, switching to postgres user for DB operations..."
  chown -R postgres:postgres "$WORK_DIR"
  su postgres -c "initdb -D \"$PGDATA\" --encoding=UTF8 --locale=C.UTF-8 --auth=trust --username=postgres"
  if ! su postgres -c "pg_ctl -D \"$PGDATA\" -l \"$PGLOG\" -o \"-p $PGPORT -k $PGDATA\" start"; then
    [ -f "$PGLOG" ] && cat "$PGLOG" >&2
    exit 1
  fi
else
  initdb -D "$PGDATA" --encoding=UTF8 --locale=C.UTF-8 --auth=trust --username=postgres
  if ! pg_ctl -D "$PGDATA" -l "$PGLOG" -o "-p $PGPORT -k $PGDATA" start; then
    [ -f "$PGLOG" ] && cat "$PGLOG" >&2
    exit 1
  fi
fi
PG_STARTED=true

# Wait for PostgreSQL to be ready
echo "Waiting for PostgreSQL to be ready on port ${PGPORT}..."
for _ in $(seq 1 30); do
  if pg_isready -h localhost -p "$PGPORT" -q; then
    break
  fi
  echo -n "."
  sleep 1
done
echo ""

if ! pg_isready -h localhost -p "$PGPORT" -q; then
  echo "❌ ERROR: PostgreSQL failed to start (port ${PGPORT})" >&2
  [ -f "$PGLOG" ] && cat "$PGLOG" >&2
  exit 1
fi

echo "PostgreSQL started on port ${PGPORT}"

# Create test database
createdb -h localhost -p "$PGPORT" -U postgres restore_test

# 3. Call the restore script with temp database connection
echo ""

# Set environment for restore script (never allow restore-db.sh to reload prod secrets)
unset DATABASE_URL
export SKIP_SECRET_LOAD=true
export BACKUP_PATH="$LATEST_BACKUP"
export DIRECT_URL="postgresql://postgres@localhost:${PGPORT}/restore_test"
export ON_ERROR_STOP=1

# Call the restore script
if "${SCRIPT_DIR}/restore-db.sh"; then
  RESTORE_SUCCESS=true
else
  RESTORE_SUCCESS=false
fi

# Report result (cleanup trap stops PostgreSQL and removes WORK_DIR)
echo ""
if [ "$RESTORE_SUCCESS" = true ]; then
  echo "============================================"
  echo "✅ BACKUP RESTORE TEST PASSED"
  echo "============================================"
else
  echo "============================================"
  echo "❌ BACKUP RESTORE TEST FAILED"
  echo "============================================"
  exit 1
fi
