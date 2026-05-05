#!/usr/bin/env bash
# =============================================================================
# deploy_cron.sh — Rule 13: Nightly Reflection Cloud Scheduler Setup
#
# Creates a Cloud Scheduler job that triggers POST /api/internal/reflect
# at 02:00 AM UTC every night for all companies.
#
# Prerequisites:
#   - gcloud CLI authenticated with project owner permissions
#   - Cloud Run service already deployed
#   - Cloud Scheduler API enabled: gcloud services enable cloudscheduler.googleapis.com
#
# Usage:
#   chmod +x deploy_cron.sh
#   CLOUD_RUN_URL=https://your-backend-url.run.app ./deploy_cron.sh
# =============================================================================

set -euo pipefail

PROJECT_ID="${GOOGLE_CLOUD_PROJECT:-$(gcloud config get-value project)}"
REGION="${GOOGLE_CLOUD_REGION:-us-central1}"
CLOUD_RUN_URL="${CLOUD_RUN_URL:?Set CLOUD_RUN_URL to your Cloud Run backend URL}"
SERVICE_ACCOUNT_NAME="dante-scheduler"
SERVICE_ACCOUNT="${SERVICE_ACCOUNT_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
JOB_NAME="dante-nightly-reflection"

echo "🔧 Project:   ${PROJECT_ID}"
echo "🔧 Region:    ${REGION}"
echo "🔧 Target:    ${CLOUD_RUN_URL}/api/internal/reflect"

# ── Step 1: Create scheduler service account if it doesn't exist ──────────────
if ! gcloud iam service-accounts describe "${SERVICE_ACCOUNT}" --project="${PROJECT_ID}" &>/dev/null; then
  echo "▶ Creating service account ${SERVICE_ACCOUNT}..."
  gcloud iam service-accounts create "${SERVICE_ACCOUNT_NAME}" \
    --display-name="Dante Cloud Scheduler" \
    --project="${PROJECT_ID}"
else
  echo "✅ Service account already exists: ${SERVICE_ACCOUNT}"
fi

# ── Step 2: Grant the scheduler SA permission to invoke Cloud Run ─────────────
echo "▶ Granting Cloud Run invoker role to ${SERVICE_ACCOUNT}..."
gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
  --member="serviceAccount:${SERVICE_ACCOUNT}" \
  --role="roles/run.invoker" \
  --quiet

# ── Step 3: Enable Cloud Scheduler API ────────────────────────────────────────
echo "▶ Ensuring Cloud Scheduler API is enabled..."
gcloud services enable cloudscheduler.googleapis.com --project="${PROJECT_ID}"

# ── Step 4: Create or update the cron job ─────────────────────────────────────
# We use `jobs create` and fall back to `jobs update` if it already exists.
JOB_BODY='{"company_id":"all"}'

create_or_update_job() {
  local action="$1"  # "create" or "update"
  gcloud scheduler jobs "${action}" http "${JOB_NAME}" \
    --project="${PROJECT_ID}" \
    --location="${REGION}" \
    --schedule="0 2 * * *" \
    --time-zone="UTC" \
    --uri="${CLOUD_RUN_URL}/api/internal/reflect" \
    --http-method=POST \
    --message-body="${JOB_BODY}" \
    --headers="Content-Type=application/json" \
    --oidc-service-account-email="${SERVICE_ACCOUNT}" \
    --oidc-token-audience="${CLOUD_RUN_URL}" \
    --attempt-deadline="10m" \
    --quiet
}

if gcloud scheduler jobs describe "${JOB_NAME}" \
    --project="${PROJECT_ID}" --location="${REGION}" &>/dev/null; then
  echo "▶ Job already exists. Updating..."
  create_or_update_job "update"
else
  echo "▶ Creating scheduler job..."
  create_or_update_job "create"
fi

echo ""
echo "✅ Cloud Scheduler job '${JOB_NAME}' configured successfully."
echo "   Schedule: 02:00 AM UTC daily"
echo "   Target:   ${CLOUD_RUN_URL}/api/internal/reflect"
echo ""
echo "   To trigger manually for testing:"
echo "   gcloud scheduler jobs run ${JOB_NAME} --location=${REGION}"
