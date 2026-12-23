import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Cloud Run public access for HTTP and callable functions (see the comment above
// rejectUnlessLive in functions/index.js). onRequest functions must set invoker: 'public'
// explicitly so every deploy re-applies it; onCall ignores the option, so callables don't set it.
const source = readFileSync(new URL('../../functions/index.js', import.meta.url), 'utf8');

const httpFunctions = [...source.matchAll(/exports\.(\w+) = (onCall|onRequest)\(\s*(\{[^}]*\})?/g)]
  .map(([, name, kind, options = '']) => ({ name, kind, options }));
const ofKind = (kind) => httpFunctions.filter((fn) => fn.kind === kind);

// A new endpoint fails these lists until its in-code authorization has been reviewed.
const ON_REQUEST = ['createJobFromWebsite', 'listApprovedReviews', 'stripeWebhook', 'submitWebsiteReview'];
const ON_CALL = [
  'acceptQuote',
  'closeProjectWorkOrder', // verified administrator only, no invoice
  'createPaymentCheckout',
  'createStaffAccount',
  'deleteJobAttachment', // admin role, verifies the attachment object path
  'deleteStaffAccount',
  'demoSignIn', // demo project only: shared access code + per-IP lockout
  'excludeTestRecord', // verified admin only; explicit classification and transactional counters
  'getInvoicePdf',
  'getLeadPipeline', // verified admin only
  'getManagementOverview', // verified admin only; bounded read-only aggregate
  'linkInvoiceWorkOrder', // verified administrator only, same-company, zero-dollar child
  'lookupAssetHistory',
  'prepareInvoiceBilling', // verified admin only; freezes private bill-to snapshot
  'resendAccountVerification', // signed-in account only; bounded custom resend
  'resendInvoiceEmail',
  'resetDemoData', // demo project only: admin role
  'resolveWebsiteIntake', // verified admin only: explicitly reviewed contact association
  'reviewLeadFollowup', // verified admin only; no automated sends
  'reviewPhotoException', // assigned verified technician or verified administrator
  'reviewWebsiteIntakeDelivery', // verified admin only; transactional, bounded retry or review-only closure
  'setClientCompany', // admin role
  'setCompanyContacts', // verified admin only; explicitly confirmed contacts
  'setInvoiceDeliveryContact', // verified admin only; audited delivery-only change
  'setJobBillingContact', // verified admin only; audited pre-invoice override
  'setResponseTimer', // verified admin only; server-owned hold state and audit
  'updateActiveJobClient', // admin role, validated client/company pair
];

describe('HTTP and callable function invokers', () => {
  it('covers exactly the reviewed HTTP and callable functions', () => {
    expect(ofKind('onRequest').map((fn) => fn.name).sort()).toEqual(ON_REQUEST);
    expect(ofKind('onCall').map((fn) => fn.name).sort()).toEqual(ON_CALL);
  });

  it.each(ON_REQUEST)('%s sets invoker: public explicitly', (name) => {
    expect(ofKind('onRequest').find((fn) => fn.name === name).options).toMatch(/invoker:\s*'public'/);
  });

  it('callables do not set an invoker, which onCall would silently ignore', () => {
    for (const fn of ofKind('onCall')) expect(fn.options).not.toMatch(/invoker/);
  });

  it('no Firestore or scheduled trigger sets an invoker', () => {
    const triggers = [...source.matchAll(/exports\.\w+ = on(Document\w+|Schedule)\(\s*(\{[^}]*\})?/g)];
    expect(triggers.length).toBeGreaterThan(0);
    for (const [, , options = ''] of triggers) expect(options).not.toMatch(/invoker/);
  });
});
