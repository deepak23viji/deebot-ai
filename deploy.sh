#!/usr/bin/env bash
set -euo pipefail

# Never default to the AI Studio-managed internal project (helical-essence-x6shk),
# since personal Google accounts do not have IAM permissions on it.
PROJECT_ID="${FIREBASE_PROJECT_ID:-}"

if [ -z "$PROJECT_ID" ]; then
  echo "==> Finding your Google Cloud projects..."
  mapfile -t PROJECTS < <(gcloud projects list --format='value(projectId)')

  if [ "${#PROJECTS[@]}" -eq 0 ]; then
    echo "No Google Cloud project found for this account."
    echo "Create one first at https://console.cloud.google.com/projectcreate"
    echo "or run: gcloud projects create my-deebot-ai --name='Deebot AI'"
    exit 1
  elif [ "${#PROJECTS[@]}" -eq 1 ]; then
    PROJECT_ID="${PROJECTS[0]}"
    echo "==> Using your project: $PROJECT_ID"
  else
    echo "Available projects:"
    for i in "${!PROJECTS[@]}"; do
      echo "  [$((i+1))] ${PROJECTS[$i]}"
    done
    read -rp "Enter the number of the project to deploy to: " CHOICE
    IDX=$((CHOICE - 1))
    PROJECT_ID="${PROJECTS[$IDX]}"
  fi
fi

REGION="${CLOUD_RUN_REGION:-us-central1}"
SERVICE="${CLOUD_RUN_SERVICE:-deebot-ai}"

echo "==> Setting Google Cloud project to: $PROJECT_ID"
gcloud config set project "$PROJECT_ID"

echo "==> Enabling required Google Cloud services..."
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  firestore.googleapis.com \
  secretmanager.googleapis.com

if ! gcloud secrets describe GEMINI_API_KEY >/dev/null 2>&1; then
  echo ""
  read -rsp "Paste your GEMINI_API_KEY (from Google AI Studio) and press Enter: " GEMINI_KEY
  echo ""
  if [ -z "$GEMINI_KEY" ]; then
    echo "Error: GEMINI_API_KEY cannot be empty."
    exit 1
  fi
  printf '%s' "$GEMINI_KEY" | gcloud secrets create GEMINI_API_KEY --data-file=-
else
  echo "==> GEMINI_API_KEY secret already exists."
fi

PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
COMPUTE_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"

echo "==> Granting Firestore & Secret Manager access to Cloud Run service account..."
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${COMPUTE_SA}" \
  --role="roles/datastore.user" >/dev/null

gcloud secrets add-iam-policy-binding GEMINI_API_KEY \
  --member="serviceAccount:${COMPUTE_SA}" \
  --role="roles/secretmanager.secretAccessor" >/dev/null

echo "==> Installing dependencies, type-checking, and building..."
npm install
npm run lint
npm run build

echo "==> Building container and deploying to Cloud Run..."
gcloud builds submit --config cloudbuild.yaml \
  --substitutions="_REGION=${REGION},_SERVICE=${SERVICE}"

SERVICE_URL="$(gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)')"
echo ""
echo "==> Done! Your cloud app is live at: $SERVICE_URL"
echo "==> Health check: ${SERVICE_URL}/api/health"
echo ""
echo "Note: To sync Auth/Firestore directly to '$PROJECT_ID', enable Firebase & Firestore"
echo "in https://console.firebase.google.com and deploy firestore.rules with:"
echo "  npx --yes firebase-tools deploy --only firestore:rules --project $PROJECT_ID"
