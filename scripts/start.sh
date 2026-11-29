#!/bin/sh
set -eu

# Parse KEY=VALUE lines from an env file without evaluating shell syntax
# (no `.` / `source` / `eval`, so `$()`, backticks, and `$VAR` remain literal).
load_env_file() {
  _env_file="$1"
  _cr="$(printf '\r')"

  while IFS= read -r _line || [ -n "$_line" ]; do
    # Strip trailing CR for CRLF files
    _line="${_line%"$_cr"}"

    # Skip empty lines and comment lines
    _trimmed="${_line#"${_line%%[![:space:]]*}"}"
    case "$_trimmed" in
      '' | \#*) continue ;;
    esac

    # Require KEY=VALUE format
    case "$_line" in
      *=*) ;;
      *) continue ;;
    esac

    _key="${_line%%=*}"
    _value="${_line#*=}"

    # Trim whitespace around key
    _key="${_key#"${_key%%[![:space:]]*}"}"
    _key="${_key%"${_key##*[![:space:]]}"}"

    # Validate strict POSIX environment variable name
    case "$_key" in
      '' | [0-9]* | *[!A-Za-z0-9_]*)
        echo "Warning: skipping invalid environment variable name in $_env_file" >&2
        continue
        ;;
    esac

    # Strip one pair of matching surrounding double or single quotes literally
    case "$_value" in
      \"*\")
        _value="${_value#\"}"
        _value="${_value%\"}"
        ;;
      \'*\')
        _value="${_value#\'}"
        _value="${_value%\'}"
        ;;
    esac

    export "${_key}=${_value}"
  done < "$_env_file"
}

# Load secrets from mounted file if it exists
SECRETS_FILE="${SECRETS_FILE:-/secrets/.env}"
if [ -f "$SECRETS_FILE" ]; then
  echo "Loading secrets from $SECRETS_FILE"
  load_env_file "$SECRETS_FILE"
fi

# Execute the main container command
exec "$@"
