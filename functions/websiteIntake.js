const FIELD_MAX_LENGTH = {
  fullName: 120,
  companyName: 160,
  location: 160,
  serviceType: 120,
  email: 254,
  phone: 40,
  urgencyLevel: 40,
  preferredStartDate: 40,
  scopeOfWork: 2000,
  submissionId: 36,
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
  if (body.phone.replace(/\D/g, '').length < 7) return 'Invalid phone number';
  if (body.preferredStartDate && !validDate(body.preferredStartDate)) return 'Invalid preferredStartDate';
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
  result.email = result.email.toLowerCase();
  result.smsConsent = body.smsConsent === true;
  return result;
}

function consentRecord(data, timestamp) {
  return data.smsConsent ? {
    phone: data.phone, smsConsent: true, version: SMS_CONSENT_VERSION,
    disclosure: SMS_CONSENT_DISCLOSURE, consentedAt: timestamp,
    // This is a public self-attestation, not a verified account identity.
    recordedBy: data.email, source: 'website',
  } : null;
}

module.exports = { validateWebsiteIntake, canonicalIntake, consentRecord, SMS_CONSENT_VERSION, SMS_CONSENT_DISCLOSURE };
