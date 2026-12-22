import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { validateWebsiteIntake, canonicalIntake, consentRecord, requestedWindow, initialDelivery, deliveryDueAt, claimDelivery, completeDelivery, SMS_CONSENT_VERSION, SMS_CONSENT_DISCLOSURE } = require('../../functions/websiteIntake.js');

const valid = (overrides = {}) => ({
  fullName: 'Jane Doe',
  companyName: 'Acme',
  serviceType: 'Decommissioning',
  email: 'jane@example.com',
  phone: '(408) 555-0100',
  urgencyLevel: 'Normal',
  preferredStartDate: '2026-11-02',
  scopeOfWork: 'Remove two servers',
  ...overrides,
});

const REQUIRED = 'fullName, email, phone, and serviceType are required';

describe('validateWebsiteIntake', () => {
  it('accepts a complete request', () => {
    expect(validateWebsiteIntake(valid())).toBe('');
  });

  it('requires name, email, phone, and service type', () => {
    expect(validateWebsiteIntake(valid({ fullName: '' }))).toBe(REQUIRED);
    expect(validateWebsiteIntake(valid({ serviceType: undefined }))).toBe(REQUIRED);
    expect(validateWebsiteIntake(valid({ phone: '' }))).toBe(REQUIRED);
    expect(validateWebsiteIntake({})).toBe(REQUIRED);
  });

  it('rejects a phone number with fewer than seven digits', () => {
    expect(validateWebsiteIntake(valid({ phone: '555-01' }))).toBe('Invalid phone number');
    expect(validateWebsiteIntake(valid({ phone: '(408) 555-0100' }))).toBe('');
  });

  it('rejects malformed email addresses', () => {
    expect(validateWebsiteIntake(valid({ email: 'not-an-email' }))).toBe('Invalid email address');
  });

  it('rejects fields that are not text', () => {
    expect(validateWebsiteIntake(valid({ scopeOfWork: { nested: true } }))).toBe('Fields must be text');
    expect(validateWebsiteIntake(valid({ fullName: 42 }))).toBe('Fields must be text');
  });

  it('caps each field at its maximum length', () => {
    expect(validateWebsiteIntake(valid({ fullName: 'a'.repeat(120) }))).toBe('');
    expect(validateWebsiteIntake(valid({ fullName: 'a'.repeat(121) }))).toBe('fullName must be 120 characters or fewer');
    expect(validateWebsiteIntake(valid({ scopeOfWork: 'a'.repeat(2001) }))).toBe('scopeOfWork must be 2000 characters or fewer');
    expect(validateWebsiteIntake(valid({ urgencyLevel: 'a'.repeat(41) }))).toBe('urgencyLevel must be 40 characters or fewer');
    expect(validateWebsiteIntake(valid({ phone: '5'.repeat(41) }))).toBe('phone must be 40 characters or fewer');
  });

  it('rejects an unparseable start date', () => {
    expect(validateWebsiteIntake(valid({ preferredStartDate: 'soon-ish' }))).toBe('Invalid preferredStartDate');
  });

  it('allows optional fields to be omitted', () => {
    expect(validateWebsiteIntake({ fullName: 'Jane', email: 'jane@example.com', phone: '4085550100', serviceType: 'Repair' })).toBe('');
  });
});

describe('versioned website intake', () => {
  const submissionId = '2ad17266-0a98-4c2b-8e53-a92e56bea237';
  const v2 = (overrides = {}) => valid({ submissionId, urgencyLevel: 'Standard', location: 'Equinix SV5', ...overrides });
  it('preserves the site, normalizes email and trims fields', () => {
    const payload = v2({ email: ' JANE@example.com ', location: ' Equinix SV5 ' });
    expect(validateWebsiteIntake(payload)).toBe('');
    expect(canonicalIntake(payload)).toMatchObject({ location: 'Equinix SV5', email: 'jane@example.com', smsConsent: false });
    expect(canonicalIntake(payload)).not.toHaveProperty('submissionId');
  });
  it('rejects invalid identifiers, whitespace-only fields and impossible dates', () => {
    expect(validateWebsiteIntake(v2({ submissionId: 'wrong' }))).toBe('Invalid submissionId');
    expect(validateWebsiteIntake(v2({ fullName: '   ' }))).toBe(REQUIRED);
    expect(validateWebsiteIntake(v2({ preferredStartDate: '2026-02-30' }))).toBe('Invalid preferredStartDate');
    expect(validateWebsiteIntake(v2({ urgencyLevel: 'unknown' }))).toBe('Invalid urgency');
  });
  it('requires exact disclosure for affirmative consent and stores a server-authored record', () => {
    expect(validateWebsiteIntake(v2({ smsConsent: true }))).toBe('Invalid SMS consent disclosure');
    const payload = v2({ smsConsent: true, smsConsentVersion: SMS_CONSENT_VERSION, smsConsentDisclosure: SMS_CONSENT_DISCLOSURE });
    expect(validateWebsiteIntake(payload)).toBe('');
    expect(consentRecord(canonicalIntake(payload), 'timestamp')).toMatchObject({ source: 'website', recordedBy: 'jane@example.com', consentedAt: 'timestamp', smsConsent: true });
    expect(consentRecord(canonicalIntake(v2()), 'timestamp')).toBeNull();
  });
});

describe('Phase 2 scheduling and delivery', () => {
  it('preserves overnight preferences and rejects invalid windows', () => {
    const p = valid({ preferredStartTime: '22:00', preferredEndTime: '04:00', preferredTimeZone: 'America/Los_Angeles' });
    expect(validateWebsiteIntake(p)).toBe('');
    expect(requestedWindow(canonicalIntake(p))).toContain('04:00 (next day)');
    expect(validateWebsiteIntake({ ...p, preferredTimeZone: 'invalid' })).toBe('Invalid time zone');
    expect(validateWebsiteIntake({ ...p, preferredStartTime: '25:00' })).not.toBe('');
  });
  it('omits empty time fields to preserve old request fingerprints', () => {
    expect(canonicalIntake(valid({ preferredStartTime: '', preferredEndTime: '', preferredTimeZone: '' }))).toEqual(canonicalIntake(valid()));
  });
  it('claims per recipient, retries rate limits and never automatically repeats a sent email', () => {
    const start = initialDelivery(100);
    expect(deliveryDueAt(start)).toBe(100);
    const claim = claimDelivery(start.customer, 100, 'lease');
    expect(claimDelivery(claim, 101, 'other')).toBeNull();
    expect(completeDelivery(claim, 'other', 'sent', 101)).toBeNull();
    const sent = completeDelivery(claim, 'lease', 'sent', 101);
    expect(claimDelivery(sent, 9999999, 'other')).toBeNull();
    const retry = completeDelivery(claim, 'lease', 'rateLimit', 101);
    expect(retry.state).toBe('retry');
    expect(claimDelivery(retry, retry.dueAt, 'retry').attempts).toBe(2);
    expect(claimDelivery(claim, claim.dueAt, 'other').state).toBe('unknown');
  });
});
