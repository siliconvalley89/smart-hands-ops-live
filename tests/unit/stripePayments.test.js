import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { APP_URL, checkoutAction, checkoutProblem, checkoutSessionParams, paymentFromCheckoutSession } = require('../../functions/stripe.js');

const payable = { billingMigrated: true, invoiceSent: true, clientEmail: 'client@test.dev', task: 'Rack install' };

describe('checkoutProblem', () => {
  it('allows a sent, migrated invoice with a balance', () => {
    expect(checkoutProblem({ job: payable, balanceCents: 1250 })).toBeNull();
  });

  it('refuses legacy jobs that were not migrated to separate billing', () => {
    expect(checkoutProblem({ job: { ...payable, billingMigrated: false }, balanceCents: 1250 })).toMatch(/not available/);
  });

  it('refuses invoices that have not been sent', () => {
    expect(checkoutProblem({ job: { ...payable, invoiceSent: false }, balanceCents: 1250 })).toBe('The invoice has not been sent yet.');
  });

  it('refuses when nothing is due', () => {
    expect(checkoutProblem({ job: payable, balanceCents: 0 })).toBe('Nothing is due on this job.');
    expect(checkoutProblem({ job: payable, balanceCents: -100 })).toBe('Nothing is due on this job.');
  });
});

describe('checkoutSessionParams', () => {
  const payer = { uid: 'pat-uid', email: 'pat@test.dev' };
  const params = checkoutSessionParams({ jobId: 'job1', job: payable, amountCents: 12345, payer });

  it('creates a one-time card payment for the exact cents owed', () => {
    expect(params.mode).toBe('payment');
    expect(params.line_items[0].price_data).toMatchObject({ currency: 'usd', unit_amount: 12345 });
    expect(params.line_items[0].quantity).toBe(1);
  });

  it('ties the session to the job and to the person paying, not the job contact', () => {
    expect(params.client_reference_id).toBe('job1');
    const metadata = { jobId: 'job1', paidBy: 'pat@test.dev', paidByUid: 'pat-uid' };
    expect(params.metadata).toEqual(metadata);
    expect(params.payment_intent_data.metadata).toEqual(metadata);
    expect(params.customer_email).toBe('pat@test.dev');
  });

  it('returns the client to the app with a payment flag', () => {
    expect(params.success_url).toBe(`${APP_URL}/?payment=success`);
    expect(params.cancel_url).toBe(`${APP_URL}/?payment=cancelled`);
  });

  it('truncates a long task description to 200 characters', () => {
    const long = checkoutSessionParams({ jobId: 'j', job: { ...payable, task: 'x'.repeat(300) }, amountCents: 100, payer });
    expect(long.line_items[0].price_data.product_data.description).toHaveLength(200);
  });
});

describe('paymentFromCheckoutSession', () => {
  it('records the paid amount in dollars against the payment intent', () => {
    const payment = paymentFromCheckoutSession({
      id: 'cs_1',
      amount_total: 12345,
      payment_intent: 'pi_1',
      created: 1790000000,
    });
    expect(payment).toMatchObject({ amount: 123.45, method: 'card', reference: 'pi_1' });
    expect(payment.receivedAt).toEqual(new Date(1790000000 * 1000));
  });

  it('names the person who paid, when the session says', () => {
    const metadata = { jobId: 'job1', paidBy: 'pat@test.dev', paidByUid: 'pat-uid' };
    expect(paymentFromCheckoutSession({ id: 'cs_4', amount_total: 500, created: 1, metadata })).toMatchObject({ paidBy: 'pat@test.dev', paidByUid: 'pat-uid' });
    expect(paymentFromCheckoutSession({ id: 'cs_5', amount_total: 500, created: 1, metadata: { jobId: 'job1' } })).not.toHaveProperty('paidBy');
  });

  it('falls back to the session id when there is no payment intent', () => {
    expect(paymentFromCheckoutSession({ id: 'cs_2', amount_total: 500, created: 1 }).reference).toBe('cs_2');
  });

  it('records US bank payments as ACH', () => {
    expect(paymentFromCheckoutSession({ id: 'cs_3', amount_total: 500, created: 1 }, 'us_bank_account').method).toBe('ach');
  });
});

describe('checkoutAction', () => {
  const open = (amount_total) => ({ id: 'cs_open', status: 'open', amount_total });
  const base = { amountCents: 5000, samePayer: true, paymentRecorded: false, paymentFailed: false };

  it('creates a session when there is none or the last one expired', () => {
    expect(checkoutAction(null, base)).toBe('create');
    expect(checkoutAction({ id: 'cs_old', status: 'expired', amount_total: 5000 }, base)).toBe('create');
  });

  it('reuses an open session for the same amount', () => {
    expect(checkoutAction(open(5000), base)).toBe('reuse');
  });

  it('replaces an open session that a colleague started', () => {
    expect(checkoutAction(open(5000), { ...base, samePayer: false })).toBe('expire');
  });

  it('expires an open session when the balance has changed', () => {
    expect(checkoutAction(open(4000), base)).toBe('expire');
  });

  it('blocks a completed session whose payment is still settling or not yet recorded', () => {
    expect(checkoutAction({ id: 'cs_done', status: 'complete', amount_total: 5000 }, base)).toBe('block');
  });

  it('allows a new session once the completed payment is recorded or has failed', () => {
    const complete = { id: 'cs_done', status: 'complete', amount_total: 5000 };
    expect(checkoutAction(complete, { ...base, paymentRecorded: true })).toBe('create');
    expect(checkoutAction(complete, { ...base, paymentFailed: true })).toBe('create');
  });
});

