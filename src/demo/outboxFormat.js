// Shared display helpers for simulated sends (demoOutbox, written by functions/outbound.js).
// Pure, so they can be unit-tested; only demo-build code imports this module.
export const CHANNELS = Object.freeze(['email', 'push', 'sms', 'payment', 'external_fetch']);

export const CHANNEL_LABELS = Object.freeze({
  email: 'Email',
  push: 'Push notification',
  sms: 'SMS',
  payment: 'Payment',
  external_fetch: 'External request',
});

export const channelLabel = (channel) => CHANNEL_LABELS[channel] || 'Message';

export const simulatedHeadline = (channel) =>
  `Demo Mode: ${channelLabel(channel)} simulated — ${channel === 'payment' ? 'no card charged' : 'no message sent'}`;

// "Name <email>", or whichever part is known. Older entries only have recipient UIDs.
export function recipientLabels(entry) {
  const recipients = Array.isArray(entry?.recipients) ? entry.recipients : [];
  const labels = recipients
    .map(({ name, email } = {}) => (name && email ? `${name} <${email}>` : name || email || ''))
    .filter(Boolean);
  if (labels.length) return labels;
  const uidCount = Array.isArray(entry?.recipientUids) ? entry.recipientUids.length : 0;
  return uidCount ? [`${uidCount} app user${uidCount === 1 ? '' : 's'}`] : [];
}

export function countByChannel(entries) {
  const counts = Object.fromEntries(CHANNELS.map((channel) => [channel, 0]));
  for (const entry of entries) counts[entry.channel] = (counts[entry.channel] || 0) + 1;
  return counts;
}
