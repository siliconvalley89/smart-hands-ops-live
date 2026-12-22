// Private company-level delivery configuration. These fields are never authentication
// identities or record ownership keys. Only a verified admin may approve changes.
const { normalizeEmail } = require('./emails');

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
function validEmail(value) {
  const email = normalizeEmail(value);
  return email.length <= 254 && EMAIL.test(email) ? email : '';
}
function text(value, max) {
  if (typeof value !== 'string' || value.length > max) return '';
  // Permit tabs and line feeds in multiline addresses; reject other controls.
  if (Array.from(value).some(char => {
    const code = char.charCodeAt(0);
    return code <= 8 || (code >= 11 && code <= 31) || code === 127;
  })) return '';
  return value.trim();
}
function parseBillingContact(input) {
  const billingEmail = validEmail(input?.billingEmail);
  const billingName = text(input?.billingName, 160);
  const billingContactName = text(input?.billingContactName, 120);
  const billingAddress = text(input?.billingAddress, 500);
  return billingEmail && billingName && billingContactName && billingAddress &&
    !/[\r\n]/.test(billingName + billingContactName) && billingAddress.split(/\r?\n/).length <= 8
    ? { billingEmail, billingName, billingContactName, billingAddress } : null;
}
function parseDeliveryContact(input) {
  const billingEmail = validEmail(input?.billingEmail);
  const billingContactName = text(input?.billingContactName, 120);
  return billingEmail && billingContactName && !/[\r\n]/.test(billingContactName)
    ? { billingEmail, billingContactName } : null;
}
function parseContactProfile(input) {
  if (!input || !Array.isArray(input.operationalEmails) || input.operationalEmails.length > 10) return null;
  const operationalEmails = [...new Set(input.operationalEmails.map(validEmail))];
  const commercialEmail = validEmail(input.commercialEmail);
  const billing = parseBillingContact(input);
  if (!operationalEmails.length || operationalEmails.includes('') || !commercialEmail || !billing) return null;
  return { operationalEmails, commercialEmail, ...billing };
}

// Jobs/quotes normally carry the company ID after a server trigger. Resolve the
// client's existing account as well, to cover the period before that trigger runs.
// Never look up by a submitted company name or by a billing/operational alias.
async function readContactContext(db, record, tx) {
  const read = ref => tx ? tx.get(ref) : ref.get();
  const email = validEmail(record.clientEmail);
  const matches = email ? await read(db.collection('users').where('email', '==', email).limit(2)) : null;
  const user = matches?.docs[0]?.data();
  const companyId = record.companyId || (user?.role === 'client' ? user.companyId : '') || '';
  if ((matches?.docs.length || 0) > 1 || (user && user.role !== 'client') ||
      (record.companyId && user && record.companyId !== (user.companyId || ''))) {
    return { blocked: true, companyId };
  }
  if (!companyId) return { companyId: '', email, user };
  const company = await read(db.collection('companies').doc(companyId));
  if (!company.exists) return { blocked: true, companyId };
  const saved = company.get('contactProfile');
  return { companyId, companyName: company.get('name') || '', email, user, profile: saved?.verified === true ? parseContactProfile(saved) : null };
}
function notificationRecipients(context, category, { allowLegacyCompany = false } = {}) {
  if (context.blocked) return [];
  const p = context.profile;
  if (p) {
    if (category === 'operational') return p.operationalEmails;
    if (category === 'commercial') return [p.commercialEmail];
    if (category === 'billing') return [p.billingEmail];
    return [];
  }
  // Existing single-contact customers keep their original routing. For companies,
  // missing billing details are a review hold, not permission to use job email.
  if (context.companyId && category === 'billing' && !allowLegacyCompany) return [];
  if (context.companyId && category === 'commercial' && context.user?.companyAccess === 'member' && !allowLegacyCompany) return [];
  return context.email ? [context.email] : [];
}

function invoiceIdentityMatches(snapshot, context) {
  if (!snapshot) return true; // previously issued legacy invoice
  if (context.blocked) return false;
  return snapshot.companyId === context.companyId &&
    (Boolean(snapshot.companyId) || snapshot.clientEmail === context.email);
}
// An independently verified job-specific billing override is allowed only
// before the invoice snapshot is locked. It cannot move across client identities.
function effectiveBillingContext(context, billing) {
  const override = billing?.billingOverride;
  if (!override) return billing?.billingSnapshot?.source === 'override' ? { ...context, blocked: true } : context;
  if (!invoiceIdentityMatches(override, context) || override.verified !== true) return { ...context, blocked: true };
  const parsed = parseBillingContact(override);
  return parsed ? { ...context, profile: { ...context.profile, ...parsed }, override: true } : { ...context, blocked: true };
}
// Already-issued invoices may need a different AP recipient. This override is
// delivery-only: never use it to prepare or change the immutable bill-to snapshot.
function effectiveDeliveryContext(context, billing) {
  const effective = effectiveBillingContext(context, billing);
  const delivery = billing?.billingDeliveryOverride;
  if (!delivery) return effective;
  if (effective.blocked || !invoiceIdentityMatches(billing?.billingSnapshot, context) ||
      !invoiceIdentityMatches(delivery, context) || delivery.verified !== true) return { ...effective, blocked: true };
  const parsed = parseDeliveryContact(delivery);
  return parsed ? { ...effective, profile: { ...effective.profile, ...parsed } } : { ...effective, blocked: true };
}
function snapshotForInvoice(context, job, options) {
  const email = notificationRecipients(context, 'billing', options)[0];
  if (!email) return null;
  const p = context.profile;
  return {
    source: context.override ? 'override' : p ? 'company' : 'legacy',
    companyId: context.companyId,
    clientEmail: context.email,
    billingEmail: email,
    billingName: p?.billingName || job.clientCompany || job.companyName || job.client || 'Customer',
    billingContactName: p?.billingContactName || job.client || 'Customer',
    // Never silently label a data-center service location as a billing address.
    billingAddress: p?.billingAddress || '',
  };
}

module.exports = { validEmail, parseBillingContact, parseDeliveryContact, parseContactProfile, readContactContext, notificationRecipients, invoiceIdentityMatches, effectiveBillingContext, effectiveDeliveryContext, snapshotForInvoice };
