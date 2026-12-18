// Fixed demo sign-in personas. The demoSignIn callable only ever mints tokens for these
// UIDs; a request names a persona key and can never name a UID, email or role.
// All data is fictional; emails use the reserved .example domain (RFC 2606).
const PERSONAS = Object.freeze({
  admin: Object.freeze({
    uid: 'demo-admin',
    email: 'admin@sv-demo.example',
    displayName: 'Avery Admin (Demo)',
    role: 'admin',
    label: 'Admin',
    description: 'Dispatch, invoicing, rates, inventory and the audit log.',
  }),
  adminAssistant: Object.freeze({
    uid: 'demo-admin-assistant',
    email: 'assistant@sv-demo.example',
    displayName: 'Jordan Assistant (Demo)',
    role: 'adminAssistant',
    label: 'Admin Assistant',
    description: 'Scheduling board, open jobs and reschedule requests.',
  }),
  tech: Object.freeze({
    uid: 'demo-tech',
    email: 'tech@sv-demo.example',
    displayName: 'Riley Tech (Demo)',
    role: 'tech',
    label: 'Technician',
    description: 'Assigned work orders, GPS check-in/out, photos and parts.',
  }),
  seniorConsultant: Object.freeze({
    uid: 'demo-senior-consultant',
    email: 'consultant@sv-demo.example',
    displayName: 'Morgan Consultant (Demo)',
    role: 'seniorConsultant',
    label: 'Senior Consultant',
    description: 'Field work orders with senior-level scope.',
  }),
  client: Object.freeze({
    uid: 'demo-client',
    email: 'client@sv-demo.example',
    displayName: 'Casey Client (Demo)',
    role: 'client',
    companyId: 'demo-company-example',
    companyName: 'Example Compute Co. (Demo)',
    companyAccess: 'manager',
    label: 'Client, Example Compute',
    description: 'Client portal for Example Compute Co. (Demo): jobs, sign-off, invoices and online payment.',
  }),
  // Two more people at Example Compute, so the demo shows a company whose people share its jobs:
  // a second manager, and a team member who can't sign off, accept quotes or pay.
  clientTeamManager: Object.freeze({
    uid: 'demo-client-team-manager',
    email: 'jamie@example-compute.example',
    displayName: 'Jamie Example (Demo)',
    role: 'client',
    companyId: 'demo-company-example',
    companyName: 'Example Compute Co. (Demo)',
    companyAccess: 'manager',
    label: 'Client, Example Compute (2nd manager)',
    description: "Casey's co-manager at Example Compute Co. (Demo): the same company jobs, invoices and approvals.",
  }),
  clientTeamMember: Object.freeze({
    uid: 'demo-client-team-member',
    email: 'taylor@example-compute.example',
    displayName: 'Taylor Example (Demo)',
    role: 'client',
    companyId: 'demo-company-example',
    companyName: 'Example Compute Co. (Demo)',
    companyAccess: 'member',
    label: 'Client, Example Compute (team member)',
    description: 'Sees every Example Compute job, photo and chat and can request work or a new time, but cannot sign off, accept quotes, see invoices or pay.',
  }),
  // A second client company, to show that each client portal sees only its own jobs.
  clientSample: Object.freeze({
    uid: 'demo-client-sample',
    email: 'ops@sample-ridge.example',
    displayName: 'Sam Ridge (Demo)',
    role: 'client',
    companyId: 'demo-company-sample',
    companyName: 'Sample Ridge Labs (Demo)',
    companyAccess: 'manager',
    label: 'Client, Sample Ridge Labs',
    description: 'A second client portal: only Sample Ridge Labs (Demo) jobs, including an overdue invoice.',
  }),
});

const PERSONA_KEYS = Object.freeze(Object.keys(PERSONAS));
const PERSONA_UIDS = Object.freeze(PERSONA_KEYS.map((key) => PERSONAS[key].uid));

// A persona's users/{uid} document.
const personaProfile = ({ uid, email, displayName, role, companyId, companyName, companyAccess }) => ({
  uid, email, displayName, role, mustChangePassword: false, demoPersona: true, ...(companyId ? { companyId, companyName, companyAccess } : {}),
});

// What the sign-in screen is allowed to see: no UIDs or emails.
const publicPersonaList = () => PERSONA_KEYS.map((key) => ({
  key,
  label: PERSONAS[key].label,
  displayName: PERSONAS[key].displayName,
  description: PERSONAS[key].description,
}));

module.exports = { PERSONAS, PERSONA_KEYS, PERSONA_UIDS, personaProfile, publicPersonaList };
