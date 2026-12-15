// Firebase Auth stores sign-in emails in lowercase, and client access compares a record's
// clientEmail with the sign-in email exactly. Every email is normalized before it is saved, or
// the client cannot see the record. Keep in step with functions/emails.js.
export const normalizeEmail = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');

// The email the security rules check: the sign-in email, not the editable copy on the profile.
export const signedInEmail = (profile, firebaseUser) => normalizeEmail(firebaseUser?.email || profile?.email);
