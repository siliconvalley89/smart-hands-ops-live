// Copies the app's invoice layout, demo watermark and logo into functions/demo, where the demo
// reset uses them to save invoices for seeded jobs (Cloud Functions can only deploy files that
// live under functions/). tests/unit/invoiceMirror.test.js fails if the copies drift.
//   npm run sync:demo-invoice
import { copyFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const INVOICE_MIRRORS = [
  ['src/lib/invoiceLayout.js', 'functions/demo/invoiceLayout.mjs'],
  ['src/lib/invoiceDemo.js', 'functions/demo/invoiceDemo.mjs'],
  ['src/lib/branding.js', 'functions/demo/branding.mjs'],
  ['src/assets/sv-smart-dispatch-logo.jpg', 'functions/demo/media/invoice-logo.jpg'],
];

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [from, to] of INVOICE_MIRRORS) {
    copyFileSync(path.join(root, from), path.join(root, to));
    console.log(`${from} -> ${to}`);
  }
}
