import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { normalizeEmail, signedInEmail } from '../../src/lib/emails';

const require = createRequire(import.meta.url);
const { normalizeEmail: serverNormalizeEmail } = require('../../functions/emails.js');
const { correctedEmail } = require('../../functions/scripts/backfill-client-emails.js');

describe.each([['app', normalizeEmail], ['functions', serverNormalizeEmail]])('normalizeEmail (%s)', (_name, normalize) => {
  it('lowercases and trims', () => {
    expect(normalize('  Jane@Acme.COM ')).toBe('jane@acme.com');
    expect(normalize('jane@acme.com')).toBe('jane@acme.com');
  });

  it('returns an empty string when there is no email', () => {
    for (const value of [undefined, null, '', 42]) expect(normalize(value)).toBe('');
  });
});

describe('signedInEmail', () => {
  it('uses the sign-in email over the profile copy', () => {
    expect(signedInEmail({ email: 'Old@Acme.com' }, { email: 'jane@acme.com' })).toBe('jane@acme.com');
  });

  it('falls back to the profile, then to nothing', () => {
    expect(signedInEmail({ email: 'Jane@Acme.com' }, null)).toBe('jane@acme.com');
    expect(signedInEmail(null, null)).toBe('');
  });
});

describe('correctedEmail (backfill)', () => {
  it('corrects only emails that would not match', () => {
    expect(correctedEmail('Jane@Acme.com')).toBe('jane@acme.com');
    expect(correctedEmail('jane@acme.com ')).toBe('jane@acme.com');
    expect(correctedEmail('jane@acme.com')).toBeNull();
  });

  it('leaves records without an email alone', () => {
    for (const value of [undefined, null, '']) expect(correctedEmail(value)).toBeNull();
  });
});
