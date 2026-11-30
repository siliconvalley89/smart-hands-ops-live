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

- Production: `npm run build && firebase deploy -P prod --only functions,firestore:rules,hosting:prod`
- Demo: `npm run build:demo && firebase deploy -P demo --only functions,firestore,storage,hosting:demo`

Outside production, Cloud Functions never send email, push notifications, SMS or payments (`functions/outbound.js`); they record a simulated send in `demoOutbox` instead.
