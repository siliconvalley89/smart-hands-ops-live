// Invoice PDF layout, shared by the app (src/lib/invoice.js) and the demo seed, which saves
// invoices for seeded jobs during a reset. functions/demo/invoiceLayout.mjs is an exact copy:
// edit this file, then run `npm run sync:demo-invoice` (a unit test fails if they differ).
// No imports, so it runs unchanged in the browser and in Cloud Functions.

export const NET_TERMS_DAYS = 30;

const PACIFIC_TIME_ZONE = 'America/Los_Angeles';

const pacificDay = (date) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: PACIFIC_TIME_ZONE, year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(date).map(({ type, value }) => [type, Number(value)]));
  return { year: parts.year, month: parts.month, day: parts.day };
};

const formatDay = ({ year, month, day }, addDays = 0) => new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(Date.UTC(year, month - 1, day + addDays));

// Invoice date and due date (Net 30) as Pacific calendar days, e.g. "11/26/2026".
export function invoiceDateTexts(signedOffDate) {
  if (!signedOffDate) return { invoiceDateText: 'Pending admin sign-off', dueDateText: 'Pending admin sign-off' };
  const day = pacificDay(signedOffDate);
  return { invoiceDateText: formatDay(day), dueDateText: formatDay(day, NET_TERMS_DAYS) };
}

/**
 * Draws the invoice onto a new jsPDF document (unit pt, letter) and returns it.
 * job: { id, client, location, task, details, assignedTechName, serviceFee,
 *        serviceFeeDescription, consumables: [{ description, qty, unitPrice }] }
 * billing: invoiceBilling/invoice_details fields.
 */
export function drawInvoice(pdf, { job, billing, logoDataUrl, businessName, invoiceDateText, dueDateText, paymentHeading = 'PAYMENT DETAILS' }) {
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const left = 48;
  const right = pageWidth - 48;
  const width = right - left;
  const bottom = pageHeight - 90;
  const navy = [15, 23, 42];
  const muted = [100, 116, 139];
  const accent = [13, 148, 136];
  const rule = [226, 232, 240];
  const tableHeaderFill = [241, 245, 249];
  const money = (value) => `$${Number(value || 0).toFixed(2)}`;
  const setText = (size, style, color) => {
    pdf.setFontSize(size);
    pdf.setFont('helvetica', style);
    pdf.setTextColor(...color);
  };

  pdf.addImage(logoDataUrl, 'JPEG', left, 40, 120, 40);
  setText(16, 'bold', navy);
  pdf.text(businessName, left, 100);
  setText(26, 'bold', accent);
  pdf.text('INVOICE', right, 66, { align: 'right' });
  let metaY = 88;
  [
    ['Invoice #', job.id],
    ['Invoice date', invoiceDateText],
    ['Terms', `Net ${NET_TERMS_DAYS}`],
    ['Due date', dueDateText],
  ].forEach(([label, value]) => {
    setText(9, 'normal', muted);
    pdf.text(label, right - 200, metaY);
    setText(10, 'bold', navy);
    pdf.text(String(value), right, metaY, { align: 'right' });
    metaY += 15;
  });
  pdf.setDrawColor(...rule);
  pdf.line(left, 162, right, 162);

  let y = 184;
  const serviceColumn = 330;
  setText(8, 'bold', muted);
  pdf.text('BILL TO', left, y);
  pdf.text('SERVICE', serviceColumn, y);
  setText(11, 'normal', navy);
  const snapshot = job.billingSnapshot;
  const billLines = snapshot
    ? [snapshot.billingName, snapshot.billingContactName === snapshot.billingName ? '' : snapshot.billingContactName,
      snapshot.billingAddress || 'Billing address not provided', snapshot.billingEmail]
      .filter(Boolean).flatMap(value => pdf.splitTextToSize(value, 260))
    : [...pdf.splitTextToSize(job.clientCompany || job.companyName || job.client || 'N/A', 260), 'Billing address not on file'];
  const serviceLines = [
    ...pdf.splitTextToSize(job.task || 'N/A', right - serviceColumn),
    ...pdf.splitTextToSize(`Site: ${job.location || 'N/A'}`, right - serviceColumn),
    ...pdf.splitTextToSize(`Assigned tech: ${job.assignedTechName || 'N/A'}`, right - serviceColumn),
  ];
  billLines.forEach((line, index) => pdf.text(line, left, y + 16 + index * 14));
  serviceLines.forEach((line, index) => pdf.text(line, serviceColumn, y + 16 + index * 14));
  y += 16 + Math.max(billLines.length, serviceLines.length) * 14 + 12;

  setText(8, 'bold', muted);
  pdf.text('SERVICE DETAILS', left, y);
  setText(10, 'normal', navy);
  const detailLines = pdf.splitTextToSize(job.details || 'N/A', width);
  y += 16;
  detailLines.forEach(line => {
    if (y > bottom - 20) { pdf.addPage(); y = 60; setText(10, 'normal', navy); }
    pdf.text(line, left, y);
    y += 13;
  });
  y += 14;
  if (y > bottom - 50) { pdf.addPage(); y = 60; }

  const colDesc = left + 8;
  const descWidth = 330;
  const qtyRight = 420;
  const unitRight = 490;
  const amountRight = right - 8;
  const drawTableHeader = (top) => {
    pdf.setFillColor(...tableHeaderFill);
    pdf.rect(left, top, width, 22, 'F');
    setText(8, 'bold', muted);
    pdf.text('DESCRIPTION', colDesc, top + 14);
    pdf.text('QTY', qtyRight, top + 14, { align: 'right' });
    pdf.text('UNIT PRICE', unitRight, top + 14, { align: 'right' });
    pdf.text('AMOUNT', amountRight, top + 14, { align: 'right' });
    return top + 22;
  };
  const lineItems = [
    {
      description: `Service fee${job.serviceFeeDescription ? `: ${job.serviceFeeDescription}` : ''}`,
      qty: 1,
      unitPrice: Number(job.serviceFee || 0),
    },
    ...(job.consumables || []).map((item) => ({
      description: item.description || '',
      qty: Number(item.qty || 0),
      unitPrice: Number(item.unitPrice || 0),
    })),
  ];
  y = drawTableHeader(y);
  lineItems.forEach((item) => {
    setText(10, 'normal', navy);
    const lines = pdf.splitTextToSize(item.description, descWidth);
    const rowHeight = lines.length * 13 + 10;
    if (y + rowHeight > bottom) {
      pdf.addPage();
      y = drawTableHeader(60);
      setText(10, 'normal', navy);
    }
    lines.forEach((line, index) => pdf.text(line, colDesc, y + 15 + index * 13));
    pdf.text(String(item.qty), qtyRight, y + 15, { align: 'right' });
    pdf.text(money(item.unitPrice), unitRight, y + 15, { align: 'right' });
    pdf.text(money(item.qty * item.unitPrice), amountRight, y + 15, { align: 'right' });
    y += rowHeight;
    pdf.setDrawColor(...rule);
    pdf.line(left, y, right, y);
  });

  // Same total as calcInvoiceTotal (src/lib/invoiceTotals.js): service fee plus qty x unit price.
  const total = lineItems.reduce((sum, item) => sum + item.qty * item.unitPrice, 0);
  y += 18;
  setText(10, 'bold', muted);
  pdf.text('Total due', 456, y, { align: 'right' });
  setText(14, 'bold', accent);
  pdf.text(money(total), amountRight, y, { align: 'right' });
  y += 30;

  setText(10, 'normal', navy);
  const paymentColumns = [
    [
      ['Beneficiary', billing.beneficiary_name],
      ['Bank', billing.bank_name],
      ['Bank address', billing.bank_address],
    ],
    [
      ['Routing number', billing.routing_number],
      ['Account number', billing.account_number],
      ['Currency', billing.currency],
      ['Payment terms', billing.payment_terms],
    ],
  ].map((items) => items.map(([label, value]) => ({ label, lines: pdf.splitTextToSize(String(value || '-'), 220) })));
  const columnHeight = (items) => items.reduce((height, item) => height + 12 + item.lines.length * 12 + 6, 0);
  const boxHeight = 34 + Math.max(...paymentColumns.map(columnHeight)) + 8;
  if (y + boxHeight > bottom) {
    pdf.addPage();
    y = 60;
  }
  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(...rule);
  pdf.roundedRect(left, y, width, boxHeight, 6, 6, 'FD');
  setText(9, 'bold', accent);
  pdf.text(paymentHeading, left + 14, y + 18);
  [left + 14, left + 14 + width / 2].forEach((x, columnIndex) => {
    let itemY = y + 36;
    paymentColumns[columnIndex].forEach(({ label, lines }) => {
      setText(8, 'bold', muted);
      pdf.text(label.toUpperCase(), x, itemY);
      setText(10, 'normal', navy);
      lines.forEach((line, index) => pdf.text(line, x, itemY + 12 + index * 12));
      itemY += 12 + lines.length * 12 + 6;
    });
  });

  setText(9, 'normal', muted);
  pdf.text(`Thank you for choosing ${businessName}.`, pageWidth / 2, pageHeight - 40, { align: 'center' });
  return pdf;
}
