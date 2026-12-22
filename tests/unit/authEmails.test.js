import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
const require = createRequire(import.meta.url);
const { authTemplateId, canRequestVerification, nextVerificationWindow, verificationParams } = require('../../functions/authEmails.js');
describe('auth email configuration', () => {
  it('fails closed for missing or invalid IDs', () => {
    expect(authTemplateId(undefined)).toBe('');
    expect(authTemplateId('bad\nvalue')).toBe('');
    expect(authTemplateId('template_verified')).toBe('template_verified');
  });
  it('contains no job details', () => {
    expect(verificationParams(' USER@Example.com ', 'https://example.invalid/action')).toEqual({
      to_email: 'user@example.com', to_name: 'SV Smart Aide user', job_status: 'Verify your email', action_url: 'https://example.invalid/action',
    });
  });
});
describe('verification authorization', () => {
  const auth = { uid: 'user', token: { role: 'admin', email: 'user@example.com' } };
  const account = { uid: 'user', email: 'user@example.com', customClaims: { role: 'admin' } };
  it.each(['admin', 'adminAssistant', 'tech', 'seniorConsultant', 'client'])('allows own email for %s', role => {
    expect(canRequestVerification({ ...auth, token: { ...auth.token, role } }, { ...account, customClaims: { role } })).toBe(true);
  });
  it('rejects anonymous, disabled, mismatched or stale identities', () => {
    for (const invalid of [null, { ...account, uid: 'other' }, { ...account, email: 'other@example.com' }, { ...account, disabled: true }, { ...account, customClaims: { role: 'client' } }]) {
      expect(canRequestVerification(auth, invalid)).toBe(false);
    }
    expect(canRequestVerification(null, account)).toBe(false);
  });
});
describe('custom resend limits', () => {
  it('enforces cooldown and hourly bounds', () => {
    const first = nextVerificationWindow(undefined, 1000);
    expect(first.count).toBe(1);
    expect(nextVerificationWindow(first, 1001)).toBeNull();
    expect(nextVerificationWindow(first, 61000).count).toBe(2);
    expect(nextVerificationWindow({ ...first, count: 5 }, 61000)).toBeNull();
    expect(nextVerificationWindow({ ...first, count: 5 }, 3601000).count).toBe(1);
  });
  it('bounds global requests independently', () => {
    const first = nextVerificationWindow(undefined, 1000, true);
    expect(nextVerificationWindow(first, 1001, true).count).toBe(2);
    expect(nextVerificationWindow({ ...first, count: 100 }, 1001, true)).toBeNull();
  });
});
