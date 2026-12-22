import { addPacificDays, pacificDayOf, pacificToMs } from './pacificTime.js';

// Explicit timestamps are introduced only for the first issuance of a new invoice.
const DAY_MS = 24 * 60 * 60 * 1000;
const asMillis = (value) => {
  if (value == null) return null;
  const n = typeof value?.toMillis === 'function' ? value.toMillis() : new Date(value).getTime();
  return Number.isFinite(n) ? n : null;
};
const hasIssueTerms = job => Object.hasOwn(job, 'invoiceIssuedAt') || Object.hasOwn(job, 'invoiceDueAt');

function invoiceIssueMillis(job) {
  return asMillis(hasIssueTerms(job) ? job.invoiceIssuedAt : job.adminSignedOffAt);
}

function invoiceDueMillis(job) {
  const issue = invoiceIssueMillis(job);
  if (issue === null) return null;
  // Historic PDFs and reminders used signoff + 30 elapsed days.
  if (!hasIssueTerms(job)) return issue + 30 * DAY_MS;
  const due = asMillis(job.invoiceDueAt);
  return due !== null && due > issue ? due : null;
}

// New invoices are due through the end of their printed Pacific calendar due date.
// Calculate the following midnight, accommodating daylight-saving transitions.
function newInvoiceDates(issueDate) {
  return {
    invoiceIssuedAt: issueDate,
    invoiceDueAt: new Date(pacificToMs(addPacificDays(pacificDayOf(issueDate), 31)) - 1),
  };
}

export { invoiceIssueMillis, invoiceDueMillis, hasIssueTerms, newInvoiceDates };
