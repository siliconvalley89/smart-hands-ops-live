const { normalizeEmail } = require('./emails');
const ROLES = new Set(['admin', 'adminAssistant', 'tech', 'seniorConsultant', 'client']);
const HOUR = 3600000;
function authTemplateId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return /^[A-Za-z0-9_-]{1,100}$/.test(id) ? id : '';
}
function canRequestVerification(auth, account) {
  return !!auth?.uid && ROLES.has(auth.token?.role) && account?.uid === auth.uid &&
    account.disabled !== true && account.customClaims?.role === auth.token.role &&
    !!normalizeEmail(account.email) && normalizeEmail(account.email) === normalizeEmail(auth.token.email);
}
function nextVerificationWindow(current, now, global = false) {
  const open = current && Number.isFinite(current.startedAt) && now - current.startedAt < HOUR;
  const count = open ? current.count : 0;
  if (count >= (global ? 100 : 5)) return null;
  if (!global && current && now - current.lastAt < 60000) return null;
  return { startedAt: open ? current.startedAt : now, lastAt: now, count: count + 1 };
}
function verificationParams(email, link) {
  return { to_email: normalizeEmail(email), to_name: 'SV Smart Aide user', job_status: 'Verify your email', action_url: link };
}
module.exports = { authTemplateId, canRequestVerification, nextVerificationWindow, verificationParams };
