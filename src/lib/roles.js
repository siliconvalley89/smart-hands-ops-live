export const isFieldRole = (role) => role === 'tech' || role === 'seniorConsultant';

// Match all supported sign-in roles without gating users whose profile has not loaded.
export const requiresEmailVerification = (role, emailVerified) =>
  (role === 'admin' || role === 'adminAssistant' || role === 'client' || isFieldRole(role)) &&
  emailVerified !== true;

const ROLE_LABELS = { adminAssistant: 'Admin Assistant', seniorConsultant: 'Senior Consultant' };

export const roleLabel = (role) => ROLE_LABELS[role] ?? role;
