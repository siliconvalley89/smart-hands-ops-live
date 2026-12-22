const MAX_QUOTE_LINES = 50;
const serviceTerms = require('./serviceTerms.json');

const toCents = (amount) => Math.round(Number(amount) * 100);

function toMillis(value) {
  return typeof value?.toMillis === 'function' ? value.toMillis() : new Date(value).getTime();
}

function quoteTotalCents(lines, serviceFee) {
  return lines.reduce((sum, line) => sum + toCents(line.qty * line.unitPrice), 0) + toCents(serviceFee || 0);
}

function quoteLinesProblem(lines) {
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > MAX_QUOTE_LINES) {
    return `Add between 1 and ${MAX_QUOTE_LINES} line items.`;
  }
  for (const line of lines) {
    if (typeof line?.description !== 'string' || !line.description.trim()) return 'Each line needs a description.';
    if (!Number.isInteger(line.qty) || line.qty < 1) return 'Quantities must be whole numbers of 1 or more.';
    if (!Number.isFinite(line.unitPrice) || line.unitPrice < 0) return 'Unit prices must be zero or more.';
  }
  return null;
}

function quoteAcceptProblem(quote, nowMs) {
  if (quote.status !== 'Sent') return 'This quote is no longer open to accept.';
  if (!(toMillis(quote.validUntil) > nowMs)) return 'This quote has expired.';
  return quoteLinesProblem(quote.lines);
}

function termsAcceptanceProblem(data) {
  if (data?.termsAccepted !== true) return 'Acknowledge the service terms before accepting the quote.';
  if (data.termsVersion !== serviceTerms.version) return 'Service terms have changed. Refresh the app and review them before accepting.';
  return null;
}

function quoteTermsReceipt(quote, { client, quoteId, now }) {
  return {
    version: serviceTerms.version,
    documentPath: serviceTerms.path,
    acknowledgment: serviceTerms.acknowledgment,
    acceptedAt: now,
    acceptedBy: client.email,
    approverUid: client.uid,
    companyId: quote.companyId || client.user.companyId || '',
    companyName: client.user.companyName || quote.companyName || '',
    quoteId,
    totalCents: quoteTotalCents(quote.lines, quote.serviceFee),
    currency: 'USD',
  };
}

// acceptedBy is the verified email of the person who accepted, who may be a colleague of clientEmail
function buildQuoteJob(quote, { quoteId, acceptedBy, now }) {
  return {
    job: {
      client: quote.client || '',
      clientEmail: quote.clientEmail,
      ...(quote.companyId ? { companyId: quote.companyId, companyName: quote.companyName || '' } : {}),
      clientPhone: quote.clientPhone || '',
      location: quote.location || '',
      rawLocation: quote.location || '',
      lat: Number.isFinite(quote.lat) ? quote.lat : null,
      lng: Number.isFinite(quote.lng) ? quote.lng : null,
      task: quote.task || '',
      details: quote.details || '',
      serialNumber: '',
      scheduledFor: null,
      scheduledEnd: null,
      status: 'Pending',
      assignedTechName: '',
      assignedTechEmail: '',
      assignedTechDistanceMiles: null,
      assignedTechDistanceKm: null,
      billingMigrated: true,
      invoiceSent: false,
      clientSignedOff: false,
      source: 'quote',
      quoteId,
      createdByRole: 'client',
      createdAt: now,
      updatedBy: acceptedBy,
    },
    billing: {
      serviceFee: Number(quote.serviceFee || 0),
      serviceFeeDescription: quote.serviceFeeDescription || '',
      quoteId,
      updatedAt: now,
    },
    consumables: quote.lines.map((line) => ({
      description: line.description.trim(),
      qty: line.qty,
      unitPrice: line.unitPrice,
    })),
  };
}

module.exports = { quoteTotalCents, quoteLinesProblem, quoteAcceptProblem, termsAcceptanceProblem, quoteTermsReceipt, buildQuoteJob };
