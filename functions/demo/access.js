// Shared demo access code: request validation, constant-time comparison and per-IP lockout.
const crypto = require('crypto');
const { PERSONA_KEYS } = require('./personas');

const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const LOCKOUT_MS = 15 * 60 * 1000;
const MAX_CODE_LENGTH = 128;

/**
 * Accepts only { accessCode, persona? }. Returns { accessCode, persona } or { error }.
 * The request can never name a UID, email, role or tenant.
 */
function parseDemoSignInRequest(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { error: 'Invalid request.' };
  const extra = Object.keys(data).filter((key) => key !== 'accessCode' && key !== 'persona');
  if (extra.length) return { error: 'Invalid request.' };
  const { accessCode, persona } = data;
  if (typeof accessCode !== 'string' || !accessCode.length || accessCode.length > MAX_CODE_LENGTH) {
    return { error: 'Enter the demo access code.' };
  }
  if (persona !== undefined && persona !== null && !PERSONA_KEYS.includes(persona)) {
    return { error: 'Unknown demo role.' };
  }
  return { accessCode, persona: persona || null };
}

// Hashing first gives equal-length buffers, so timingSafeEqual never leaks the code length.
function codesMatch(provided, expected) {
  const expectedCode = String(expected || '').trim();
  if (!expectedCode || typeof provided !== 'string') return false;
  const digest = (value) => crypto.createHash('sha256').update(value, 'utf8').digest();
  return crypto.timingSafeEqual(digest(provided.trim()), digest(expectedCode));
}

// state: { failures, windowStartMs, lockedUntilMs } (all optional)
function lockoutStatus(state, nowMs) {
  const lockedUntilMs = Number(state?.lockedUntilMs) || 0;
  if (lockedUntilMs > nowMs) return { blocked: true, retryAfterMs: lockedUntilMs - nowMs };
  return { blocked: false, retryAfterMs: 0 };
}

function stateAfterFailure(state, nowMs) {
  const windowOpen = state && nowMs - (Number(state.windowStartMs) || 0) < FAILURE_WINDOW_MS && !(Number(state.lockedUntilMs) > 0 && Number(state.lockedUntilMs) <= nowMs);
  const failures = (windowOpen ? Number(state.failures) || 0 : 0) + 1;
  const windowStartMs = windowOpen ? Number(state.windowStartMs) : nowMs;
  return {
    failures,
    windowStartMs,
    lockedUntilMs: failures >= MAX_FAILURES ? nowMs + LOCKOUT_MS : 0,
  };
}

const clientIpKey = (ip) => crypto.createHash('sha256').update(String(ip || 'unknown')).digest('hex');

module.exports = {
  MAX_FAILURES,
  FAILURE_WINDOW_MS,
  LOCKOUT_MS,
  parseDemoSignInRequest,
  codesMatch,
  lockoutStatus,
  stateAfterFailure,
  clientIpKey,
};
