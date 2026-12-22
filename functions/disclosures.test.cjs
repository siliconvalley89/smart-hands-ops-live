// Synthetic, credential-free tests for the new commercial disclosures and invoice terms.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { termsAcceptanceProblem, quoteTermsReceipt } = require('./quote');
const { invoiceDueMillis, invoiceIssueMillis } = require('./invoiceTerms');
const terms = require('./serviceTerms.json');
const root = path.resolve(__dirname, '..');
const day = 86400000;
const now = Date.parse('2026-12-22T20:00:00Z');

test('client/server acknowledgment version and legal snapshot match', () => {
  assert.deepEqual(terms, JSON.parse(readFileSync(path.join(root, 'src/lib/serviceTerms.json'), 'utf8')));
  const html = readFileSync(path.join(root, 'public', terms.path.slice(1)), 'utf8');
  assert.match(html, /December 22, 2026/);
  assert.match(html, /at least 24 hours' notice incurs no fee/);
  assert.match(html, /12 to less than 24\s+hours incurs 50%/);
  assert.match(html, /less than 12 hours incurs 100%/);
  assert.match(html, /30 calendar days from the\s+invoice date/);
  assert.match(html, /vetted W-2/);
  assert.match(html, /permitted by the\s+applicable client agreement/);
  for (const data of [null, {}, { termsAccepted: 'true', termsVersion: terms.version }, { termsAccepted: true }, { termsAccepted: true, termsVersion: 'old' }]) {
    assert.ok(termsAcceptanceProblem(data));
  }
  assert.equal(termsAcceptanceProblem({ termsAccepted: true, termsVersion: terms.version }), null);
  const receipt = quoteTermsReceipt({ companyId: 'synthetic', lines: [{ qty: 2, unitPrice: 12.50 }], serviceFee: 75 }, {
    client: { uid: 'manager', email: 'manager@example.invalid', user: { companyId: 'synthetic', companyName: 'Demo Co' } },
    quoteId: 'quote-01', now: new Date(now),
  });
  assert.equal(receipt.version, terms.version);
  assert.equal(receipt.acknowledgment, terms.acknowledgment);
  assert.equal(receipt.totalCents, 10000);
  assert.equal(receipt.companyId, 'synthetic');
  assert.equal(receipt.approverUid, 'manager');
});

test('new invoice due date matches printed Net 30 across Pacific daylight saving and month/year changes', async () => {
  const front = await import('../src/lib/invoiceTerms.js');
  const { invoiceDateTexts } = await import('../src/lib/invoiceLayout.js');
  const format = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', month: '2-digit', day: '2-digit', year: 'numeric' });
  for (const date of ['2026-02-08T07:59:00Z','2026-10-02T06:45:00Z','2026-12-31T23:59:00Z','2027-02-14T08:01:00Z']) {
    const issue = new Date(date);
    const dates = front.newInvoiceDates(issue);
    const row = { adminSignedOffAt: new Date(now - 50 * day), ...dates };
    assert.equal(invoiceIssueMillis(row), issue.getTime());
    assert.equal(invoiceDueMillis(row), dates.invoiceDueAt.getTime());
    assert.equal(front.invoiceDueMillis(row), invoiceDueMillis(row));
    const printed = invoiceDateTexts(issue);
    assert.equal(format.format(dates.invoiceDueAt), printed.dueDateText);
    assert.notEqual(format.format(new Date(dates.invoiceDueAt.getTime() + 1)), printed.dueDateText);
  }
});

test('existing invoices preserve signoff-based due date and incomplete new terms fail closed', async () => {
  const front = await import('../src/lib/invoiceTerms.js');
  const legacy = { adminSignedOffAt: new Date(now - 35 * day), invoiceSentAt: new Date(now - 2 * day) };
  assert.equal(invoiceDueMillis(legacy), now - 5 * day);
  assert.equal(front.invoiceDueMillis(legacy), now - 5 * day);
  for (const row of [{...legacy, invoiceIssuedAt: new Date(now)}, {...legacy, invoiceDueAt: null}, {...legacy, invoiceIssuedAt: new Date(now), invoiceDueAt: new Date(now - day)}]) {
    assert.equal(invoiceDueMillis(row), null);
    assert.equal(front.invoiceDueMillis(row), null);
  }
});
