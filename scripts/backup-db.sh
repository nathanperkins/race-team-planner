#!/bin/bash
# Database backup script for Supabase PostgreSQL
# This script creates an encrypted pg_dump backup and uploads it to GCS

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
# Cloud Run Jobs inject DIRECT_URL and BACKUP_ENCRYPTION_KEY directly via Secret Manager env refs.
if [ -f /secrets/.env ]; then
  load_missing_env_vars /secrets/.env DATABASE_URL DIRECT_URL BACKUP_ENCRYPTION_KEY
elif [ -f .env ]; then
  load_missing_env_vars .env DATABASE_URL DIRECT_URL BACKUP_ENCRYPTION_KEY
fi

# Use DIRECT_URL for backups (bypasses connection pooling)
DB_URL="${DIRECT_URL:-$DATABASE_URL}"

if [ -z "$DB_URL" ]; then
  echo "Error: DATABASE_URL or DIRECT_URL not set" >&2
  exit 1
fi

if [ -z "${BACKUP_BUCKET:-}" ]; then
  echo "Error: BACKUP_BUCKET not set" >&2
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

# Disable parallel composite uploads so append-only roles/storage.objectCreator
# never requires storage.buckets.get or storage.objects.delete permissions.
export CLOUDSDK_STORAGE_PARALLEL_COMPOSITE_UPLOAD_ENABLED=False
export CLOUDSDK_STORAGE_PARALLEL_COMPOSITE_UPLOAD_COMPATIBILITY_CHECK=False

TIMESTAMP=$(date -u +"%Y-%m-%dT%H-%M-%SZ")
HOUR=$(date -u +"%H")
DAY_OF_WEEK=$(date -u +"%u") # 1=Monday, 7=Sunday

BACKUP_FILE="backup-${TIMESTAMP}.sql.gz.gpg"
BACKUP_PATH="${WORK_DIR}/${BACKUP_FILE}"
HOURLY_BACKUP_PATH="gs://${BACKUP_BUCKET}/hourly/${BACKUP_FILE}"
WEEKLY_PATH="gs://${BACKUP_BUCKET}/weekly/${BACKUP_FILE}"

echo "Starting encrypted database backup at ${TIMESTAMP}..."

# Create the backup using pg_dump, compress with gzip, and encrypt with GPG.
# Only backup the public schema (exclude Supabase-managed schemas: auth, storage, extensions, etc.).
# Pass the GPG passphrase over FD 3 so it never appears in process arguments.
pg_dump "$PG_CONN_NO_PW" --schema=public --clean --if-exists --no-owner --no-acl \
  | gzip \
  | gpg --symmetric --batch --yes --pinentry-mode loopback \
      --passphrase-fd 3 \
      --cipher-algo AES256 \
      --s2k-mode 3 --s2k-digest-algo SHA512 --s2k-count 65011712 \
      --output "${BACKUP_PATH}" \
      3<<<"$BACKUP_ENCRYPTION_KEY"

BACKUP_SIZE=$(ls -lh "${BACKUP_PATH}" | awk '{print $5}')
echo "Encrypted backup created: ${BACKUP_FILE} (${BACKUP_SIZE})"

# Upload to hourly folder (kept for 7 days via lifecycle rule)
echo "Uploading to ${HOURLY_BACKUP_PATH}..."
gcloud storage cp "${BACKUP_PATH}" "${HOURLY_BACKUP_PATH}"

# On Sunday at 00:00 UTC, also create an immutable timestamped weekly snapshot
# (unique filename allows append-only roles/storage.objectCreator without delete permissions)
if [ "$DAY_OF_WEEK" = "7" ] && [ "$HOUR" = "00" ]; then
  echo "Uploading weekly snapshot to ${WEEKLY_PATH}..."
  gcloud storage cp "${BACKUP_PATH}" "${WEEKLY_PATH}"
fi

echo "Encrypted backup completed successfully!"
