import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { canSeeBilling, clientCanApprove, clientScope, companyCounts, companyHint, companySavedMessage, signedOffBy } from '../../src/lib/clientAccess';

const require = createRequire(import.meta.url);
const { parseCompany, canApprove, ownsRecord } = require('../../functions/companies.js');
const { parseStaffAccount } = require('../../functions/accounts.js');

describe('parseCompany', () => {
  it('tidies the name and defaults to manager', () => {
    expect(parseCompany({ companyName: '  Acme   Labs ' })).toEqual({ companyName: 'Acme Labs', companyAccess: 'manager' });
    expect(parseCompany({ companyName: 'Acme', companyAccess: 'member' }).companyAccess).toBe('member');
  });

  it('treats a blank name as no company', () => {
    for (const data of [undefined, {}, { companyName: '  ', companyAccess: 'member' }]) expect(parseCompany(data)).toEqual({ companyName: '', companyAccess: '' });
  });

  it('rejects unknown access levels and overlong names', () => {
    expect(parseCompany({ companyName: 'Acme', companyAccess: 'admin' }).error).toMatch(/access level/);
    expect(parseCompany({ companyName: 'a'.repeat(121) }).error).toMatch(/120/);
  });
});

describe('parseStaffAccount with a company', () => {
  const base = { email: 'pat@acme.com', password: 'secret1', name: 'Pat', companyName: 'Acme', companyAccess: 'member' };

  it('keeps the company for a client and ignores it for staff', () => {
    expect(parseStaffAccount({ ...base, role: 'client' }).account).toMatchObject({ companyName: 'Acme', companyAccess: 'member' });
    expect(parseStaffAccount({ ...base, role: 'adminAssistant' }).account).not.toHaveProperty('companyName');
  });

  it('rejects a client with an invalid access level', () => {
    expect(parseStaffAccount({ ...base, role: 'client', companyAccess: 'owner' }).error).toMatch(/access level/);
  });
});

describe('client access', () => {
  const pat = { companyId: 'acme', companyAccess: 'member' };

  it('shares records within a company and nothing outside it', () => {
    expect(ownsRecord(pat, 'pat@acme.com', { companyId: 'acme', clientEmail: 'jane@acme.com' })).toBe(true);
    expect(ownsRecord(pat, 'pat@acme.com', { companyId: 'globex', clientEmail: 'pat@acme.com' })).toBe(false);
    expect(ownsRecord({}, 'pat@acme.com', { companyId: 'acme', clientEmail: 'jane@acme.com' })).toBe(false);
    expect(ownsRecord({}, 'pat@acme.com', { clientEmail: 'pat@acme.com' })).toBe(true);
    expect(ownsRecord({}, undefined, {})).toBe(false);
  });

  it('keeps approvals and billing from team members only', () => {
    expect(canApprove(pat)).toBe(false);
    expect(canApprove({ companyId: 'acme', companyAccess: 'manager' })).toBe(true);
    expect(canApprove({})).toBe(true);
    expect(clientCanApprove({ role: 'client', ...pat })).toBe(false);
    expect(clientCanApprove({ role: 'client' })).toBe(true);
    expect(canSeeBilling({ role: 'admin' })).toBe(true);
    expect(canSeeBilling({ role: 'tech' })).toBe(false);
  });

  it('looks records up by company, or by email without one', () => {
    expect(clientScope({ companyId: 'acme' }, { email: 'pat@acme.com' })).toEqual({ field: 'companyId', value: 'acme' });
    expect(clientScope({}, { email: 'pat@acme.com' })).toEqual({ field: 'clientEmail', value: 'pat@acme.com' });
  });
});

describe('company labels', () => {
  const companies = companyCounts([
    { role: 'client', companyName: 'Acme' }, { role: 'client', companyName: 'Acme' }, { role: 'client' }, { role: 'tech', companyName: 'Old' },
  ]);

  it('counts logins per company and warns when a name is new', () => {
    expect(companies).toEqual([{ name: 'Acme', people: 2 }]);
    expect(companyHint(' acme ', companies)).toBe('Shares all jobs at Acme. 2 logins in this company.');
    expect(companyHint('Acmee', companies)).toBe('New company: Acmee');
    expect(companyHint('', companies)).toMatch(/No company/);
  });

  it('says how many jobs saving a company linked, and when there were none', () => {
    expect(companySavedMessage('pat@acme.com', { companyName: 'Acme', jobs: 3 })).toMatch(/^Saved\. 3 jobs under pat@acme\.com linked to Acme\./);
    expect(companySavedMessage('pat@acme.com', { companyName: 'Acme', jobs: 0 })).toMatch(/no jobs were found under pat@acme\.com/);
    expect(companySavedMessage('pat@acme.com', { companyName: '', jobs: 1 })).toMatch(/only the 1 job under/);
  });

  it('names who signed off', () => {
    expect(signedOffBy({ clientSignedOffBy: 'pat@acme.com', clientSignedOffName: 'Pat' })).toBe('Pat (pat@acme.com)');
    expect(signedOffBy({ clientSignedOff: true })).toBe('');
  });
});
