#!/bin/bash
set -eo pipefail

# Configuration
APP_NAME="${APP_NAME:-race-team-planner}"

echo "🚀 GCP Setup Script for $APP_NAME"
echo "-----------------------------------"

ENV="${1:-}"
if [[ -z "$ENV" ]]; then
    read -r -p "Enter environment name (e.g. prod, staging): " ENV
fi

if [[ -z "$ENV" ]]; then
    echo "Error: Environment name is required." >&2
    exit 1
fi

if [[ ! "$ENV" =~ ^[a-zA-Z0-9_-]+$ ]]; then
    echo "Error: Invalid environment name '$ENV'. Use only letters, numbers, hyphens, and underscores." >&2
    exit 1
fi

# Check if logged in
if ! gcloud auth list --format="value(account)" | grep -q "@"; then
    echo "Please login first:"
    gcloud auth login
fi

echo "Environment: $ENV"
echo "Select an option:"
echo "1. Create NEW Project"
echo "2. Use EXISTING Project"
read -r -p "Enter choice [1/2]: " CHOICE

if [ "$CHOICE" == "1" ]; then
    read -r -p "Enter New Project ID for $ENV (unique): " PROJECT_ID
    echo "Creating project $PROJECT_ID..."
    gcloud projects create "$PROJECT_ID"
    echo "Setting project..."
    gcloud config set project "$PROJECT_ID"

    # Link billing (User needs to do this manually usually on free trial, but we can prompt)
    echo "⚠️  IMPORTANT: You must enable billing for this project manually in the console: https://console.cloud.google.com/billing/linkedaccount?project=$PROJECT_ID"
    read -r -p "Press Enter after you have enabled billing..."
else
    read -r -p "Enter Existing Project ID for $ENV: " PROJECT_ID
    gcloud config set project "$PROJECT_ID"
fi

if [[ -z "${PROJECT_ID:-}" ]]; then
    echo "Error: Project ID is required." >&2
    exit 1
fi

# Enable Service Usage API first (needed to enable others)
echo "Enabling Service Usage API..."
gcloud services enable serviceusage.googleapis.com

# Region selection
read -r -p "Enter GCP Region (e.g., us-west1): " REGION

if [[ -z "$REGION" ]]; then
    echo "Error: Region is required." >&2
    exit 1
fi

# Create State Bucket with uniform bucket-level access, public access prevention, and versioning
BUCKET_NAME="${PROJECT_ID}-tf-state"
if ! gcloud storage buckets describe "gs://${BUCKET_NAME}" > /dev/null 2>&1; then
    echo "Creating Terraform state bucket: $BUCKET_NAME..."
    gcloud storage buckets create "gs://${BUCKET_NAME}" \
      --location="$REGION" \
      --uniform-bucket-level-access \
      --public-access-prevention
    gcloud storage buckets update "gs://${BUCKET_NAME}" --versioning
else
    echo "Bucket $BUCKET_NAME already exists."
fi

echo ""
echo "✅ Setup Complete for $ENV!"
echo "-----------------------------------"
echo "Next Steps:"
echo "1. cd terraform"
echo "2. cp terraform.tfvars.example ${ENV}.tfvars"
echo "3. Update ${ENV}.tfvars with project_id=\"$PROJECT_ID\", region=\"$REGION\", and other secrets."
echo "4. Deploy: ./scripts/deploy.sh $ENV"
