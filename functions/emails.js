// Firebase Auth stores sign-in emails in lowercase, and client access compares a record's
// clientEmail with the sign-in email exactly. Every email is normalized before it is saved, or
// the client cannot see the record. Keep in step with src/lib/emails.js.
const normalizeEmail = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');

module.exports = { normalizeEmail };
