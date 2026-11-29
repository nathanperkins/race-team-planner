#!/bin/bash
# Database restore script for Supabase PostgreSQL
# This script downloads and decrypts a backup, then restores it to the database
#
# Required environment variables:
#   BACKUP_PATH - GCS path to the backup file (e.g., gs://bucket/hourly/backup-xxx.sql.gz.gpg)
#   BACKUP_ENCRYPTION_KEY - GPG passphrase for decryption
#   DATABASE_URL or DIRECT_URL - Database connection string
#
# Optional environment variables:
#   SKIP_SECRET_LOAD=true - Skip loading .env / /secrets/.env and enforce localhost-only DB_URL (used by test-restore.sh)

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

url_decode_percent() {
  local input="$1"
  local output=""
  local i=0
  local len=${#input}
  local ch hex
  while (( i < len )); do
    ch="${input:i:1}"
    if [[ "$ch" == "%" && $((i + 2)) -lt len ]]; then
      hex="${input:i+1:2}"
      if [[ "$hex" =~ ^[0-9A-Fa-f]{2}$ ]]; then
        printf -v ch "\\x${hex}"
        output+="$ch"
        i=$((i + 3))
        continue
      fi
    fi
    output+="$ch"
    i=$((i + 1))
  done
  printf '%s' "$output"
}

# Strip the password from a PostgreSQL URI and pass it via PGPASSWORD so credentials
# never appear in process command lines (/proc/<pid>/cmdline).
configure_pg_connection() {
  local url="$1"
  PG_CONN_NO_PW="$url"
  unset PGPASSWORD
  if [[ "$url" =~ ^([a-zA-Z][a-zA-Z0-9+.-]*://)([^:@/]+):([^@/]*)@(.+)$ ]]; then
    local scheme="${BASH_REMATCH[1]}"
    local user="${BASH_REMATCH[2]}"
    local encoded_pw="${BASH_REMATCH[3]}"
    local host_and_path="${BASH_REMATCH[4]}"
    PG_CONN_NO_PW="${scheme}${user}@${host_and_path}"
    export PGPASSWORD="$(url_decode_percent "$encoded_pw")"
  fi
}

# Load only unset environment variables from mounted secrets (legacy) or local .env.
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
  echo "Error: DATABASE_URL or DIRECT_URL not set" >&2
  exit 1
fi

# Guardrail: when invoked from test-restore.sh (SKIP_SECRET_LOAD=true), refuse any non-localhost target
# Anchor strictly and forbid query params (e.g. ?host=...) so libpq cannot be redirected remotely.
if [ "${SKIP_SECRET_LOAD:-false}" = "true" ] && [[ ! "$DB_URL" =~ ^postgres(ql)?://[^/@?]*@(localhost|127\.0\.0\.1)(:[0-9]+)?/[^?]+$ ]]; then
  echo "Error: SKIP_SECRET_LOAD=true requires a localhost database URL; refusing to restore to remote host." >&2
  exit 1
fi

if [ -z "${BACKUP_PATH:-}" ]; then
  echo "Error: BACKUP_PATH not set" >&2
  echo "Usage: Set BACKUP_PATH environment variable to the GCS path of the backup" >&2
  echo "Example: BACKUP_PATH=gs://myproject-db-backups/hourly/backup-2026-02-01T00-00-00Z.sql.gz.gpg" >&2
  exit 1
fi

# Validate BACKUP_PATH is a clean GCS backup URI without path traversal
if [[ ! "$BACKUP_PATH" =~ ^gs://[a-z0-9._-]+/[A-Za-z0-9._/-]+\.sql\.gz\.gpg$ ]] || [[ "$BACKUP_PATH" == *".."* ]]; then
  echo "Error: Invalid BACKUP_PATH format. Expected gs://<bucket>/<path>.sql.gz.gpg" >&2
  exit 1
fi

if [ -z "${BACKUP_ENCRYPTION_KEY:-}" ]; then
  echo "Error: BACKUP_ENCRYPTION_KEY not set" >&2
  exit 1
fi

configure_pg_connection "$DB_URL"

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT
export GNUPGHOME="${WORK_DIR}/gnupg"
mkdir -p "$GNUPGHOME"

BACKUP_FILENAME=$(basename "$BACKUP_PATH")
LOCAL_BACKUP_FILE="${WORK_DIR}/${BACKUP_FILENAME}"
RESTORE_SQL="${WORK_DIR}/restore.sql"
TIMESTAMP=$(date -u +"%Y-%m-%dT%H-%M-%SZ")
# Strip protocol, credentials, and query params so secrets are never printed to Cloud Logging
SAFE_DB_HOST="${PG_CONN_NO_PW##*@}"
SAFE_DB_HOST="${SAFE_DB_HOST%%\?*}"

echo "============================================"
echo "Database Restore - ${TIMESTAMP}"
echo "============================================"
echo "Backup file: ${BACKUP_PATH}"
echo "Database host: ${SAFE_DB_HOST}"
echo ""

# Download the backup into a private temporary directory
echo "Downloading backup from GCS..."
gcloud storage cp "$BACKUP_PATH" "$LOCAL_BACKUP_FILE"

# Decrypt and decompress (pass GPG passphrase via FD 3 so it never appears in argv)
echo "Decrypting and decompressing backup..."
gpg --decrypt --batch --yes --pinentry-mode loopback \
  --passphrase-fd 3 \
  "$LOCAL_BACKUP_FILE" \
  3<<<"$BACKUP_ENCRYPTION_KEY" \
  | gunzip > "$RESTORE_SQL"

RESTORE_SIZE=$(ls -lh "$RESTORE_SQL" | awk '{print $5}')
echo "Restore file ready: ${RESTORE_SIZE}"

# Restore to database
echo ""
echo "⚠️  Starting database restore..."
echo "   This will OVERWRITE existing data!"
echo ""

# Run the restore.
psql "$PG_CONN_NO_PW" --set ON_ERROR_STOP="$ON_ERROR_STOP" < "$RESTORE_SQL"

# Show restored data counts for all tables
echo ""
echo "Restored data summary:"

# Get all table names in public schema
TABLES=$(psql "$PG_CONN_NO_PW" -t -A -c "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;" | grep -v '^$' || true)

if [ -z "$TABLES" ]; then
  TABLE_COUNT=0
else
  TABLE_COUNT=$(printf '%s\n' "$TABLES" | wc -l | tr -d ' ')
fi
echo "  Tables: ${TABLE_COUNT}"
echo ""

# Show row count for each table using psql identifier quoting (public.:"tbl")
while IFS= read -r TABLE; do
  [ -z "$TABLE" ] && continue
  COUNT=$(psql "$PG_CONN_NO_PW" -t -A -v tbl="$TABLE" <<< 'SELECT count(*) FROM public.:"tbl";' 2>/dev/null | tr -d ' ' || echo "error")
  printf "  %-30s %s\n" "${TABLE}:" "${COUNT}"
done <<< "$TABLES"

echo ""
echo "✅ Database restore completed successfully!"
echo "============================================"
