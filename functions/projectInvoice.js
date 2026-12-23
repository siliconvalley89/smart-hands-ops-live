const locked = (job, billing) => !job || job.isTestData || job.status === 'Completed' ||
  job.billingMigrated !== true || job.invoiceSent || job.invoicePdfPath || job.adminSignedOff || billing?.billingSnapshot;
function linkProblem(anchor, child, anchorBilling, childBilling, hasItems, hasPayments) {
  if (locked(anchor, anchorBilling) || locked(child, childBilling)) return 'Both work orders must be open, genuine and uninvoiced.';
  if (!anchor.companyId || anchor.companyId !== child.companyId) return 'Choose two work orders belonging to the same registered company.';
  if (anchor.invoiceParentId || child.invoiceParentId || child.invoiceChildIds?.length || (anchor.invoiceChildIds || []).length >= 3) return 'Already linked or project limit reached (three additional work orders).';
  if (Number(childBilling?.serviceFee || 0) !== 0 || hasItems || hasPayments || childBilling?.billingOverride || childBilling?.billingDeliveryOverride || Object.keys(childBilling?.consumablePrices || {}).length) return 'The linked work order must have zero charges, no payments or billing overrides. Record project charges on the invoice work order.';
  return null;
}
function issueProblem(anchorId, job, children, billing) {
  const ids = job.invoiceChildIds || [];
  if (!job.companyId || job.isTestData || job.status !== 'Completed' || !job.adminSignedOff || job.invoiceSent ||
      ids.length < 1 || ids.length > 3 || new Set(ids).size !== ids.length || children.length !== ids.length ||
      !children.every(child => child && child.companyId === job.companyId && !child.isTestData && child.invoiceParentId === anchorId &&
        child.status === 'Completed' && child.adminSignedOff && !child.invoiceSent && !child.invoicePdfPath)) return 'Close and verify every linked work order before issuing the invoice.';
  if (!Number.isFinite(Number(billing?.serviceFee)) || Number(billing.serviceFee) <= 0) return 'Finalize the positive project service fee before issuing.';
  return null;
}
function completionEvidencePresent(job) {
  const counts = job.photoCounts || {};
  const exception = job.photoException;
  return (counts.before >= 1 && counts.after >= 1) ||
    Boolean(exception?.status === 'approved' && job.assignedTechEmail && exception.technicianEmail === job.assignedTechEmail);
}
module.exports = { linkProblem, issueProblem, completionEvidencePresent };
