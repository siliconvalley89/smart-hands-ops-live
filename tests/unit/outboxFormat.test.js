import { describe, expect, it } from 'vitest';
import { CHANNELS, channelLabel, countByChannel, recipientLabels, simulatedHeadline } from '../../src/demo/outboxFormat';

describe('simulated send formatting', () => {
  it('labels every gateway channel, including the SMS stub', () => {
    expect(CHANNELS).toEqual(['email', 'push', 'sms', 'payment', 'external_fetch']);
    expect(CHANNELS.map(channelLabel)).toEqual(['Email', 'Push notification', 'SMS', 'Payment', 'External request']);
    expect(channelLabel('fax')).toBe('Message');
  });

  it('says payments charge nothing and messages send nothing', () => {
    expect(simulatedHeadline('payment')).toBe('Demo Mode: Payment simulated — no card charged');
    expect(simulatedHeadline('email')).toBe('Demo Mode: Email simulated — no message sent');
  });

  it('shows recipients as "Name <email>", falling back to whichever part is known', () => {
    expect(recipientLabels({
      recipients: [
        { name: 'Casey Client (Demo)', email: 'client@sv-demo.example' },
        { email: 'noc@placeholder-colo.example' },
        { name: 'Drew Field (Demo)' },
        {},
      ],
    })).toEqual(['Casey Client (Demo) <client@sv-demo.example>', 'noc@placeholder-colo.example', 'Drew Field (Demo)']);
  });

  it('falls back to a count for entries recorded before recipient details existed', () => {
    expect(recipientLabels({ recipientUids: ['a', 'b'] })).toEqual(['2 app users']);
    expect(recipientLabels({ recipientUids: ['a'] })).toEqual(['1 app user']);
    expect(recipientLabels({})).toEqual([]);
  });

  it('counts entries per channel, with zero for unused channels', () => {
    expect(countByChannel([{ channel: 'email' }, { channel: 'email' }, { channel: 'push' }])).toEqual({
      email: 2, push: 1, sms: 0, payment: 0, external_fetch: 0,
    });
  });
});
