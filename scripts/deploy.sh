#!/bin/bash
set -eo pipefail

# Configuration
# Ensure we are in the project root
cd "$(dirname "$0")/.."

usage() {
  echo "Usage: ./scripts/deploy.sh <environment> [--app-only]"
  echo ""
  echo "Options:"
  echo "  --app-only   Build/push only the app image and update the Cloud Run service"
  echo "               (skips Terraform, migrate/dbtools images, and Cloud Run jobs)"
  echo "  --help, -h   Show this help message"
  echo ""
  echo "Example: ./scripts/deploy.sh staging"
  echo "Example: ./scripts/deploy.sh staging --app-only"
  echo ""
  echo "Available environments (based on .tfvars files in terraform/):"
  ls terraform/*.tfvars 2>/dev/null | xargs -n 1 basename 2>/dev/null | sed 's/\.tfvars//' || true
}

ENV=""
APP_ONLY=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --app-only)
      APP_ONLY=true
      shift
      ;;
    --help | -h)
      usage
      exit 0
      ;;
    --)
      shift
      while [[ $# -gt 0 ]]; do
        if [[ -z "$ENV" ]]; then
          ENV="$1"
        else
          echo "Error: Unexpected argument '$1'." >&2
          echo "" >&2
          usage >&2
          exit 1
        fi
        shift
      done
      ;;
    -*)
      echo "Error: Unknown option '$1'." >&2
      echo "" >&2
      usage >&2
      exit 1
      ;;
    *)
      if [[ -z "$ENV" ]]; then
        ENV="$1"
      else
        echo "Error: Unexpected argument '$1'." >&2
        echo "" >&2
        usage >&2
        exit 1
      fi
      shift
      ;;
  esac
done

if [[ -z "$ENV" ]]; then
  usage
  exit 1
fi

if [[ ! "$ENV" =~ ^[a-zA-Z0-9_-]+$ ]]; then
  echo "Error: Invalid environment name '$ENV'. Use only letters, numbers, hyphens, and underscores." >&2
  exit 1
fi

TFVARS_FILE="terraform/${ENV}.tfvars"
if [[ ! -f "$TFVARS_FILE" ]]; then
  echo "Error: Variable file $TFVARS_FILE not found."
  exit 1
fi

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "Error: deploy.sh must be run from inside a git repository."
  exit 1
fi

# Extract project_id, region, environment, and optional app_name from tfvars if not provided as env vars
extract_tfvar() {
  local key="$1"
  local file="$2"
  grep -E "^[[:space:]]*${key}[[:space:]]*=" "$file" 2>/dev/null \
    | head -1 \
    | sed -E 's/^[^=]*=[[:space:]]*"([^"]*)".*/\1/' || true
}

EXTRACTED_ENV=$(extract_tfvar "environment" "$TFVARS_FILE")
RESOLVED_ENV=$(printf '%s' "${EXTRACTED_ENV:-$ENV}" | tr '[:upper:]' '[:lower:]')

GIT_STATUS=$(git status --porcelain)
EXPECTED_RELEASE_TAG=""
if [[ "$RESOLVED_ENV" == "prod" || "$RESOLVED_ENV" == "production" ]]; then
  if [[ -n "$GIT_STATUS" ]]; then
    echo "Error: Working tree has uncommitted or untracked changes." >&2
    echo "Commit or stash all changes before deploying to $ENV." >&2
    git status --short >&2
    exit 1
  fi

  if [[ ! -f "package.json" ]]; then
    echo "Error: package.json not found in project root." >&2
    exit 1
  fi

  PACKAGE_VERSION=$(node -p "require('./package.json').version" 2>/dev/null || true)
  if [[ ! "$PACKAGE_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "Error: package.json version '${PACKAGE_VERSION:-<empty>}' is not a valid semver release (expected X.Y.Z)." >&2
    exit 1
  fi

  EXPECTED_RELEASE_TAG="v${PACKAGE_VERSION}"
  if ! git tag --points-at HEAD | grep -Fxq "$EXPECTED_RELEASE_TAG"; then
    echo "Error: Production deploys require HEAD to be tagged with '${EXPECTED_RELEASE_TAG}' (matching package.json version ${PACKAGE_VERSION})." >&2
    echo "Create an annotated release tag first: git tag -a \"${EXPECTED_RELEASE_TAG}\" -m \"Release ${EXPECTED_RELEASE_TAG}\"" >&2
    exit 1
  fi

  TAG_OBJECT_TYPE=$(git cat-file -t "refs/tags/${EXPECTED_RELEASE_TAG}" 2>/dev/null || true)
  if [[ "$TAG_OBJECT_TYPE" != "tag" ]]; then
    echo "Error: Tag '${EXPECTED_RELEASE_TAG}' must be an annotated git tag (found '${TAG_OBJECT_TYPE:-unknown}')." >&2
    echo "Recreate it as an annotated tag: git tag -f -a \"${EXPECTED_RELEASE_TAG}\" -m \"Release ${EXPECTED_RELEASE_TAG}\"" >&2
    exit 1
  fi
fi

echo "🚀 Deploying to environment: $ENV"

EXTRACTED_PROJECT_ID=$(extract_tfvar "project_id" "$TFVARS_FILE")
EXTRACTED_REGION=$(extract_tfvar "region" "$TFVARS_FILE")
EXTRACTED_APP_NAME=$(extract_tfvar "app_name" "$TFVARS_FILE")

PROJECT_ID="${PROJECT_ID:-${EXTRACTED_PROJECT_ID:-}}"
REGION="${REGION:-${EXTRACTED_REGION:-}}"

if [ -z "$PROJECT_ID" ]; then
  echo "Error: project_id not found in $TFVARS_FILE. Please add it."
  exit 1
fi

if [ -z "$REGION" ]; then
  echo "Error: region not found in $TFVARS_FILE. Please add it."
  exit 1
fi

APP_NAME="${APP_NAME:-${EXTRACTED_APP_NAME:-race-team-planner}}"
REPO_NAME="$APP_NAME"
IMAGE_NAME="$APP_NAME"

if [[ -z "${IMAGE_TAG:-}" ]]; then
  GIT_SHA=$(git rev-parse --short=7 HEAD)
  if [[ -n "$EXPECTED_RELEASE_TAG" ]]; then
    EXACT_TAG="$EXPECTED_RELEASE_TAG"
  else
    EXACT_TAG=$(git describe --tags --exact-match 2>/dev/null || true)
  fi
  EXACT_TAG="${EXACT_TAG//\//-}"
  if [[ -n "$GIT_STATUS" ]]; then
    IMAGE_TAG="${GIT_SHA}-dirty"
  elif [[ -n "$EXACT_TAG" ]]; then
    IMAGE_TAG="${EXACT_TAG}-${GIT_SHA}"
  else
    IMAGE_TAG="$GIT_SHA"
  fi
fi

echo "Project: $PROJECT_ID"
echo "Region: $REGION"
echo "App: $APP_NAME"
echo "Image Tag: $IMAGE_TAG"
if [[ "$APP_ONLY" == "true" ]]; then
  echo "Mode: app-only (skipping Terraform, migrate/dbtools images, and Cloud Run jobs)"
fi

if [[ "$APP_ONLY" == "false" ]]; then
  # Initialize Terraform with environment-specific state prefix
  echo "Initializing Terraform for $ENV..."
  BUCKET_NAME="${PROJECT_ID}-tf-state"
  (cd terraform && terraform init \
    -reconfigure \
    -backend-config="bucket=${BUCKET_NAME}" \
    -backend-config="prefix=terraform/state/${ENV}")

  echo "Applying Terraform changes..."
  (cd terraform && terraform apply -var-file="${ENV}.tfvars")
fi

echo "Authenticating Docker with Artifact Registry..."
gcloud auth configure-docker "${REGION}-docker.pkg.dev" --quiet

echo "Building Docker image..."
IMAGE_REPO="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPO_NAME}/${IMAGE_NAME}"
IMAGE_URI="${IMAGE_REPO}:${IMAGE_TAG}"
IMAGE_LATEST_URI="${IMAGE_REPO}:latest"
# Use --platform linux/amd64 for Cloud Run compatibility
docker build --platform linux/amd64 -t "$IMAGE_URI" -t "$IMAGE_LATEST_URI" .

if [[ "$APP_ONLY" == "false" ]]; then
  echo "Building Migration Docker image..."
  MIGRATE_IMAGE_REPO="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPO_NAME}/${IMAGE_NAME}-migrate"
  MIGRATE_IMAGE_URI="${MIGRATE_IMAGE_REPO}:${IMAGE_TAG}"
  MIGRATE_IMAGE_LATEST_URI="${MIGRATE_IMAGE_REPO}:latest"
  docker build --platform linux/amd64 -t "$MIGRATE_IMAGE_URI" -t "$MIGRATE_IMAGE_LATEST_URI" -f Dockerfile.migrate .

  echo "Building Database Tools Docker image..."
  DBTOOLS_IMAGE_REPO="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPO_NAME}/${IMAGE_NAME}-dbtools"
  DBTOOLS_IMAGE_URI="${DBTOOLS_IMAGE_REPO}:${IMAGE_TAG}"
  DBTOOLS_IMAGE_LATEST_URI="${DBTOOLS_IMAGE_REPO}:latest"
  docker build --platform linux/amd64 -t "$DBTOOLS_IMAGE_URI" -t "$DBTOOLS_IMAGE_LATEST_URI" -f Dockerfile.dbtools .
fi

echo "Pushing images to Artifact Registry..."
docker push "$IMAGE_URI"
docker push "$IMAGE_LATEST_URI"

if [[ "$APP_ONLY" == "false" ]]; then
  docker push "$MIGRATE_IMAGE_URI"
  docker push "$MIGRATE_IMAGE_LATEST_URI"
  docker push "$DBTOOLS_IMAGE_URI"
  docker push "$DBTOOLS_IMAGE_LATEST_URI"

  echo "Updating migration job with new image..."
  gcloud run jobs update "${APP_NAME}-migrate" \
    --image "$MIGRATE_IMAGE_URI" \
    --region "$REGION" \
    --project "$PROJECT_ID"

  echo "Updating backup job with new image..."
  gcloud run jobs update "${APP_NAME}-db-backup" \
    --image "$DBTOOLS_IMAGE_URI" \
    --region "$REGION" \
    --project "$PROJECT_ID"

  echo "Updating restore job with new image..."
  gcloud run jobs update "${APP_NAME}-db-restore" \
    --image "$DBTOOLS_IMAGE_URI" \
    --region "$REGION" \
    --project "$PROJECT_ID"

  echo "Updating restore-test job with new image..."
  gcloud run jobs update "${APP_NAME}-db-restore-test" \
    --image "$DBTOOLS_IMAGE_URI" \
    --region "$REGION" \
    --project "$PROJECT_ID"

  if [[ "$RESOLVED_ENV" != "prod" && "$RESOLVED_ENV" != "production" ]]; then
    echo "Updating wipe job with new image..."
    gcloud run jobs update "${APP_NAME}-db-wipe" \
      --image "$DBTOOLS_IMAGE_URI" \
      --region "$REGION" \
      --project "$PROJECT_ID"
  fi

  echo "Running database migrations..."
  echo "Monitor migration job here: https://console.cloud.google.com/run/jobs/details/${REGION}/${APP_NAME}-migrate/executions?project=${PROJECT_ID}"
  gcloud run jobs execute "${APP_NAME}-migrate" \
    --region "$REGION" \
    --project "$PROJECT_ID" \
    --wait
fi

echo "Deploying to Cloud Run..."
# Update only the service image so Terraform retains ownership of IAM (roles/run.invoker) and ingress settings
gcloud run services update "$APP_NAME" \
  --image "$IMAGE_URI" \
  --region "$REGION" \
  --project "$PROJECT_ID"

if [[ "$APP_ONLY" == "true" ]]; then
  echo "✅ App-only deployment to $ENV complete (image tag: $IMAGE_TAG)!"
else
  echo "✅ Deployment to $ENV complete (image tag: $IMAGE_TAG)!"
fi
