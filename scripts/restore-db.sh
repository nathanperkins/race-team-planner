#!/bin/bash
# Database restore script for Supabase PostgreSQL
# This script downloads and decrypts a backup, then restores it to the database
#
# Required environment variables:
#   BACKUP_PATH - GCS path to the backup file (e.g., gs://bucket/daily/backup-xxx.sql.gz.gpg)
#   BACKUP_ENCRYPTION_KEY - GPG passphrase for decryption
#   DATABASE_URL or DIRECT_URL - Database connection string
#
# Optional environment variables:
#   SKIP_SECRET_LOAD=true - Skip loading .env / /secrets/.env and enforce localhost-only DB_URL (used by test-restore.sh)

set -eo pipefail

load_missing_env_vars() {
  local env_file="$1"
  shift
  local allowed_keys="$*"
  while IFS= read -r line || [ -n "$line" ]; do
    [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]] && continue
    [[ "$line" != *=* ]] && continue
    local key="${line%%=*}"
    local value="${line#*=}"
    # Strip optional matching surrounding quotes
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

# Load only unset environment variables from mounted secrets (Cloud Run) or local .env.
# Never overwrite caller-supplied DIRECT_URL / DATABASE_URL / BACKUP_ENCRYPTION_KEY.
if [ "${SKIP_SECRET_LOAD:-false}" != "true" ]; then
  if [ -f /secrets/.env ]; then
    load_missing_env_vars /secrets/.env DATABASE_URL DIRECT_URL BACKUP_ENCRYPTION_KEY
  elif [ -f .env ]; then
    load_missing_env_vars .env DATABASE_URL DIRECT_URL BACKUP_ENCRYPTION_KEY ON_ERROR_STOP
  fi
fi

# Configuration
ON_ERROR_STOP="${ON_ERROR_STOP:-0}"

# Use DIRECT_URL for restores (bypasses connection pooling)
DB_URL="${DIRECT_URL:-$DATABASE_URL}"

if [ -z "$DB_URL" ]; then
  echo "Error: DATABASE_URL or DIRECT_URL not set"
  exit 1
fi

# Guardrail: when invoked from test-restore.sh (SKIP_SECRET_LOAD=true), refuse any non-localhost target
if [ "${SKIP_SECRET_LOAD:-false}" = "true" ] && [[ ! "$DB_URL" =~ @(localhost|127\.0\.0\.1)(:|/) ]]; then
  echo "Error: SKIP_SECRET_LOAD=true requires a localhost database URL; refusing to restore to remote host." >&2
  exit 1
fi

if [ -z "$BACKUP_PATH" ]; then
  echo "Error: BACKUP_PATH not set"
  echo "Usage: Set BACKUP_PATH environment variable to the GCS path of the backup"
  echo "Example: BACKUP_PATH=gs://myproject-db-backups/daily/backup-2026-02-01T00-00-00Z.sql.gz.gpg"
  exit 1
fi

if [ -z "$BACKUP_ENCRYPTION_KEY" ]; then
  echo "Error: BACKUP_ENCRYPTION_KEY not set"
  exit 1
fi

BACKUP_FILENAME=$(basename "$BACKUP_PATH")
TIMESTAMP=$(date -u +"%Y-%m-%dT%H-%M-%SZ")
# Strip protocol and credentials so passwords are never printed to Cloud Logging
SAFE_DB_HOST="${DB_URL##*@}"

echo "============================================"
echo "Database Restore - ${TIMESTAMP}"
echo "============================================"
echo "Backup file: ${BACKUP_PATH}"
echo "Database host: ${SAFE_DB_HOST}"
echo ""

# Download the backup
echo "Downloading backup from GCS..."
gcloud storage cp "$BACKUP_PATH" "/tmp/${BACKUP_FILENAME}"

# Decrypt and decompress
echo "Decrypting and decompressing backup..."
gpg --decrypt --batch --passphrase "$BACKUP_ENCRYPTION_KEY" "/tmp/${BACKUP_FILENAME}" | gunzip > "/tmp/restore.sql"

RESTORE_SIZE=$(ls -lh "/tmp/restore.sql" | awk '{print $5}')
echo "Restore file ready: ${RESTORE_SIZE}"

# Restore to database
echo ""
echo "⚠️  Starting database restore..."
echo "   This will OVERWRITE existing data!"
echo ""

# Run the restore.
psql "$DB_URL" --set ON_ERROR_STOP="$ON_ERROR_STOP" < "/tmp/restore.sql"

# Show restored data counts for all tables
echo ""
echo "Restored data summary:"

# Get all table names in public schema
TABLES=$(psql "$DB_URL" -t -c "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;" | tr -d ' ' | grep -v '^$')

TABLE_COUNT=$(echo "$TABLES" | wc -l | tr -d ' ')
echo "  Tables: ${TABLE_COUNT}"
echo ""

# Show row count for each table
for TABLE in $TABLES; do
  COUNT=$(psql "$DB_URL" -t -c "SELECT count(*) FROM \"${TABLE}\";" 2>/dev/null | tr -d ' ' || echo "error")
  printf "  %-30s %s\n" "${TABLE}:" "${COUNT}"
done

# Clean up
rm "/tmp/${BACKUP_FILENAME}" "/tmp/restore.sql"

echo ""
echo "✅ Database restore completed successfully!"
echo "============================================"
