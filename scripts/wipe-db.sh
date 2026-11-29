#!/bin/bash
# Script to wipe the public schema in Supabase PostgreSQL (non-production only)
# This is useful before performing a clean restore.
#
# Non-interactive confirmation (e.g. Cloud Run Job execution):
#   Pass CONFIRM_WIPE_PROJECT=<project_id> matching PROJECT_ID at execution time.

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

# Refuse to run against production environments
ENV_LOWER=$(printf '%s' "${ENVIRONMENT:-}" | tr '[:upper:]' '[:lower:]')
if [ "$ENV_LOWER" = "prod" ] || [ "$ENV_LOWER" = "production" ]; then
  echo "Error: Refusing to run wipe-db.sh in production environment (${ENVIRONMENT})." >&2
  exit 1
fi

# Load only unset environment variables from mounted secrets (legacy) or local .env
if [ -f /secrets/.env ]; then
  load_missing_env_vars /secrets/.env DATABASE_URL DIRECT_URL
elif [ -f .env ]; then
  load_missing_env_vars .env DATABASE_URL DIRECT_URL
fi

# Use DIRECT_URL (bypasses connection pooling)
DB_URL="${DIRECT_URL:-$DATABASE_URL}"

if [ -z "$DB_URL" ]; then
  echo "Error: DATABASE_URL or DIRECT_URL not set" >&2
  exit 1
fi

configure_pg_connection "$DB_URL"

SAFE_DB_HOST="${PG_CONN_NO_PW##*@}"
SAFE_DB_HOST="${SAFE_DB_HOST%%\?*}"
echo "⚠️  WARNING: This will DESTRUCTIVELY WIPE the 'public' schema in your database!"
echo "Database host: ${SAFE_DB_HOST}"
echo ""

# Require explicit project confirmation when running non-interactively (e.g. Cloud Run Job),
# or interactive confirmation when attached to a local terminal.
if [ -n "${PROJECT_ID:-}" ] || [ ! -t 0 ]; then
  if [ -z "${PROJECT_ID:-}" ] || [ -z "${CONFIRM_WIPE_PROJECT:-}" ] || [ "$CONFIRM_WIPE_PROJECT" != "$PROJECT_ID" ]; then
    echo "Error: Non-interactive wipe refused. Set CONFIRM_WIPE_PROJECT to match PROJECT_ID to confirm." >&2
    exit 1
  fi
  echo "Confirmed wipe for project ${PROJECT_ID}."
else
  read -r -p "Are you sure you want to proceed? (y/N) " -n 1 REPLY
  echo
  if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    echo "Operation cancelled."
    exit 1
  fi
fi

echo "Wiping public schema..."
psql "$PG_CONN_NO_PW" -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"

echo "✅ Database 'public' schema wiped successfully!"
