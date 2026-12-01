# SV Smart Aide — Development Roadmap

_Last updated: 2026-12-01_

**Status: complete.** Milestone A and Milestone B (B1–B5) are done. The demo runs on `https://demo.smarth.tech`, auto-deployed from `main`; production deploys stay manual behind reviewer approval.

- [x] **B5: QA dry run** (2026-12-01). All six personas walked through on `demo.smarth.tech` after a reset: tenant isolation between the two clients, the checkout photo gate, check-in from anywhere, seeded client invoice downloads, simulated payments, quote acceptance, the Simulated sends log and the final reset, with no console errors and no billing-banner regressions. Rough edges found while preparing it (geofence override and seeded invoice PDFs) were fixed first.

---

## Milestone: Demo Environment

### Objective

Run a separate demo copy of SV Smart Aide for live sales demos, promo videos and client onboarding tutorials. Production data must never be at risk or on screen. The demo should behave like production, with the same UI, Firestore/Storage rules and Cloud Functions, but it:

- runs in its own Firebase project, with no IAM, secret, service-account or data path back to production;
- contains only fictional data and can be reset to a known state at any time;
- never sends a real email, push notification, SMS or payment. It shows what would have been sent instead.

Delivery is split in two: **Milestone A, a video-ready MVP (~4 days, ship first)** and **Milestone B, the remaining backlog**. See §3.

### Definition of done

- [x] `demo.smarth.tech` serves a build that can only talk to the `sv-smart-aide-demo` project.
- [x] A production build can't point at the demo project, and a demo build can't point at production. A build that tries fails at build time.
- [x] Every outbound integration (EmailJS, FCM, Stripe, Firebase Auth emails, website intake, Google Places, plus a stubbed SMS channel) is simulated in demo, and each simulated send shows a visible "Demo Mode" toast.
- [x] Search engines can't index the demo: `robots.txt` disallows everything, every page has `<meta name="robots" content="noindex, nofollow">`, and every response sends `X-Robots-Tag: noindex, nofollow`.
- [x] A shared demo access code gates the one-click role switcher (Admin, Admin Assistant, Technician, Senior Consultant, Client), and the switcher is always visible once unlocked.
- [x] A persistent **DEMO ENVIRONMENT** banner appears on every view, including the login screen and generated invoice PDFs.
- [x] An admin-only "Reset Demo Data" button and a nightly job both restore the canonical dataset.
- [x] CI deploys the demo automatically from `main`, and production deploys stay a separate, manual, protected step.

---

### 0. Brief vs. current codebase (read first)

The original brief described a schema that doesn't match this repo. This milestone is planned against **the code as it is today**:

| Brief says | Repo actually has | Impact on this milestone |
|---|---|---|
| `operations` collection, IDs `WO-XXXX` | `jobs` collection with subcollections `consumables`, `photos`, `files`, `payments`, `messages`, `clientMessages` | Seed and reset target `jobs/**`. |
| Pricing fields on the work order | Fees live in `jobBilling/{jobId}` (admin + owning client only). `billingMigrated: true` is required by the rules | Seeded jobs must set `billingMigrated: true` and have no embedded billing, or the rules hide them. |
| Statuses Pending → … → Invoiced, Paid | Job statuses: `Pending`, `Assigned`, `Dispatched`, `En Route`, `On Site`, `Ready for Signoff`, `Completed`. Invoice/payment state comes from `invoiceSent` + `jobs/{id}/payments` | Seed covers every real status plus invoiced, partly paid and paid variants. |
| `inventory` + `history` subcollection | `parts` + `stockEvents`. Serial-number history comes from `lookupAssetHistory`, which queries `jobs` by `serialNumber` | Seed `parts`/`stockEvents` and give several jobs a shared `serialNumber` so asset history has something to show. |
| Top-level `consumables` (SKU stock) | Per-job `jobs/{id}/consumables`. Stock is synced to `parts` by `syncPartStockOnConsumableWrite` | Seed `parts` first, then job consumables. |
| `company_settings/billing_details` | `invoiceBilling/invoice_details` (read by `src/lib/invoice.js`) | Seed dummy bank details there. |
| Roles `admin`/`tech`/`client` + PIN | `admin`, `adminAssistant`, `tech`, `seniorConsultant`, `client` as custom claims synced from `users/{uid}` by `syncRoleClaim`. Email/password sign-in. Techs and clients need `email_verified == true` | Demo accounts must have verified emails and role claims. There's no PIN flow to demo. |
| Twilio SMS fallback, 5-minute sweep, `smsSent` | **Not in the code.** SMS consent is recorded (`smsConsents`), but nothing sends SMS | The outbound gateway reserves an `sms` channel stub. Twilio stays out of scope for this milestone. |
| — (not in brief) | **Stripe** Checkout + `stripeWebhook` (real money), **Cloudflare Turnstile**, **Google Places** reviews, public website endpoints (`createJobFromWebsite`, `submitWebsiteReview`, `listApprovedReviews`), and **Firebase Auth's own emails** (password reset) | All of these need guards too (§1, Phase 2). |
| Separate `.env.production` / `.env.demo` | Firebase config is **hardcoded** in `src/firebase.js`, `public/firebase-messaging-sw.js` and `functions/scripts/backfill-role-claims.js`. `.firebaserc` has a single `default` alias pointing at production | Phase 0 removes these before anything else. |
| CI/CD | No CI exists. Deploys are manual `firebase deploy` | Phase 7 adds it. |

---

### 1. Implementation phases & tasks

Items tagged **[MVP]** belong to Milestone A. Everything else is Milestone B.

#### Phase 0 — Environment-driven configuration (prerequisite) [MVP]

Today every build is production because the project ID is compiled in. Fix that first.

- [x] Move `firebaseConfig` and `VAPID_KEY` in `src/firebase.js` to `import.meta.env.VITE_FIREBASE_*` variables.
- [x] Add Vite mode files:
  - `.env.production`: `VITE_APP_ENV=production`, prod Firebase web config. This config is public by design, so committing it is acceptable.
  - `.env.demo`: `VITE_APP_ENV=demo`, demo Firebase web config.
  - `.env.local` (git-ignored) for emulator work.
  - Scripts: `build` → `vite build --mode production`, `build:demo` → `vite build --mode demo`.
- [x] Add a **build-time guard** (a small Vite plugin in `vite.config.js`) that fails the build if:
  - `VITE_APP_ENV=demo` and `VITE_FIREBASE_PROJECT_ID !== 'sv-smart-aide-demo'`, or
  - `VITE_APP_ENV=production` and `VITE_FIREBASE_PROJECT_ID` is the demo project, or
  - `VITE_APP_ENV` is missing or unknown.
- [x] Add a matching **runtime guard** in `src/firebase.js` that throws before `initializeApp` on the same mismatch. This covers anyone who skips the plugin.
- [x] Generate `firebase-messaging-sw.js` at build time from a template instead of hardcoding the production config. In demo mode, don't emit or register the service worker at all (see Phase 2).
- [x] Make `functions/scripts/backfill-role-claims.js` take the project from `--project` and refuse to run without it.
- [x] Change `.firebaserc` to explicit aliases `prod` and `demo`, and **remove `default`**, so a bare `firebase deploy` errors instead of silently hitting production. Update the README deploy line to `firebase deploy -P prod ...`.

#### Phase 1 — Isolated Firebase project [MVP]

- [x] Create GCP/Firebase project `sv-smart-aide-demo` on the Blaze plan (needed for Functions and Scheduler). Set a **billing budget alert** (e.g. $25/month) and cap Functions `maxInstances` low. _(Done: Blaze with a budget alert. Functions keep the default instance limits; only `demoSignIn` is capped at 5.)_
- [x] Enable Firestore (same region as prod), Storage (default bucket) and Cloud Functions (Node 22).
- [x] Auth: **don't enable the Email/Password provider.** Demo sign-in uses custom tokens only (Phase 4). That makes it impossible for Firebase Auth to send password-reset or verification emails from demo. Set authorized domains to the demo host only. _(Done: no sign-in providers enabled. Custom-token sign-in does not use authorized domains.)_
- [x] Hosting: a new project has **no Hosting site until you create one explicitly**:
  ```sh
  firebase hosting:sites:create sv-smart-aide-demo --project sv-smart-aide-demo
  firebase target:apply hosting demo sv-smart-aide-demo --project sv-smart-aide-demo
  ```
  Site IDs are globally unique. If `sv-smart-aide-demo` is taken, choose another ID (e.g. `sv-smart-aide-demo-app`) and use it in both commands. Then convert `firebase.json` `hosting` into an array with `"target": "demo"` and `"target": "prod"` entries, and connect `demo.smarth.tech` under Hosting → Custom domains (DNS TXT/A records at the `smarth.tech` registrar).
- [x] Block search indexing in demo (see also Phase 5):
  - demo hosting entry adds header `X-Robots-Tag: noindex, nofollow` on `**`;
  - demo build ships `robots.txt` with `User-agent: *` / `Disallow: /`. The production build must not ship that file.
- [x] Keep the production CSP and security headers on the demo hosting entry.
- [x] Use a separate `manifest.webmanifest` name/short_name ("SV Smart Aide DEMO") and icon, so an installed demo PWA can't be mistaken for the real app.
- [x] IAM: list who holds roles on demo. **No service account from either project gets any role on the other.** _(Done: `scripts/ci/setup-github-deploy.sh` ends with a per-project isolation check.)_

#### Phase 2 — Kill switches (frontend + Cloud Functions) [MVP]

Use one rule everywhere: **real outbound sends happen only when the running project is on an allowlist (the production project).** Anything else, including demo, the emulator, or a future staging project, gets simulation. This fails closed: a new project is safe by default.

**Cloud Functions**

- [x] Add `functions/environment.js`:
  - `const PROJECT_ID = process.env.GCLOUD_PROJECT || JSON.parse(process.env.FIREBASE_CONFIG || '{}').projectId`. If neither is set, treat it as not live.
  - `LIVE_PROJECTS = [<production project ID>]`
  - `isLive()`, `isDemo()` (`PROJECT_ID === 'sv-smart-aide-demo'`)
- [x] Add `functions/outbound.js`: a single gateway every external send goes through. In live mode it calls the real provider. Otherwise it writes a `demoOutbox/{id}` document (`channel`, `template`, `recipientUid` if known, `summary` such as "Status email: Job moved to En Route", `createdAt`) and logs `Demo Mode: <channel> simulated — no message sent`.
  - Channels: `email` (EmailJS), `push` (FCM), `payment` (Stripe), `external_fetch` (Google Places), and `sms`.
  - **`sms` is a stub only.** It always simulates and has no live implementation. Twilio isn't implemented in this milestone. When it's built later, it must plug into this channel so the allowlist applies automatically.
- [x] Route every existing call site through the gateway:
  - `sendEmailJs` (status emails, invoice emails on sign-off, `resendInvoiceEmail`, quote emails, reschedule-decision emails, `sendPaymentReminders`)
  - both `getMessaging().sendEachForMulticast` call sites (dispatch, admin, message and staff-status pushes)
  - Google Places fetch in `listApprovedReviews`: return canned fictional reviews in demo.
- [x] **Payments are fully simulated in demo (no Stripe test mode).** In demo, `createPaymentCheckout`:
  - doesn't create a Stripe client or call Stripe at all, and returns `{ simulated: true }` instead of a Checkout URL;
  - writes the same `jobs/{id}/payments` record the webhook would have written, tagged `demo: true`, so the balance and paid state update in the UI right away;
  - writes a `payment` `demoOutbox` entry, so the client shows **"Demo Mode: Payment simulated — no card charged"**.
  - `stripeWebhook` isn't exported in demo. Stripe test mode is deferred to a later milestone if prospects ever need to see the real Checkout page.
- [x] Don't export public website endpoints in demo: `createJobFromWebsite`, `submitWebsiteReview` and `listApprovedReviews` are exported only when `isLive()`. Their CORS lists point at the production marketing site, which should never write into demo. _(Done differently: they stay exported everywhere and answer 404 outside production, so a deploy can never delete them from production.)_
- [x] `createStaffAccount` / `deleteStaffAccount` in demo: allowed, so admin flows can be shown, but created users are tagged `demoCreated: true` (removed on reset). No invitation email is sent. _(Milestone B)_ _(Done differently: no tag needed; resets delete every account except the six personas, invitation emails are simulated, and persona accounts cannot be deleted.)_
- [x] Secrets in the demo project hold **placeholder values only** (`DEMO_DISABLED`), including both Stripe secrets. A real EmailJS key or Stripe key never enters demo Secret Manager. The only real demo secret is `DEMO_ACCESS_CODE` (Phase 4).
- [x] Scheduled functions: `sendPaymentReminders` and `createMaintenanceJobs` still run in demo, because they're good demo material, but their output goes through the gateway.

**Frontend**

- [x] Add `src/lib/appEnv.js` exporting `APP_ENV`, `IS_DEMO` and `IS_PROD`.
- [x] Skip FCM in demo: don't call `getMessaging`, don't register the service worker, and don't store FCM tokens.
- [x] Hide password reset and email/password sign-in in demo (replaced by the gated role switcher).
- [x] Pay button in demo: call `createPaymentCheckout`, and on `{ simulated: true }` skip the Stripe redirect and show the payment toast.
- [x] Add a `<DemoOutboxToasts>` listener on `demoOutbox` for the signed-in user (and all entries for admins) that shows toasts such as:
  - "Demo Mode: Email to client simulated — no message sent"
  - "Demo Mode: Push notification to technician simulated"
  - "Demo Mode: Payment simulated — no card charged"
- [x] Add a "Simulated notifications" panel in the admin view listing recent `demoOutbox` entries, useful for showing what the client would have received. _(Milestone B)_
- [x] Invoice PDFs (`src/lib/invoice.js`, jsPDF): in demo, add a diagonal **"DEMO — NOT A REAL INVOICE"** watermark and replace the bank block heading with "Sample bank details (fictional)". _(Milestone B)_

#### Phase 3 — Fictional seed dataset [MVP: minimal subset]

- ~~Put canonical fixtures in `functions/demo/fixtures/*.json` (inside `functions/`, so both the CLI seed script and the reset function deploy them), and a shared seeder in `functions/demo/seed.js`.~~ **Dropped:** the dataset is a JS module (`functions/demo/seedData.js`) built relative to now, and seeding always runs through the reset (`functions/demo/reset.js`); no JSON fixtures or seed CLI.
- [x] **All timestamps are relative to the moment of seeding** (e.g. `{ "offsetMinutes": -90 }`), so the scheduling board, SLA badges, Today's Jobs and payment reminders always look current on demo day.
- [x] **MVP subset:** 1 admin, 1 tech, 1 client, ~8 jobs covering each status, `jobBilling`, `invoiceBilling/invoice_details`, a few `parts`, and before/after photos on 2 jobs.
- [x] Full contents (schema matches the real rules): _(Done: 26 jobs, quotes, contracts, reschedules, reviews, chat, attachments, photos and saved invoices. Not seeded: `stockEvents`, which are internal unreadable markers, and `badges`, which the app generates from profile photos.)_
  - **`users` / `technicians`**: 1 admin, 1 admin assistant, 3 techs, 1 senior consultant, 3 client contacts across 2–3 client companies. Emails only on reserved domains (`@sv-demo.example`, RFC 2606). Phones from the fictional `555-0100–0199` range. Tech headshots are illustrations or licensed stock, never real staff.
  - **Client companies**: obviously fictional placeholders that can't be mistaken for real businesses: **"Example Compute Co. (Demo)"**, **"Sample Ridge Labs (Demo)"**, **"Placeholder Colo Group (Demo)"**. Real company names, trademarks or customers of the business are never used.
  - **`jobs`**: around 25–30 work orders covering every status (`Pending`, `Assigned`, `Dispatched`, `En Route`, `On Site`, `Ready for Signoff`, `Completed`), plus completed-and-invoiced, partially paid and fully paid variants. Includes check-in/out times, breaks, GPS points at plausible non-residential coordinates, `billingMigrated: true` and shared `serialNumber`s for asset history.
  - **Subcollections**: `consumables`, `photos` (+ objects in Storage), `files`, `payments`, `messages`, `clientMessages`.
  - **`jobBilling`**: flat and hourly examples.
  - **`invoiceBilling/invoice_details`**: routing `000000000`, account `0000000000`, SWIFT `DEMOUS00XXX`, bank name "Fictional Demo Bank".
  - **`parts` / `stockEvents`**: switches, optics, cable SKUs, with some below the reorder threshold to trigger low-stock alerts.
  - **`quotes`**: one `Draft`, one `Sent`, one `Accepted`.
  - **`maintenanceContracts`**, **`rescheduleRequests`** (Open/Approved/Declined), **`reviews`** (pending/approved), **`badges`**.
- [x] **Photos**: commit a small set of generic rack/cabling before/after images (original or licensed for commercial use, with no visible real logos, asset tags or people) under `functions/demo/media/`. The seeder uploads them to `jobs/{jobId}/...` paths in the demo bucket.
- [x] **Trigger safety while seeding.** Creating `jobs` docs fires `assignTechOnJobCreate`, `manageTechStatusOnJobCreated`, `notify*` and `auditJobWrites`. These would reassign or mutate seeded jobs. Seed docs carry `demoSeed: true`, and the create-triggers return early for `demoSeed` docs. _(Done differently: no `demoSeed` field; triggers skip writes committed while a reset runs, using each document's commit time, and deletes handled during or just after a reset.)_
- ~~CLI: `npm run demo:seed` (with `--wipe` to clear first), which runs `node functions/demo/seed-cli.js --project sv-smart-aide-demo` and **refuses** any other project ID. It also checks that the credentials' project matches. In the MVP, `demo:seed --wipe` is the reset between recording takes.~~ **Dropped:** the banner Reset button, the nightly reset and first-access seeding cover it; a laptop CLI would need Google Cloud credentials.

#### Phase 4 — Gated, sales-led demo access & one-click switcher [MVP: gate + 3 personas]

The demo is **sales-led and guided**, not open self-serve. Outside users must not be able to sign in and change data during a live call.

- [x] Fixed demo users created by the seeder with fixed UIDs (`demo-admin`, `demo-admin-assistant`, `demo-tech-1`, `demo-senior-consultant`, `demo-client-example`, `demo-client-sample`), with `emailVerified: true` and role claims set directly. Don't rely only on the `syncRoleClaim` trigger timing. _(Done: six personas, including a second client, Sample Ridge Labs.)_
- [x] **Shared demo access gate.** It's checked server-side and never shipped in the bundle:
  - secret `DEMO_ACCESS_CODE` in the demo project's Secret Manager, shared only with the sales team and rotated after any accidental share;
  - the login screen in demo first shows a single "Demo access code" field; persona cards appear only after the code is accepted;
  - every `demoSignIn` call carries the code. The function compares it in constant time and rejects it otherwise;
  - lockout: 5 wrong codes per IP in 15 minutes blocks that IP for 15 minutes (same transaction pattern as `websiteIntakeLimits`);
  - the accepted code is kept **in memory only** (no `localStorage`/cookies), so a page reload asks again.
- [x] Callable `demoSignIn({ persona, accessCode })`, **exported only when `isDemo()`**:
  - `persona` must be one of a hardcoded map (persona → UID). The request can't name a UID, email or role.
  - Returns `admin.auth().createCustomToken(uid)`, and the client calls `signInWithCustomToken`.
- [x] Persona cards: Admin, Admin Assistant, Technician, Senior Consultant, Client. Each has a one-line description of what that role can show. MVP ships Admin, Technician and Client.
- [x] Banner role switcher: sign out, call `demoSignIn(newPersona, accessCode)` with the in-memory code, then land on that role's home view.
- [x] Use two client personas from different companies, to show that client portal filtering works. _(Milestone B)_

#### Phase 5 — Persistent "DEMO ENVIRONMENT" indicator & no-index [MVP]

- [x] `<DemoBanner>` renders at the app root when `IS_DEMO`, above every view including login and the access-code screen:
  - fixed top bar, high-contrast amber/black diagonal stripes, text **"DEMO ENVIRONMENT — fictional data, no messages or payments are sent"**
  - not dismissible, but it can collapse to a compact pill for clean video framing
  - includes the role switcher and, for admins, a **Reset demo data** button (Milestone B)
- [x] **No-index in demo builds:** the Vite plugin from Phase 0 injects `<meta name="robots" content="noindex, nofollow">` into `index.html` and emits `robots.txt` (`User-agent: *` / `Disallow: /`) **only when `VITE_APP_ENV=demo`**. CI asserts the prod build contains neither (Phase 7).
- [x] Prefix `document.title` with `[DEMO]` and use a distinct favicon.
- [x] Production bundle check: `DemoBanner`, `demoSignIn`, the access-code screen and the persona list are tree-shaken out when `IS_DEMO` is false (gate them behind `import.meta.env.VITE_APP_ENV === 'demo'` so Vite removes the code).

#### Phase 6 — Demo data reset (Milestone B)

- [x] Add `resetDemo()` in `functions/demo/reset.js`:
  1. Take a lock (`systemMetadata/demoReset`, transaction, with a stale-lock timeout of about 10 minutes).
  2. `recursiveDelete` every demo collection: `jobs`, `jobBilling`, `invoiceBilling`, `parts`, `stockEvents`, `quotes`, `maintenanceContracts`, `rescheduleRequests`, `reviews`, `smsConsents`, `auditLog`, `demoOutbox`, `badges`, `technicians`, `users`, `websiteIntakeLimits`.
  3. Delete all objects in the demo Storage bucket.
  4. Delete Auth users tagged `demoCreated` and recreate or refresh the fixed personas.
  5. Re-run the shared seeder with "now" as the anchor time.
  6. Release the lock and write `systemMetadata/demoReset.lastResetAt`.
- [x] **Manual reset:** callable `resetDemoData`, admin role **and** `isDemo()`, exported only in demo, behind an admin-only **Reset demo data** button in the banner with a confirm dialog and a progress toast.
- [x] **Nightly reset:** scheduled `nightlyDemoReset` at 02:00 America/Los_Angeles, exported only in demo.
- ~~Keep `npm run demo:seed --wipe` as the laptop fallback right before a call (same project guard).~~ **Dropped:** see the seed CLI above.

#### Phase 7 — CI/CD (Milestone B)

There's no pipeline today. Add GitHub Actions:

- [x] `ci.yml` (every PR and push): `npm ci`, `npm run lint`, `npm run test:unit`, `npm run test:rules` (emulator, already set up), `npm run build` and `npm run build:demo`. _(Done as `pr-checks.yml`: every pull request, also called by both deploy workflows; required status check on `main`.)_
- [x] `deploy-demo.yml`: on push to `main`, build with `--mode demo` and `firebase deploy -P demo --only hosting:demo,functions,firestore,storage`. Runs in GitHub Environment `demo`.
- [x] `deploy-prod.yml`: manual (`workflow_dispatch`) or on version tag. Runs in GitHub Environment `production` with **required reviewers**. _(Done as `deploy-production.yml`: manual from `main` with a typed confirmation; no tag trigger.)_
- [x] Auth to GCP with **Workload Identity Federation**, one deployer service account per project. The demo deployer has **no IAM on the production project** and vice versa. Don't use JSON keys in GitHub Secrets.
- [x] Post-build assertions in CI:
  - the demo `dist/` contains the demo project ID, `noindex` meta and `robots.txt`, and **does not** contain the production project ID;
  - the production `dist/` **does not** contain the demo project ID, `demoSignIn`, `DEMO ENVIRONMENT`, a `noindex` meta tag or a `Disallow: /` `robots.txt`.
- [x] Post-deploy smoke test against the demo site: page loads, banner present, `robots.txt` disallows, `demoSignIn` rejects a wrong access code. _(Done; it sends a request with no access code instead of a wrong one, so it never counts toward the lockout.)_

---

### 2. Security rules & safeguards against cross-environment contamination

| Layer | Safeguard |
|---|---|
| **Project isolation** | Separate GCP/Firebase projects. No shared service accounts, no cross-project IAM, separate Storage buckets and Secret Managers. Demo deployers can't touch prod by IAM, not just by convention. |
| **Build** | Vite plugin + runtime check refuse a demo build pointing at prod (or the reverse). `.firebaserc` has no `default`, so every deploy needs an explicit `-P demo` or `-P prod`. |
| **CI** | Separate GitHub Environments. Production requires reviewer approval. Bundle-content assertions run in both directions. |
| **Functions runtime** | Outbound gateway sends for real only when the project ID is on the live allowlist (fail-closed). The SMS channel is a stub that always simulates. Demo-only functions (`demoSignIn`, `resetDemoData`, `nightlyDemoReset`) are exported only in demo **and** re-check `isDemo()` at runtime. Public website endpoints and `stripeWebhook` are exported only in prod. |
| **Payments** | Fully simulated in demo: no Stripe client, no Stripe key (placeholder secrets only), and payment records are tagged `demo: true`. |
| **Secrets** | The demo project holds placeholder secrets only, plus `DEMO_ACCESS_CODE`. Live keys are never copied into demo. |
| **Access** | Sales-led: a shared access code checked server-side (constant-time compare, per-IP lockout, never in the bundle or browser storage) gates every demo sign-in. Demo has Email/Password disabled (no Firebase Auth emails can go out) and custom-token sign-in for a fixed persona map only. Demo authorized domains = demo host only. Prod authorized domains don't include the demo host. |
| **Search indexing** | Demo only: `robots.txt` `Disallow: /`, `<meta name="robots" content="noindex, nofollow">`, and `X-Robots-Tag: noindex, nofollow` header. CI checks that none of these leak into the production build. |
| **Firestore / Storage rules** | **The same `firestore.rules` / `storage.rules` deploy to both projects**, so demo exercises real access control. The only addition is a `demoOutbox` match: read for the owning user/admin, `write: if false` (Admin SDK only). Seed and reset run via the Admin SDK and need no rule relaxation. |
| **Data hygiene** | Fixtures are 100% fictional: `.example` email domains, `555-01xx` phones, dummy bank numbers, placeholder company names marked "(Demo)", licensed/original photos. **Never export or import production Firestore/Storage into demo.** A unit test scans `functions/demo/fixtures` and fails on any email domain other than reserved test domains, any phone outside `555-01xx`, or any non-zero bank number. |
| **Seed / reset tooling** | CLI and functions refuse any project other than `sv-smart-aide-demo`, and check both the `--project` flag and the credential's project. |
| **Abuse / live-call safety** | Access gate + lockout, manual reset button, nightly reset, budget alert, low `maxInstances`. |
| **Visual** | Non-dismissible banner, `[DEMO]` title, distinct PWA name/icon, watermarked invoice PDFs. A recording or screenshot can't be mistaken for production. |

**Tests to add (Vitest / rules tests)**

- `environment.test.js`: `isLive()` is true only for the production project, false for demo, emulator and unknown IDs.
- `outbound.test.js`: in non-live mode, EmailJS, FCM, Stripe and fetch are never called and a `demoOutbox` record is produced. The `sms` channel never sends in any mode.
- `demoPayments.test.js`: in demo, `createPaymentCheckout` never constructs a Stripe client and writes a `demo: true` payment.
- `demoFixtures.test.js`: data-hygiene scan (above), and every seeded job satisfies `billingMigrated: true` with no embedded billing.
- `seedGuard.test.js`: seeder/reset throw for any project ID other than `sv-smart-aide-demo`.
- `demoSignIn.test.js`: wrong or missing access code rejected, lockout after 5 failures, unknown persona rejected, extra fields rejected, no export when not demo.
- `viteDemoPlugin.test.js`: demo build emits `robots.txt` + noindex meta, prod build emits neither, and mismatched env/project IDs fail the build.
- Rules test: `demoOutbox` can't be written by any client role.

---

### 3. Estimated effort & recommended build order

Estimates assume one developer familiar with the codebase.

#### Milestone A — Video-ready MVP (~4 days) · **do this first**

Goal: start recording promo videos and running guided sales demos safely.

| Order | Work | Effort |
|---|---|---|
| A1 | ✅ **Phase 0** — env-driven config, build/runtime guards, SW template, `.firebaserc` aliases | 0.5–1 day |
| A2 | ✅ **Phase 2 (core)** — `environment.js`, `outbound.js` with email/push/payment/external_fetch/sms-stub, all call sites routed, simulated payments, website endpoints and `stripeWebhook` not exported in demo, FCM skipped, toasts | 1.5 days |
| A3 | ✅ **Phase 1** — provision project, `hosting:sites:create` + `target:apply`, `demo.smarth.tech`, Auth (custom tokens only), placeholder secrets + `DEMO_ACCESS_CODE`, first deploy | 0.5 day |
| A4 | ✅ **Phase 3 (minimal)** — fixtures for 1 admin / 1 tech / 1 client, ~8 jobs across every status, billing, photos. `demo:seed --wipe` CLI with project guard | 0.5–1 day |
| A5 | ✅ **Phase 4 (minimal) + Phase 5** — access gate, `demoSignIn`, 3 persona cards, banner with role switcher, noindex meta + `robots.txt` | 0.5–1 day |
| | **Milestone A total** | **≈ 4 days (up to 5)** |

Order matters: **A2 must land before A3's first deploy.** Today's functions would send real email and push and create real Stripe sessions from any project that has the secrets.

#### Milestone B — Remaining backlog (~6–8 days)

| Order | Work | Effort |
|---|---|---|
| B1 | ✅ **Phase 6** — `resetDemoData` admin button + `nightlyDemoReset` | 1–1.5 days |
| B2 | ✅ **Phase 3 (full)** — complete dataset: all personas, 25–30 jobs, quotes, contracts, reschedules, reviews, parts/stock events, asset history | 2 days |
| B3 | ✅ **Phase 4/5 (full)** — remaining personas (Admin Assistant, Senior Consultant, 2nd client), PDF watermark, simulated-notifications panel, `[DEMO]` title/favicon/PWA manifest, demo `createStaffAccount` handling | 1–1.5 days |
| B4 | ✅ **Phase 7** — CI, demo auto-deploy, protected prod deploy, WIF, bundle assertions, smoke test | 1–1.5 days |
| B5 | ✅ QA dry run: record a full demo script per role and fix rough edges | 1 day |
| | **Milestone B total** | **≈ 6–8 days** |

**Overall: ≈ 10–13 developer days (~2.5 weeks).**

---

### 4. Decisions (2026-11-30)

1. **Payments: fully simulated.** No Stripe test mode in this milestone. Clicking Pay in demo shows "Demo Mode: Payment simulated — no card charged" and records a `demo: true` payment, so the job's balance and paid state update right away (Phase 2). Stripe test mode can be revisited later.
2. **Domain: `demo.smarth.tech`.** Search indexing is blocked whenever running in demo mode: `robots.txt` with `Disallow: /`, `<meta name="robots" content="noindex, nofollow">` and an `X-Robots-Tag` header (Phases 1, 5, 7).
3. **Access: sales-led and guided, not public self-serve.** A shared demo access code gates the one-click role switcher, so outside users can't overwrite data during a live call. Data is restored by a manual admin **Reset demo data** button and a nightly scheduled reset (Phases 4, 6).
4. **SMS: guarded stub only.** The `sms` channel stays in the outbound allowlist design and always simulates. **Twilio is not implemented** in this milestone.
5. **Sequencing:** ship **Milestone A (video-ready MVP, ~4 days)** before the Milestone B backlog.
6. **Hosting provisioning:** new Firebase projects need explicit `firebase hosting:sites:create` (plus `firebase target:apply`) before the demo hosting target can deploy (Phase 1).
