// What a client login may see and do; firestore.rules and functions/companies.js enforce the same.
import { signedInEmail } from './emails';

export const COMPANY_ACCESS_LABELS = { manager: 'Manager', member: 'Team member' };
export const COMPANY_ACCESS_HINT = 'Managers can sign off work, accept quotes, pay and see invoices. Team members can view jobs and photos, upload job documents, chat, and request work or a new time.';

// The field and value that select a client's records: their company's, or their own without one.
export const clientScope = (profile, firebaseUser) => (profile?.companyId
  ? { field: 'companyId', value: profile.companyId }
  : { field: 'clientEmail', value: signedInEmail(profile, firebaseUser) });

// False for company team members.
export const clientCanApprove = (profile) => profile?.role === 'client' && profile.companyAccess !== 'member';

export const canSeeBilling = (profile) => profile?.role === 'admin' || clientCanApprove(profile);

// Who signed a job off, for jobs signed since names were recorded.
export const signedOffBy = (job) => {
  if (!job?.clientSignedOffBy) return '';
  return job.clientSignedOffName ? `${job.clientSignedOffName} (${job.clientSignedOffBy})` : job.clientSignedOffBy;
};

// Companies already in use, with how many logins each has, from the admin's user list.
export const companyCounts = (users) => {
  const counts = new Map();
  for (const user of users || []) {
    if (user.role === 'client' && user.companyName) counts.set(user.companyName, (counts.get(user.companyName) || 0) + 1);
  }
  return [...counts].map(([name, people]) => ({ name, people })).sort((a, b) => a.name.localeCompare(b.name));
};

// Says whether a typed name joins an existing company or makes a new one, so a typo is noticed.
export const companyHint = (name, companies) => {
  const typed = (name || '').trim().replace(/\s+/g, ' ');
  if (!typed) return 'No company: sees only jobs under their own email.';
  const match = companies.find((company) => company.name.toLowerCase() === typed.toLowerCase());
  if (!match) return `New company: ${typed}`;
  return `Shares all jobs at ${match.name}. ${match.people} ${match.people === 1 ? 'login' : 'logins'} in this company.`;
};

// What saving a company did with this person's jobs, so an admin can see whether they were linked.
export const companySavedMessage = (email, { companyName, jobs = 0 }) => {
  const count = `${jobs} ${jobs === 1 ? 'job' : 'jobs'}`;
  const refresh = 'If they are signed in, they need to refresh the page.';
  if (!companyName) return `Saved. No company; they see only the ${count} under their own email. ${refresh}`;
  if (!jobs) return `Saved, but no jobs were found under ${email}. A job links by its client email. ${refresh}`;
  return `Saved. ${count} under ${email} linked to ${companyName}. ${refresh}`;
};
