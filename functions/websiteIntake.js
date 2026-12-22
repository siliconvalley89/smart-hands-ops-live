const FIELD_MAX_LENGTH = {
  fullName: 120,
  companyName: 160,
  location: 160,
  serviceType: 120,
  email: 254,
  phone: 40,
  urgencyLevel: 40,
  preferredStartDate: 40,
  preferredStartTime: 5,
  preferredEndTime: 5,
  preferredTimeZone: 64,
  scopeOfWork: 2000,
  submissionId: 36,
  billingCompany: 160,
  billingContactName: 120,
  billingEmail: 254,
  billingAddress: 500,
};

const EMAIL_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

const SMS_CONSENT_VERSION = 'v1.2';
const SMS_CONSENT_DISCLOSURE = 'By checking this box, you agree to receive customer care SMS messages from Silicon Valley Smart Hands LLC at the phone number provided, including scheduling, job status, and notices of new chat messages about your service. Consent is not a condition of purchase. Msg & data rates may apply. Message frequency varies. Reply HELP for help or STOP to opt out.';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validateWebsiteIntake(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Invalid request';
  for (const [field, max] of Object.entries(FIELD_MAX_LENGTH)) {
    const value = body[field];
    if (value == null) continue;
    if (typeof value !== 'string') return 'Fields must be text';
    if (value.length > max) return `${field} must be ${max} characters or fewer`;
  }
  if (!body.fullName?.trim() || !body.email?.trim() || !body.phone?.trim() || !body.serviceType?.trim()) return 'fullName, email, phone, and serviceType are required';
  if (!EMAIL_PATTERN.test(body.email.trim())) return 'Invalid email address';
  if (body.billingEmail?.trim() && !EMAIL_PATTERN.test(body.billingEmail.trim())) return 'Invalid billing email address';
  if (body.phone.replace(/\D/g, '').length < 7) return 'Invalid phone number';
  if (body.preferredStartDate && !validDate(body.preferredStartDate)) return 'Invalid preferredStartDate';
  const hasTime = Boolean(body.preferredStartTime || body.preferredEndTime);
  const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (hasTime && (!body.preferredStartDate || !timePattern.test(body.preferredStartTime || '') || !body.preferredTimeZone)) return 'Choose a date, start time and time zone';
  if (body.preferredEndTime && !timePattern.test(body.preferredEndTime)) return 'Invalid preferred end time';
  if (body.preferredEndTime && body.preferredEndTime === body.preferredStartTime) return 'Start and end times must differ';
  if (body.preferredTimeZone && !['America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York', 'Europe/London', 'UTC'].includes(body.preferredTimeZone)) return 'Invalid time zone';
  if (body.submissionId != null && !UUID.test(body.submissionId)) return 'Invalid submissionId';
  if (body.smsConsent != null && typeof body.smsConsent !== 'boolean') return 'Invalid SMS consent';
  if (body.smsConsent === true && (body.smsConsentVersion !== SMS_CONSENT_VERSION || body.smsConsentDisclosure !== SMS_CONSENT_DISCLOSURE)) return 'Invalid SMS consent disclosure';
  if (body.submissionId && !['Standard', 'Emergency'].includes(body.urgencyLevel)) return 'Invalid urgency';
  return '';
}

// Canonicalize only accepted fields so a retry is compared against the same payload.
function canonicalIntake(body) {
  const result = {};
  for (const field of Object.keys(FIELD_MAX_LENGTH)) {
    if (field !== 'submissionId') result[field] = (body[field] || '').trim();
  }
  // Keep pre-Phase-2 fingerprints stable for submissions without a time window.
  for (const field of ['preferredStartTime', 'preferredEndTime', 'preferredTimeZone', 'billingCompany', 'billingContactName', 'billingEmail', 'billingAddress']) {
    if (!result[field]) delete result[field];
  }
  result.email = result.email.toLowerCase();
  if (result.billingEmail) result.billingEmail = result.billingEmail.toLowerCase();
  result.smsConsent = body.smsConsent === true;
  return result;
}

// Public billing input is only a suggestion, isolated from both the operational
// intake (visible to assistants) and the verified company profile.
function splitIntakeBilling(data) {
  const { billingCompany, billingContactName, billingEmail, billingAddress, ...operational } = data;
  const suggestion = Object.fromEntries(Object.entries({ billingCompany, billingContactName, billingEmail, billingAddress }).filter(([, value]) => Boolean(value)));
  return { operational, suggestion: Object.keys(suggestion).length ? suggestion : null };
}

function consentRecord(data, timestamp) {
  return data.smsConsent ? {
    phone: data.phone, smsConsent: true, version: SMS_CONSENT_VERSION,
    disclosure: SMS_CONSENT_DISCLOSURE, consentedAt: timestamp,
    // This is a public self-attestation, not a verified account identity.
    recordedBy: data.email, source: 'website',
  } : null;
}

// The request stores a wall-clock preference (not an appointment); an end time
// before the start indicates overnight work and is shown as next day.
function requestedWindow(data) {
  if (!data.preferredStartDate) return '';
  const start = data.preferredStartTime || '';
  const end = data.preferredEndTime || '';
  return [data.preferredStartDate, start, end ? '– ' + end + (end < start ? ' (next day)' : '') : '', start ? data.preferredTimeZone : ''].filter(Boolean).join(' ');
}

const DELIVERY_LEASE = 10 * 60 * 1000;
const DELIVERY_CHANNELS = ['customer', 'management'];
const initialDelivery = (now) => Object.fromEntries(DELIVERY_CHANNELS.map(channel => [channel, { state: 'pending', attempts: 0, dueAt: now }]));
function deliveryDueAt(delivery) {
  const times = DELIVERY_CHANNELS.map(channel => delivery[channel]?.dueAt).filter(Number.isFinite);
  return times.length ? Math.min(...times) : null;
}
function claimDelivery(channel, now, token) {
  if (!channel || !Number.isFinite(channel.dueAt) || channel.dueAt > now) return null;
  // A crash or ambiguous provider outcome may have sent the email: do not automatically resend.
  if (channel.state === 'sending') return { ...channel, state: 'unknown', dueAt: null, token: null };
  if (!['pending', 'retry'].includes(channel.state)) return null;
  return { state: 'sending', attempts: channel.attempts + 1, token, dueAt: now + DELIVERY_LEASE };
}
function completeDelivery(channel, token, outcome, now) {
  if (channel?.state !== 'sending' || channel.token !== token) return null;
  if (outcome === 'sent') return { ...channel, state: 'sent', dueAt: null, token: null };
  if (outcome === 'rateLimit' && channel.attempts < 3) return { ...channel, state: 'retry', dueAt: now + channel.attempts * 5 * 60 * 1000, token: null };
  return { ...channel, state: outcome === 'unknown' ? 'unknown' : 'failed', dueAt: null, token: null };
}

module.exports = { requestedWindow, DELIVERY_CHANNELS, initialDelivery, deliveryDueAt, claimDelivery, completeDelivery, validateWebsiteIntake, canonicalIntake, splitIntakeBilling, consentRecord, SMS_CONSENT_VERSION, SMS_CONSENT_DISCLOSURE };
