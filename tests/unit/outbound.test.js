import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { CHANNELS, createOutbound, emailSummary } = require('../../functions/outbound.js');
const { demoPaymentRecord } = require('../../functions/stripe.js');

const quietLogger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };

const setup = (live) => {
  const recordSimulation = vi.fn().mockResolvedValue(undefined);
  const outbound = createOutbound({ isLive: () => live, recordSimulation, logger: quietLogger });
  return { outbound, recordSimulation };
};

describe('outbound gateway outside production', () => {
  it.each(['email', 'push', 'payment', 'external_fetch'])('never runs the live %s action and records a simulation', async (channel) => {
    const { outbound, recordSimulation } = setup(false);
    const liveAction = vi.fn();
    const outcome = await outbound.send(channel, { summary: 'Test send', recipientUids: ['u1', 'u1', ''], recipientEmails: ['a@sv-demo.example'] }, liveAction);

    expect(liveAction).not.toHaveBeenCalled();
    expect(outcome).toEqual({ simulated: true, result: null });
    expect(recordSimulation).toHaveBeenCalledWith({
      channel,
      summary: 'Test send',
      recipientUids: ['u1'],
      recipientEmails: ['a@sv-demo.example'],
    });
  });

  it('still suppresses the send when the outbox write fails', async () => {
    const recordSimulation = vi.fn().mockRejectedValue(new Error('offline'));
    const outbound = createOutbound({ isLive: () => false, recordSimulation, logger: quietLogger });
    const liveAction = vi.fn();
    await expect(outbound.send('email', { summary: 'x' }, liveAction)).resolves.toEqual({ simulated: true, result: null });
    expect(liveAction).not.toHaveBeenCalled();
  });

  it('allows simulate() for demo-only flows', async () => {
    const { outbound, recordSimulation } = setup(false);
    await outbound.simulate('payment', { summary: 'Payment simulated', recipientUids: ['client'] });
    expect(recordSimulation).toHaveBeenCalledWith(expect.objectContaining({ channel: 'payment', recipientUids: ['client'] }));
  });
});

describe('outbound gateway in production', () => {
  it('runs the live action and records nothing', async () => {
    const { outbound, recordSimulation } = setup(true);
    const liveAction = vi.fn().mockResolvedValue('sent');
    await expect(outbound.send('email', { summary: 'x' }, liveAction)).resolves.toEqual({ simulated: false, result: 'sent' });
    expect(liveAction).toHaveBeenCalledOnce();
    expect(recordSimulation).not.toHaveBeenCalled();
  });

  it('refuses simulate(), so demo flows can never write the outbox in production', async () => {
    const { outbound, recordSimulation } = setup(true);
    await expect(outbound.simulate('payment', { summary: 'x' })).rejects.toThrow(/live project/);
    expect(recordSimulation).not.toHaveBeenCalled();
  });

  it('propagates live send failures to the caller', async () => {
    const { outbound } = setup(true);
    await expect(outbound.send('email', {}, () => Promise.reject(new Error('EmailJS 500')))).rejects.toThrow('EmailJS 500');
  });
});

describe('sms channel stub', () => {
  it('never sends in any mode', async () => {
    for (const live of [false, true]) {
      const { outbound } = setup(live);
      const liveAction = vi.fn();
      await expect(outbound.send('sms', { summary: 'Reminder' }, liveAction)).resolves.toEqual({ simulated: true, result: null });
      await expect(outbound.sms({ summary: 'Reminder' })).resolves.toEqual({ simulated: true, result: null });
      expect(liveAction).not.toHaveBeenCalled();
    }
  });

  it('records a simulation outside production only', async () => {
    const demo = setup(false);
    await demo.outbound.sms({ summary: 'Reminder' });
    expect(demo.recordSimulation).toHaveBeenCalledWith(expect.objectContaining({ channel: 'sms' }));

    const prod = setup(true);
    await prod.outbound.sms({ summary: 'Reminder' });
    expect(prod.recordSimulation).not.toHaveBeenCalled();
  });
});

describe('channel validation', () => {
  it('lists the five channels', () => {
    expect(CHANNELS).toEqual(['email', 'push', 'payment', 'external_fetch', 'sms']);
  });

  it('rejects unknown channels and missing live actions', async () => {
    const { outbound } = setup(false);
    await expect(outbound.send('fax', {}, () => {})).rejects.toThrow(/Unknown outbound channel/);
    await expect(outbound.simulate('fax', {})).rejects.toThrow(/Unknown outbound channel/);
    await expect(outbound.send('email', {})).rejects.toThrow(/needs a live action/);
  });
});

describe('emailSummary', () => {
  it('describes the email by subject and recipient name', () => {
    expect(emailSummary({ job_status: 'En Route', to_name: 'Example Compute Co.', to_email: 'ops@sv-demo.example' }))
      .toBe('En Route email to Example Compute Co.');
  });

  it('labels invoice emails and falls back to the address', () => {
    expect(emailSummary({ invoice_link: 'https://x', to_email: 'ops@sv-demo.example' })).toBe('Invoice email to ops@sv-demo.example');
    expect(emailSummary({})).toBe('Notification email to recipient');
  });

  it('keeps summaries to one short line', () => {
    const summary = emailSummary({ job_status: `Digest\n${'x'.repeat(400)}`, to_name: 'Admin' });
    expect(summary).not.toMatch(/\n/);
    expect(summary.length).toBeLessThanOrEqual(200);
  });
});

describe('demoPaymentRecord', () => {
  it('records the full balance as a tagged card payment', () => {
    const now = new Date('2026-12-01T10:00:00Z');
    expect(demoPaymentRecord({ balanceCents: 45050, now })).toEqual({
      amount: 450.5,
      method: 'card',
      reference: 'demo-simulated',
      receivedAt: now,
      demo: true,
    });
  });
});
