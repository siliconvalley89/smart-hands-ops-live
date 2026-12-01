import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { INVOICE_MIRRORS } from '../../scripts/demo/sync-invoice-layout.mjs';
import { invoiceDateTexts, NET_TERMS_DAYS } from '../../src/lib/invoiceLayout';
import { addPacificDays, formatPacificDate, pacificDayOf, pacificToMs } from '../../src/lib/pacificTime';

const require = createRequire(import.meta.url);
const { buildDemoData, GEOFENCE_FREE_STATUSES } = require('../../functions/demo/seedData.js');
const { renderDemoInvoices, invoiceJob } = require('../../functions/demo/invoices.js');

const NOW = Date.UTC(2026, 11, 1, 18, 0, 0);
const data = buildDemoData(NOW);
const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url));

describe('invoice layout copies used by the demo reset', () => {
  it.each(INVOICE_MIRRORS)('%s matches its copy %s (run npm run sync:demo-invoice if not)', (from, to) => {
    const normalize = (bytes) => (to.endsWith('.jpg') ? bytes : Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n')));
    expect(normalize(read(to)).equals(normalize(read(from)))).toBe(true);
  });
});

describe('invoice dates', () => {
  it('uses the Pacific calendar day and Net 30', () => {
    expect(NET_TERMS_DAYS).toBe(30);
    // 03:00 UTC on Dec 2 is still Dec 1 in California.
    expect(invoiceDateTexts(new Date(Date.UTC(2026, 11, 2, 3, 0)))).toEqual({ invoiceDateText: '12/01/2026', dueDateText: '12/31/2026' });
    expect(invoiceDateTexts(null).invoiceDateText).toBe('Pending admin sign-off');
  });

  it('matches the app\'s previous Pacific-time invoice and due dates across 2026-2027, including DST changes', () => {
    const HOUR = 60 * 60 * 1000;
    const times = [];
    // Every 7 hours (so the hour of day rotates) across two years...
    for (let ms = Date.UTC(2026, 0, 1); ms < Date.UTC(2028, 0, 1); ms += 7 * HOUR) times.push(ms);
    // ...and every hour within two days of each US daylight-saving change.
    for (const [year, month, day] of [[2026, 2, 8], [2026, 10, 1], [2027, 2, 14], [2027, 10, 7]]) {
      for (let ms = Date.UTC(year, month, day) - 48 * HOUR; ms <= Date.UTC(year, month, day) + 48 * HOUR; ms += HOUR) times.push(ms);
    }
    for (const ms of times) {
      const signedOff = new Date(ms);
      const before = {
        invoiceDateText: formatPacificDate(signedOff),
        dueDateText: formatPacificDate(new Date(pacificToMs(addPacificDays(pacificDayOf(signedOff), NET_TERMS_DAYS)))),
      };
      expect(invoiceDateTexts(signedOff)).toEqual(before);
    }
    expect(times.length).toBeGreaterThan(2800);
  }, 20000);
});

describe('demo field jobs and invoices', () => {
  it('pre-enables "check in from anywhere" on every job a technician still checks in or out of', () => {
    for (const job of data.jobs) {
      expect(Boolean(job.data.geofenceOverride)).toBe(GEOFENCE_FREE_STATUSES.includes(job.data.status));
    }
    expect(data.jobs.filter((job) => job.data.geofenceOverride).length).toBeGreaterThanOrEqual(8);
  });

  it('gives every signed-off, invoiced job a saved invoice path, and no other job', () => {
    for (const job of data.jobs) {
      const invoiced = Boolean(job.data.adminSignedOff && job.data.invoiceSent);
      expect(job.data.invoicePdfPath ?? null).toBe(invoiced ? `invoices/${job.id}.pdf` : null);
    }
    expect(data.jobs.filter((job) => job.data.invoicePdfPath)).toHaveLength(11);
  });

  it('renders each invoice with the watermark, fictional bank details and the right total', async () => {
    const started = Date.now();
    const invoices = await renderDemoInvoices(data.jobs, data.invoiceBilling);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(invoices.map((invoice) => invoice.path).sort()).toEqual(data.jobs.filter((job) => job.invoice).map((job) => job.invoice.path).sort());

    for (const invoice of invoices) {
      const text = invoice.bytes.toString('latin1');
      const job = invoiceJob(data.jobs.find((candidate) => candidate.id === invoice.jobId));
      const total = job.serviceFee + job.consumables.reduce((sum, item) => sum + item.qty * item.unitPrice, 0);
      expect(text.startsWith('%PDF-')).toBe(true);
      expect(text).toContain('DEMO \x97 NOT A REAL INVOICE');
      expect(text).toContain('SAMPLE BANK DETAILS \\(FICTIONAL\\)'); // PDF strings escape parentheses
      expect(text).toContain('(000000000)');
      expect(text).toContain(`(${invoice.jobId})`);
      expect(text).toContain(`($${total.toFixed(2)})`);
      expect(text).toContain('/Subtype /Image');
    }
  });
});
