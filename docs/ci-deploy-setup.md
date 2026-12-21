# CI/CD deploy setup (one time)

The deploy workflows are keyless: GitHub's OIDC token is exchanged for a deploy service account through Workload Identity Federation. No service account keys or secrets are stored in GitHub.

| Workflow | Trigger | GitHub environment | Deploys |
|---|---|---|---|
| `pr-checks.yml` | Every pull request into `main` (required check); also called by both deploy workflows | none | nothing |
| `deploy-demo.yml` | Every push to `main` (and manual) | `demo` | `hosting:demo,functions,firestore,storage` to `sv-smart-aide-demo` |
| `deploy-production.yml` | Manual only, from `main`, typing `deploy production` | `production` (required reviewers) | `functions,firestore:rules,firestore:indexes,storage,hosting:prod` (or hosting / functions only) to `smart-hands-live` |

Both deploy jobs run the full PR checks first, rebuild the bundle, run the bundle-isolation check on exactly what they deploy, check that their settings point at the right project, and finish with a smoke test.

## 1. Google Cloud (Cloud Shell, as Owner of both projects)

Copy `scripts/ci/setup-github-deploy.sh` into Cloud Shell and run `bash setup-github-deploy.sh`. Per project it first enables the APIs the setup and the deploys need: IAM, IAM Service Account Credentials, Security Token Service, Cloud Resource Manager, and **Cloud Billing** (`firebase deploy` reads the project's billing info before deploying functions, and the deploy account cannot enable APIs itself). Then, only inside that project, it creates:

- Workload Identity pool `github` with OIDC provider `smart-hands-ops-live`, accepting only tokens where `repository == siliconvalley89/smart-hands-ops-live`, `environment` is that project's GitHub environment, and `ref == refs/heads/main`;
- service account `github-deploy-demo@sv-smart-aide-demo…` or `github-deploy-prod@smart-hands-live…` with project-level deploy roles in its own project only;
- `roles/iam.workloadIdentityUser` on that account for `repo:siliconvalley89/smart-hands-ops-live:environment:<env>` only;
- `roles/iam.serviceAccountUser` on the functions runtime account and on the App Engine default account (`<project>@appspot.gserviceaccount.com`, if it exists) only. `firebase deploy` checks actAs on the App Engine account before any functions deploy, even for 2nd gen functions.

Roles granted (each in its own project): Firebase Hosting Admin, Cloud Functions Admin, Cloud Run Admin, Cloud Scheduler Admin, Firebase Rules Admin, Cloud Datastore Index Admin (the CLI checks index permissions for any `firestore` target, including `firestore:rules` alone), Secret Manager Viewer (cannot read secret values), Artifact Registry Reader, Firebase Viewer, Service Usage Consumer; both environments also need Cloud Storage for Firebase Viewer to discover the default bucket when deploying Storage rules. If the existing production deploy account was created without that role, an administrator must grant `roles/firebasestorage.viewer` on `smart-hands-live` to `github-deploy-prod@smart-hands-live.iam.gserviceaccount.com` before approving the deployment. The script ends by listing which deploy accounts appear in each project's IAM policy: each project must show only its own.

Also once, for production (asks to confirm):

```sh
firebase functions:artifacts:setpolicy --project smart-hands-live
```

Without a cleanup policy the CLI reports the functions deploy as failed even when it succeeded.

## 2. GitHub (Settings → Environments)

**`demo`**
- Deployment branches and tags: Selected branches → `main`
- No reviewers
- Environment variables:
  - `GCP_WORKLOAD_IDENTITY_PROVIDER` = `projects/1058522490795/locations/global/workloadIdentityPools/github/providers/smart-hands-ops-live`
  - `GCP_DEPLOY_SERVICE_ACCOUNT` = `github-deploy-demo@sv-smart-aide-demo.iam.gserviceaccount.com`

**`production`**
- Required reviewers: the people allowed to approve production deploys
- Deployment branches and tags: Selected branches → `main`
- Environment variables:
  - `GCP_WORKLOAD_IDENTITY_PROVIDER` = `projects/859653333476/locations/global/workloadIdentityPools/github/providers/smart-hands-ops-live`
  - `GCP_DEPLOY_SERVICE_ACCOUNT` = `github-deploy-prod@smart-hands-live.iam.gserviceaccount.com`

The variables are environment variables, not repository variables, so a job only sees the account for its own environment. No secrets are needed.

## Notes

- The Firebase CLI needs a Secret Manager value for every secret the functions declare, in the project being deployed. Production declares the 10 shared secrets; demo declares those plus `DEMO_ACCESS_CODE`, which is declared inside the `isDemo()` block so production never asks for it. `npm run check:functions` (part of the PR check) fails if either project's declarations change, so a new secret is set in both projects before it reaches a deploy.

- A functions deploy that would delete a function (removed from the source) stops in non-interactive mode; delete it deliberately with `firebase functions:delete`.
- If a deploy ever adds a function that uses a secret for the first time, the CLI must grant the runtime account access to that secret, which needs Secret Manager Admin. Grant it once by hand (or deploy that change locally) rather than giving CI that role.
- If a first run fails on a permission, the error names it; add only that role to the account in that project.
