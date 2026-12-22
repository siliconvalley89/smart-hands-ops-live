import { describe, expect, it } from 'vitest';
import { isFieldRole, requiresEmailVerification, roleLabel } from '../../src/lib/roles';

describe('roleLabel', () => {
  it('labels the staff roles people read on screen', () => {
    expect(roleLabel('adminAssistant')).toBe('Admin Assistant');
    expect(roleLabel('seniorConsultant')).toBe('Senior Consultant');
  });

  it('passes other roles through unchanged', () => {
    expect(roleLabel('admin')).toBe('admin');
    expect(roleLabel(undefined)).toBeUndefined();
  });
});

describe('isFieldRole', () => {
  it('treats technicians and senior consultants as field staff', () => {
    expect(isFieldRole('tech')).toBe(true);
    expect(isFieldRole('seniorConsultant')).toBe(true);
    expect(isFieldRole('adminAssistant')).toBe(false);
  });
});

describe('requiresEmailVerification', () => {
  it.each(['admin', 'adminAssistant', 'tech', 'seniorConsultant', 'client'])(
    'requires verification for unverified %s accounts without interrupting verified accounts',
    (role) => {
      expect(requiresEmailVerification(role, false)).toBe(true);
      expect(requiresEmailVerification(role, undefined)).toBe(true);
      expect(requiresEmailVerification(role, true)).toBe(false);
    },
  );

  it('preserves the existing account-not-set-up flow for missing or unknown roles', () => {
    expect(requiresEmailVerification(undefined, false)).toBe(false);
    expect(requiresEmailVerification(null, false)).toBe(false);
    expect(requiresEmailVerification('unknown', false)).toBe(false);
  });
});
