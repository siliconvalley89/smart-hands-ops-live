import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  MAX_FAILURES, FAILURE_WINDOW_MS, LOCKOUT_MS, parseDemoSignInRequest, codesMatch, lockoutStatus, stateAfterFailure, clientIpKey,
} = require('../../functions/demo/access.js');
const { PERSONAS, PERSONA_KEYS, PERSONA_UIDS, publicPersonaList } = require('../../functions/demo/personas.js');

describe('parseDemoSignInRequest', () => {
  it('accepts an access code alone or with a known persona', () => {
    expect(parseDemoSignInRequest({ accessCode: 'abc' })).toEqual({ accessCode: 'abc', persona: null });
    expect(parseDemoSignInRequest({ accessCode: 'abc', persona: 'client' })).toEqual({ accessCode: 'abc', persona: 'client' });
  });

  it('refuses requests that try to name a uid, role, email or tenant', () => {
    for (const extra of [{ uid: 'demo-admin' }, { role: 'admin' }, { email: 'x@sv-demo.example' }, { tenantId: 't' }]) {
      expect(parseDemoSignInRequest({ accessCode: 'abc', ...extra })).toEqual({ error: 'Invalid request.' });
    }
  });

  it('refuses unknown personas, missing or oversized codes, and non-objects', () => {
    expect(parseDemoSignInRequest({ accessCode: 'abc', persona: 'superuser' })).toEqual({ error: 'Unknown demo role.' });
    expect(parseDemoSignInRequest({ accessCode: 'abc', persona: 'toString' })).toEqual({ error: 'Unknown demo role.' });
    expect(parseDemoSignInRequest({})).toEqual({ error: 'Enter the demo access code.' });
    expect(parseDemoSignInRequest({ accessCode: 'x'.repeat(129) })).toEqual({ error: 'Enter the demo access code.' });
    expect(parseDemoSignInRequest(null)).toEqual({ error: 'Invalid request.' });
    expect(parseDemoSignInRequest(['abc'])).toEqual({ error: 'Invalid request.' });
  });
});

describe('codesMatch', () => {
  it('matches the configured code, ignoring surrounding whitespace', () => {
    expect(codesMatch('open-sesame', 'open-sesame')).toBe(true);
    expect(codesMatch(' open-sesame ', 'open-sesame\n')).toBe(true);
  });

  it('rejects wrong, empty or non-string codes and an unset secret', () => {
    expect(codesMatch('open-sesamE', 'open-sesame')).toBe(false);
    expect(codesMatch('', 'open-sesame')).toBe(false);
    expect(codesMatch(undefined, 'open-sesame')).toBe(false);
    expect(codesMatch('anything', '')).toBe(false);
    expect(codesMatch('DEMO_DISABLED', '  ')).toBe(false);
  });
});

describe('lockout', () => {
  const now = 1_000_000_000;

  it('locks an IP after five failures inside the window', () => {
    let state;
    for (let i = 1; i < MAX_FAILURES; i += 1) {
      state = stateAfterFailure(state, now + i);
      expect(lockoutStatus(state, now + i).blocked).toBe(false);
    }
    state = stateAfterFailure(state, now + MAX_FAILURES);
    expect(state.failures).toBe(MAX_FAILURES);
    expect(lockoutStatus(state, now + MAX_FAILURES + 1)).toEqual({ blocked: true, retryAfterMs: LOCKOUT_MS - 1 });
  });

  it('unlocks after the lockout and starts counting again', () => {
    let state;
    for (let i = 0; i < MAX_FAILURES; i += 1) state = stateAfterFailure(state, now);
    const later = now + LOCKOUT_MS + 1;
    expect(lockoutStatus(state, later).blocked).toBe(false);
    expect(stateAfterFailure(state, later)).toEqual({ failures: 1, windowStartMs: later, lockedUntilMs: 0 });
  });

  it('forgets old failures once the window passes', () => {
    const state = stateAfterFailure(stateAfterFailure(undefined, now), now + 1);
    expect(stateAfterFailure(state, now + FAILURE_WINDOW_MS + 5).failures).toBe(1);
  });

  it('keys lockouts by a hash of the IP, never the IP itself', () => {
    expect(clientIpKey('203.0.113.7')).toMatch(/^[0-9a-f]{64}$/);
    expect(clientIpKey('203.0.113.7')).not.toContain('203.0.113.7');
  });
});

describe('personas', () => {
  it('offers eight personas covering every role, with two client companies, one of three people', () => {
    expect(PERSONA_KEYS).toEqual(['admin', 'adminAssistant', 'tech', 'seniorConsultant', 'client', 'clientTeamManager', 'clientTeamMember', 'clientSample']);
    expect(PERSONA_KEYS.map((key) => PERSONAS[key].role)).toEqual(['admin', 'adminAssistant', 'tech', 'seniorConsultant', 'client', 'client', 'client', 'client']);
    expect(['client', 'clientTeamManager', 'clientTeamMember'].map((key) => PERSONAS[key].companyId)).toEqual(Array(3).fill(PERSONAS.client.companyId));
    expect(PERSONAS.clientTeamMember.companyAccess).toBe('member');
    expect(PERSONAS.clientSample.companyId).not.toBe(PERSONAS.client.companyId);
    expect(new Set(PERSONA_UIDS).size).toBe(PERSONA_KEYS.length);
    expect(new Set(PERSONA_KEYS.map((key) => PERSONAS[key].email)).size).toBe(PERSONA_KEYS.length);
  });

  it('uses only reserved .example email addresses', () => {
    for (const key of PERSONA_KEYS) expect(PERSONAS[key].email).toMatch(/\.example$/);
  });

  it('never exposes UIDs or emails to the sign-in screen', () => {
    for (const persona of publicPersonaList()) {
      expect(Object.keys(persona).sort()).toEqual(['description', 'displayName', 'key', 'label']);
    }
  });
});
