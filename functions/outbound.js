// Single gateway for every message or request that leaves the system.
// In a live project it runs the real send; anywhere else it records a simulated send
// in demoOutbox (shown to demo users as a toast) and nothing leaves.
const CHANNELS = Object.freeze(['email', 'push', 'payment', 'external_fetch', 'sms']);

const CHANNEL_LABELS = Object.freeze({
  email: 'Email',
  push: 'Push notification',
  payment: 'Payment',
  external_fetch: 'External request',
  sms: 'SMS',
});

const MAX_SUMMARY = 200;

function assertChannel(channel) {
  if (!CHANNELS.includes(channel)) throw new Error(`Unknown outbound channel "${channel}"`);
}

const cleanSummary = (summary) => String(summary || '').replace(/\s+/g, ' ').trim().slice(0, MAX_SUMMARY);

// Short, human description of an EmailJS send for the demo outbox.
function emailSummary(templateParams = {}) {
  const subject = templateParams.job_status || (templateParams.invoice_link ? 'Invoice' : 'Notification');
  const recipient = templateParams.to_name || templateParams.to_email || 'recipient';
  return cleanSummary(`${subject} email to ${recipient}`);
}

/**
 * @param {object} deps
 * @param {() => boolean} deps.isLive - true only in the production project
 * @param {(record: object) => Promise<void>} deps.recordSimulation - stores a demoOutbox entry
 * @param {Console} [deps.logger]
 */
function createOutbound({ isLive, recordSimulation, logger = console }) {
  async function record(channel, details = {}) {
    const entry = {
      channel,
      summary: cleanSummary(details.summary) || `${CHANNEL_LABELS[channel]} simulated`,
      recipientUids: [...new Set((details.recipientUids || []).filter(Boolean))],
      recipientEmails: [...new Set((details.recipientEmails || []).filter(Boolean))],
    };
    logger.log(`Demo Mode: ${CHANNEL_LABELS[channel]} simulated — nothing sent (${entry.summary})`);
    try {
      await recordSimulation(entry);
    } catch (err) {
      // The send is already suppressed; a missing toast must not break the workflow.
      logger.error('Demo outbox write failed:', err.message);
    }
    return { simulated: true, result: null };
  }

  // Records a simulated send without any live action. Refuses to run in a live project,
  // so demo-only flows (e.g. simulated payments) can never write demoOutbox in production.
  async function simulate(channel, details) {
    assertChannel(channel);
    if (isLive()) throw new Error(`Refusing to simulate ${channel} in a live project`);
    return record(channel, details);
  }

  // SMS has no live provider yet: it is always simulated outside production and is a
  // logged no-op in production until a provider is wired in here.
  async function sms(details) {
    if (!isLive()) return record('sms', details);
    logger.warn('SMS channel is not implemented; nothing was sent.');
    return { simulated: true, result: null };
  }

  /**
   * Runs liveAction only in a live project; otherwise records a simulated send.
   * @returns {Promise<{simulated: boolean, result: any}>}
   */
  async function send(channel, details, liveAction) {
    assertChannel(channel);
    if (channel === 'sms') return sms(details);
    if (typeof liveAction !== 'function') throw new TypeError(`send("${channel}") needs a live action`);
    if (!isLive()) return record(channel, details);
    return { simulated: false, result: await liveAction() };
  }

  return { send, simulate, sms };
}

module.exports = { CHANNELS, CHANNEL_LABELS, createOutbound, emailSummary };
