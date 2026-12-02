#!/bin/bash
# Trigger the weekly notification endpoint on localhost for testing

set -eo pipefail

# Load CRON_SECRET from .env file safely without shell expansion
if [ -f .env ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    case "$line" in
      CRON_SECRET=*)
        val="${line#CRON_SECRET=}"
        case "$val" in
          \"*\") val="${val#\"}"; val="${val%\"}" ;;
          \'*\') val="${val#\'}"; val="${val%\'}" ;;
        esac
        CRON_SECRET="$val"
        ;;
    esac
  done < .env
fi

if [ -z "$CRON_SECRET" ]; then
  echo "Error: CRON_SECRET not found in .env"
  exit 1
fi

echo "Triggering weekly notification..."
curl -s -X GET "http://localhost:3000/api/cron/weekly-notification" \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" | jq .

echo "Done!"
