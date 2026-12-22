// Renders the saved invoice PDFs for the seeded, signed-off demo jobs, so clients can use
// "Download invoice" right after a reset. Uses the app's own layout, watermark and branding
// (exact copies of src/lib/*, kept in sync by `npm run sync:demo-invoice`), so these are the
// same PDFs an admin sign-off would save: "DEMO - NOT A REAL INVOICE" and fictional bank details.
const fs = require('fs/promises');
const path = require('path');
const { jsPDF } = require('jspdf');

let shared;
const loadShared = () => {
  shared ||= Promise.all([
    import('./invoiceLayout.mjs'),
    import('./invoiceDemo.mjs'),
    import('./branding.mjs'),
    fs.readFile(path.join(__dirname, 'media', 'invoice-logo.jpg')),
  ]);
  return shared;
};

// The job shape the app passes to buildInvoicePdf: job fields plus billing and priced consumables.
function invoiceJob(job) {
  const prices = job.billing?.consumablePrices || {};
  return {
    id: job.id,
    ...job.data,
    serviceFee: job.billing?.serviceFee || 0,
    serviceFeeDescription: job.billing?.serviceFeeDescription || '',
    consumables: job.consumables.map((item) => ({ ...item.data, unitPrice: Number(prices[item.id] || 0) })),
  };
}

/** Returns [{ jobId, path, bytes }] for every seeded job that has an invoice. */
async function renderDemoInvoices(jobs, invoiceBilling) {
  const [layout, demo, branding, logo] = await loadShared();
  const logoDataUrl = `data:image/jpeg;base64,${logo.toString('base64')}`;
  return jobs.filter((job) => job.invoice).map((job) => {
    const pdf = new jsPDF({ unit: 'pt', format: 'letter' });
    layout.drawInvoice(pdf, {
      job: invoiceJob(job),
      billing: invoiceBilling,
      logoDataUrl,
      businessName: branding.BUSINESS_NAME,
      ...layout.invoiceDateTexts(job.data.invoiceIssuedAt || job.data.adminSignedOffAt),
      paymentHeading: demo.DEMO_PAYMENT_HEADING,
    });
    demo.addDemoWatermark(pdf);
    return { jobId: job.id, path: job.invoice.path, bytes: Buffer.from(pdf.output('arraybuffer')) };
  });
}

module.exports = { renderDemoInvoices, invoiceJob };
