#!/bin/bash
set -eo pipefail

# Resolve non-sensitive values from terraform/<env>.tfvars without exposing secrets.
#
# Usage:
#   ./scripts/tfvar.sh list
#   ./scripts/tfvar.sh get <env> <key> [default]
#   ./scripts/tfvar.sh info <env>

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RAW_TFVARS_DIR="${TFVARS_DIR:-terraform}"
if [[ "$RAW_TFVARS_DIR" = /* ]]; then
  TFVARS_DIR="$RAW_TFVARS_DIR"
else
  TFVARS_DIR="${REPO_ROOT}/${RAW_TFVARS_DIR}"
fi

usage() {
  cat <<'EOF'
Usage:
  ./scripts/tfvar.sh list
  ./scripts/tfvar.sh get <env> <key> [default]
  ./scripts/tfvar.sh info <env>

Commands:
  list                       List available environments based on *.tfvars files.
  get <env> <key> [default]  Print a non-sensitive variable from terraform/<env>.tfvars.
  info <env>                 Print resolved non-sensitive variables and derived GCP targets.

Environment overrides (checked before reading .tfvars):
  PROJECT_ID   Override project_id
  REGION       Override region
  APP_NAME     Override app_name
  TFVARS_DIR   Directory containing *.tfvars files (default: terraform)
EOF
}

is_sensitive_key() {
  case "$1" in
    supabase_access_token | supabase_db_password | nextauth_secret | \
      discord_id | discord_secret | discord_bot_token | discord_guild_id | \
      iracing_username | iracing_password | iracing_client_id | iracing_client_secret | \
      iraceplan_api_key | cron_secret | backup_encryption_key)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

get_env_override() {
  case "$1" in
    project_id)
      printf '%s' "${PROJECT_ID:-}"
      ;;
    region)
      printf '%s' "${REGION:-}"
      ;;
    app_name)
      printf '%s' "${APP_NAME:-}"
      ;;
    *)
      printf '%s' ""
      ;;
  esac
}

list_envs() {
  local envs=()
  local file base
  shopt -s nullglob
  for file in "${TFVARS_DIR}"/*.tfvars; do
    base="$(basename "$file" .tfvars)"
    envs+=("$base")
  done
  shopt -u nullglob

  if [[ ${#envs[@]} -gt 0 ]]; then
    printf '%s\n' "${envs[@]}" | LC_ALL=C sort
  fi
}

print_missing_file_error() {
  local env_name="$1"
  local tfvars_file="$2"
  local available
  echo "Error: Variable file ${tfvars_file} not found." >&2
  available="$(list_envs)"
  if [[ -n "$available" ]]; then
    echo "Available environments:" >&2
    printf '%s\n' "$available" | sed 's/^/  - /' >&2
  else
    echo "No *.tfvars files found in ${RAW_TFVARS_DIR}/." >&2
  fi
  echo "Create one with: cp terraform/terraform.tfvars.example terraform/${env_name}.tfvars" >&2
}

validate_env_name() {
  local env_name="$1"
  if [[ ! "$env_name" =~ ^[a-zA-Z0-9_-]+$ ]]; then
    echo "Error: Invalid environment name '${env_name}'. Use only letters, numbers, hyphens, and underscores." >&2
    exit 1
  fi
}

validate_key_name() {
  local key="$1"
  if [[ ! "$key" =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]]; then
    echo "Error: Invalid variable key '${key}'." >&2
    exit 1
  fi
}

# Pure-bash HCL scalar parser for a single variable key.
# Ignores # and // commented lines, strips CRLF, supports double-quoted strings
# (preserving # and // inside quotes and unescaping \" and \\), and strips trailing
# comments and whitespace from unquoted scalars.
extract_tfvar() {
  local key="$1"
  local file="$2"
  local line rhs val i len ch next in_str
  local key_re="^[[:space:]]*${key}[[:space:]]*="

  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    # Skip blank lines and full-line comments
    [[ "$line" =~ ^[[:space:]]*$ ]] && continue
    [[ "$line" =~ ^[[:space:]]*(#|//) ]] && continue

    if [[ ! "$line" =~ $key_re ]]; then
      continue
    fi

    # Extract everything after the first '=' and trim leading whitespace
    rhs="${line#*=}"
    rhs="${rhs#"${rhs%%[![:space:]]*}"}"

    if [[ "$rhs" == \"* ]]; then
      # Double-quoted string: scan until unescaped closing quote
      val=""
      len=${#rhs}
      in_str=1
      for ((i = 1; i < len; i++)); do
        ch="${rhs:i:1}"
        if [[ "$ch" == "\\" && $((i + 1)) -lt len ]]; then
          next="${rhs:i+1:1}"
          if [[ "$next" == '"' || "$next" == "\\" ]]; then
            val+="$next"
          else
            val+="\\${next}"
          fi
          i=$((i + 1))
          continue
        fi
        if [[ "$ch" == '"' ]]; then
          in_str=0
          break
        fi
        val+="$ch"
      done
      if [[ "$in_str" -ne 0 ]]; then
        echo "Error: Unterminated quoted string for '${key}' in ${file}." >&2
        return 2
      fi
      printf '%s' "$val"
      return 0
    fi

    # Unquoted scalar: strip trailing # or // inline comments
    val=""
    len=${#rhs}
    for ((i = 0; i < len; i++)); do
      ch="${rhs:i:1}"
      if [[ "$ch" == "#" ]]; then
        break
      fi
      if [[ "$ch" == "/" && $((i + 1)) -lt len && "${rhs:i+1:1}" == "/" ]]; then
        break
      fi
      val+="$ch"
    done
    # Trim trailing whitespace
    val="${val%"${val##*[![:space:]]}"}"
    printf '%s' "$val"
    return 0
  done <"$file"

  return 1
}

resolve_get() {
  local env_name="$1"
  local key="$2"
  local has_default=false
  local default_val=""
  if [[ $# -ge 3 ]]; then
    has_default=true
    default_val="$3"
  fi

  validate_env_name "$env_name"
  validate_key_name "$key"

  if is_sensitive_key "$key"; then
    echo "Error: Refusing to print sensitive variable '${key}'." >&2
    exit 1
  fi

  local override
  override="$(get_env_override "$key")"
  if [[ -n "$override" ]]; then
    printf '%s\n' "$override"
    return 0
  fi

  local tfvars_file="${TFVARS_DIR}/${env_name}.tfvars"
  local display_file="${RAW_TFVARS_DIR}/${env_name}.tfvars"
  if [[ ! -f "$tfvars_file" ]]; then
    print_missing_file_error "$env_name" "$display_file"
    exit 1
  fi

  local extracted=""
  local extract_status=0
  extracted="$(extract_tfvar "$key" "$tfvars_file")" || extract_status=$?
  if [[ "$extract_status" -eq 2 ]]; then
    exit 1
  fi
  if [[ "$extract_status" -eq 0 && -n "$extracted" ]]; then
    printf '%s\n' "$extracted"
    return 0
  fi

  if [[ "$has_default" == true ]]; then
    printf '%s\n' "$default_val"
    return 0
  fi

  echo "Error: '${key}' not found in ${display_file}." >&2
  exit 1
}

resolve_info() {
  local env_name="$1"
  validate_env_name "$env_name"

  local tfvars_file="${TFVARS_DIR}/${env_name}.tfvars"
  local display_file="${RAW_TFVARS_DIR}/${env_name}.tfvars"

  local project_id region app_name resolved_env domain_name nextauth_url supabase_region
  project_id="$(resolve_get "$env_name" "project_id")"
  region="$(resolve_get "$env_name" "region")"

  if [[ -f "$tfvars_file" ]]; then
    app_name="$(resolve_get "$env_name" "app_name" "race-team-planner")"
    resolved_env="$(resolve_get "$env_name" "environment" "$env_name")"
    domain_name="$(resolve_get "$env_name" "domain_name" "")"
    nextauth_url="$(resolve_get "$env_name" "nextauth_url" "")"
    supabase_region="$(resolve_get "$env_name" "supabase_region" "")"
  else
    app_name="${APP_NAME:-race-team-planner}"
    resolved_env="$env_name"
    domain_name=""
    nextauth_url=""
    supabase_region=""
    display_file="(not found; using environment overrides)"
  fi

  printf '%-20s %s\n' "Environment:" "$resolved_env"
  printf '%-20s %s\n' "Tfvars File:" "$display_file"
  printf '%-20s %s\n' "Project ID:" "$project_id"
  printf '%-20s %s\n' "Region:" "$region"
  printf '%-20s %s\n' "App Name:" "$app_name"
  printf '%-20s %s\n' "TF State Bucket:" "${project_id}-tf-state"
  printf '%-20s %s\n' "TF State Prefix:" "terraform/state/${env_name}"
  printf '%-20s %s\n' "Backup Bucket:" "${project_id}-db-backups"
  printf '%-20s %s\n' "Artifact Registry:" "${region}-docker.pkg.dev/${project_id}/${app_name}"
  if [[ -n "$domain_name" ]]; then
    printf '%-20s %s\n' "Domain:" "$domain_name"
  fi
  if [[ -n "$nextauth_url" ]]; then
    printf '%-20s %s\n' "NextAuth URL:" "$nextauth_url"
  fi
  if [[ -n "$supabase_region" ]]; then
    printf '%-20s %s\n' "Supabase Region:" "$supabase_region"
  fi
}

cmd="${1:-}"
if [[ -z "$cmd" ]]; then
  usage >&2
  exit 1
fi
shift

case "$cmd" in
  list)
    if [[ $# -ne 0 ]]; then
      echo "Error: Unexpected arguments for 'list'." >&2
      usage >&2
      exit 1
    fi
    list_envs
    ;;
  get)
    if [[ $# -lt 2 || $# -gt 3 ]]; then
      usage >&2
      exit 1
    fi
    resolve_get "$@"
    ;;
  info)
    if [[ $# -ne 1 ]]; then
      usage >&2
      exit 1
    fi
    resolve_info "$1"
    ;;
  --help | -h | help)
    usage
    exit 0
    ;;
  *)
    echo "Error: Unknown command '${cmd}'." >&2
    usage >&2
    exit 1
    ;;
esac
