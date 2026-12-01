#!/usr/bin/env bash
# One-time setup for the GitHub Actions deploy workflows (keyless, via Workload Identity Federation).
# Run in Google Cloud Shell as an Owner of BOTH projects:   bash setup-github-deploy.sh
#
# Per project it creates, inside that project only:
#   - a Workload Identity pool "github" + OIDC provider "smart-hands-ops-live" that accepts only
#     GitHub tokens from this repository, from the matching GitHub Environment, on refs/heads/main;
#   - a deploy service account with project-level deploy roles in that project and nothing else;
#   - impersonation rights on that service account for exactly that repo + environment.
# Nothing is granted across projects: the demo account has no role in production and vice versa.
# Safe to re-run: existing resources are kept, role bindings are idempotent.
set -euo pipefail

REPO="siliconvalley89/smart-hands-ops-live"
POOL="github"
PROVIDER="smart-hands-ops-live"

# Roles both deploy accounts need (project-scoped):
COMMON_ROLES=(
  roles/firebasehosting.admin        # Hosting releases
  roles/cloudfunctions.admin         # create/update/delete functions; new HTTP functions need setIamPolicy
  roles/run.admin                    # 2nd gen functions run on Cloud Run: re-apply public invoker on HTTP functions
  roles/cloudscheduler.admin         # scheduled functions' Cloud Scheduler jobs
  roles/firebaserules.admin          # Firestore (and Storage) security rules
  roles/secretmanager.viewer         # check function secrets exist (cannot read secret values)
  roles/artifactregistry.reader      # build-image cleanup policy check
  roles/firebase.viewer              # read the Firebase project and its config
  roles/serviceusage.serviceUsageConsumer  # check required APIs are enabled
  roles/datastore.indexAdmin         # firebase deploy checks datastore.indexes.* for any firestore target,
                                     # including production's firestore:rules-only deploy
)
# Extra roles only the demo deploy needs (it also deploys Storage rules):
DEMO_EXTRA_ROLES=(
  roles/firebasestorage.viewer       # find the default bucket for storage.rules
)

setup_project() {
  local project_id="$1" environment="$2" sa_name="$3"; shift 3
  local roles=("$@")
  local project_number sa
  project_number="$(gcloud projects describe "$project_id" --format='value(projectNumber)')"
  sa="${sa_name}@${project_id}.iam.gserviceaccount.com"
  echo "=== ${project_id} (${project_number}) -> GitHub environment '${environment}'"

  # cloudbilling: firebase deploy reads the project's billing info (Blaze check) before a
  # functions deploy, and the deploy account cannot enable APIs itself.
  gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com \
    cloudresourcemanager.googleapis.com cloudbilling.googleapis.com --project "$project_id"

  gcloud iam workload-identity-pools describe "$POOL" --project "$project_id" --location global >/dev/null 2>&1 ||
    gcloud iam workload-identity-pools create "$POOL" --project "$project_id" --location global \
      --display-name "GitHub Actions"

  gcloud iam workload-identity-pools providers describe "$PROVIDER" --project "$project_id" --location global \
      --workload-identity-pool "$POOL" >/dev/null 2>&1 ||
    gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --project "$project_id" --location global \
      --workload-identity-pool "$POOL" \
      --display-name "GitHub Actions OIDC" \
      --issuer-uri "https://token.actions.githubusercontent.com" \
      --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.environment=assertion.environment,attribute.ref=assertion.ref" \
      --attribute-condition "assertion.repository == '${REPO}' && assertion.environment == '${environment}' && assertion.ref == 'refs/heads/main'"

  gcloud iam service-accounts describe "$sa" --project "$project_id" >/dev/null 2>&1 ||
    gcloud iam service-accounts create "$sa_name" --project "$project_id" \
      --display-name "GitHub Actions deploy (${environment})"

  for role in "${roles[@]}"; do
    gcloud projects add-iam-policy-binding "$project_id" --member "serviceAccount:${sa}" --role "$role" \
      --condition None --quiet >/dev/null
    echo "  granted ${role}"
  done

  # Deploying functions needs actAs on the functions' runtime account only, not project-wide.
  gcloud iam service-accounts add-iam-policy-binding "${project_number}-compute@developer.gserviceaccount.com" \
    --project "$project_id" --member "serviceAccount:${sa}" --role roles/iam.serviceAccountUser --quiet >/dev/null
  echo "  granted roles/iam.serviceAccountUser on the functions runtime account"

  # `firebase deploy` also checks actAs on the App Engine default account before any functions
  # deploy (lib/commands/deploy.js -> checkServiceAccountIam), even for 2nd gen functions.
  local appspot_sa="${project_id}@appspot.gserviceaccount.com"
  if gcloud iam service-accounts describe "$appspot_sa" --project "$project_id" >/dev/null 2>&1; then
    gcloud iam service-accounts add-iam-policy-binding "$appspot_sa" \
      --project "$project_id" --member "serviceAccount:${sa}" --role roles/iam.serviceAccountUser --quiet >/dev/null
    echo "  granted roles/iam.serviceAccountUser on ${appspot_sa}"
  else
    echo "  note: ${appspot_sa} does not exist; the CLI's actAs check skips it"
  fi

  # Only this repo's jobs running in this GitHub Environment may impersonate the deploy account.
  gcloud iam service-accounts add-iam-policy-binding "$sa" --project "$project_id" \
    --role roles/iam.workloadIdentityUser \
    --member "principal://iam.googleapis.com/projects/${project_number}/locations/global/workloadIdentityPools/${POOL}/subject/repo:${REPO}:environment:${environment}" \
    --quiet >/dev/null

  echo "  GitHub environment '${environment}' variables:"
  echo "    GCP_WORKLOAD_IDENTITY_PROVIDER = projects/${project_number}/locations/global/workloadIdentityPools/${POOL}/providers/${PROVIDER}"
  echo "    GCP_DEPLOY_SERVICE_ACCOUNT     = ${sa}"
}

setup_project sv-smart-aide-demo demo github-deploy-demo "${COMMON_ROLES[@]}" "${DEMO_EXTRA_ROLES[@]}"
setup_project smart-hands-live production github-deploy-prod "${COMMON_ROLES[@]}"

echo
echo "=== Isolation check: each deploy account must appear only in its own project's IAM policy"
for project in sv-smart-aide-demo smart-hands-live; do
  echo "--- ${project}:"
  gcloud projects get-iam-policy "$project" --flatten 'bindings[].members' \
    --filter 'bindings.members:github-deploy-' --format 'value(bindings.members)' | sort -u
done
