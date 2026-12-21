# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) (or [oxc](https://oxc.rs) when used in [rolldown-vite](https://vite.dev/guide/rolldown)) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.

## Billing data isolation

Job fees and consumable prices are stored in the `jobBilling` collection, which is readable only by admins and the job's client. Consumable descriptions and quantities live in each job's `consumables` subcollection; assigned technicians may manage those fields but cannot read or write prices.

## Environments

Firebase settings come from Vite mode files, not source code:

| Command | Mode file | Firebase project |
|---|---|---|
| `npm run dev` | `.env.development` | production (same as before) |
| `npm run build` | `.env.production` | production |
| `npm run dev:demo` / `npm run build:demo` | `.env.demo` | demo |

The build fails if the mode, `VITE_APP_ENV` and project ID don't match (`config/envGuard.js`). Demo builds ship no push-notification service worker and are kept out of search engines (`robots.txt`, a noindex meta tag, and an `X-Robots-Tag` header on the demo hosting target).

`.firebaserc` has no default project, so every deploy must name one. Hosting is split into a `prod` target (site `smart-hands-live`) and a `demo` target (site `sv-smart-aide-demo`), so a hosting deploy must also name its target:

- Production: `npm run build && firebase deploy -P prod --only functions,firestore:rules,firestore:indexes,storage,hosting:prod` (the production workflow includes Storage rules; see docs/ci-deploy-setup.md for the required project-scoped deploy permission)
- Demo: `npm run build:demo && firebase deploy -P demo --only functions,firestore,storage,hosting:demo`

Outside production, Cloud Functions never send email, push notifications, SMS or payments (`functions/outbound.js`); they record a simulated send in `demoOutbox` instead, with the channel, summary, timestamp and each recipient's name and address. In the demo, recipients see these as "Demo Mode" toasts and admins get a **Simulated sends** tab listing all of them (demo builds only; resets clear the log).

## Pull request checks

`.github/workflows/pr-checks.yml` runs on every pull request into `main`: lint, unit tests, Firestore and Storage rules tests in the emulators, the production and demo builds, and `npm run check:bundle -- <production|demo>` after each build. The bundle check fails if a build contains the other environment's Firebase identifiers, if the production build contains any demo code, assets or no-index markers, or if the demo build is missing them. The workflow uses no credentials or secrets and never deploys.

### Deploy workflows

`deploy-demo.yml` deploys `main` to the demo project on every merge; `deploy-production.yml` deploys production only when started by hand from `main` and approved by a `production` environment reviewer. Both run the PR checks first and authenticate through Workload Identity Federation (no keys). One-time setup: [docs/ci-deploy-setup.md](docs/ci-deploy-setup.md).

### Demo end-to-end checks (local)

`npm run test:e2e:demo` runs `tests/e2e/*.e2e.mjs` in the Firebase emulators under the demo project ID (needs `functions/node_modules` and Java). They cover access-code lockout, persona sign-in, seeding and resets, seeded photos and their delete permissions, the simulated sends log, tenant isolation, and that every persona loads without listener errors or the "Unable to load job billing data." banner, including across persona switches and resets. Each script refuses to run unless Firestore, Auth and Storage point at local emulators. They are not part of the credential-free PR check.

## Demo environment

The demo build shows a persistent **DEMO ENVIRONMENT** banner and replaces the password login with a shared access code and one-click personas (Admin, Admin Assistant, Technician, Senior Consultant, Client). These functions exist only in the demo project:

- `demoSignIn`: checks the shared code (constant-time, 5 wrong codes lock an IP for 15 minutes), returns the persona list or a sign-in token for a fixed persona. The request can never name a UID, email or role.
- `resetDemoData`: admin-only **Reset demo data** button in the banner.
- `nightlyDemoReset`: resets every day at 02:00 Pacific.

A reset wipes the demo data and re-seeds the fictional dataset in `functions/demo/seedData.js` with dates relative to now: 26 jobs across every status, billing and payments, quotes (Draft, Sent, Accepted), maintenance contracts, reschedule requests (Open, Approved, Declined), website reviews, job chat, attachments and before/after photos. The photos and sample PDFs are generated illustrations in `functions/demo/media/` (regenerate with `make-demo-photos.ps1` and `make-demo-files.mjs`); each reset wipes the demo bucket and re-uploads them under `jobs/{jobId}/`, so the production Storage rules apply to them like any upload. Each reset also saves the invoice PDF for every seeded signed-off job (`invoices/{jobId}.pdf`, watermarked, fictional bank details) so clients can use **Download invoice** straight away; it uses the app's own layout (`src/lib/invoiceLayout.js`, copied into `functions/demo/` by `npm run sync:demo-invoice` and checked by a unit test). Seeded field jobs start with "Allow check-in from anywhere" ticked, so technicians can check in and out away from the fictional sites; untick it on a job to show the 1,000 ft geofence. Firestore triggers skip auto-assignment, notifications, stock sync and audit entries for the reset's own writes. The first correct access code on an empty demo project seeds it.

One-time demo project setup:

1. Set the shared code (never commit it): `firebase functions:secrets:set DEMO_ACCESS_CODE --project sv-smart-aide-demo`
2. Let functions mint sign-in tokens: in Google Cloud IAM, grant the default compute service account (`<project-number>-compute@developer.gserviceaccount.com`) the **Service Account Token Creator** role on itself, and enable the IAM Service Account Credentials API.
3. In Firebase Authentication, disable the Email/Password provider: demo sign-in uses custom tokens only.
4. Allow the demo site to download Storage files (photo downloads use direct reads, which need CORS). In Cloud Shell, from a copy of this repo:
   `gcloud storage buckets update gs://sv-smart-aide-demo.firebasestorage.app --cors-file=storage-cors.demo.json`

Production document downloads use the same authenticated Storage SDK as direct photo downloads. Verify the production bucket's CORS configuration permits GET from the production hosting origin; this is bucket configuration, separate from Storage security rules. Do not use a wildcard origin.

Demo builds also swap in DEMO-banded icons and a manifest named "SV Smart Aide DEMO" (regenerate the icons with `scripts/demo/make-demo-icons.ps1`), and demo invoice PDFs carry a "DEMO — NOT A REAL INVOICE" watermark with the bank block labelled as fictional. There are four client personas in two companies. Example Compute has three people who share its jobs: Casey and Jamie are managers and Taylor is a team member, so the demo shows what a team member can and can't do. Sample Ridge Labs has one person, to show that each company sees only its own jobs.
