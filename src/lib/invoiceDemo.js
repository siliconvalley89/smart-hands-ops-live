// Demo-only invoice marking. Kept free of Firebase imports so it can be unit-tested with jsPDF.
export const DEMO_INVOICE_WATERMARK = 'DEMO — NOT A REAL INVOICE';

export const DEMO_PAYMENT_HEADING = 'SAMPLE BANK DETAILS (FICTIONAL)';

const WATERMARK_ANGLE_DEG = 35;

// Draws a large, translucent diagonal watermark centred on every page.
export function addDemoWatermark(pdf, text = DEMO_INVOICE_WATERMARK) {
  const radians = (WATERMARK_ANGLE_DEG * Math.PI) / 180;
  for (let page = 1; page <= pdf.getNumberOfPages(); page += 1) {
    pdf.setPage(page);
    const width = pdf.internal.pageSize.getWidth();
    const height = pdf.internal.pageSize.getHeight();
    pdf.saveGraphicsState();
    pdf.setGState(new pdf.GState({ opacity: 0.14 }));
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(46);
    pdf.setTextColor(220, 38, 38);
    // jsPDF rotates text around its start point, so offset the start to centre the line.
    const half = pdf.getTextWidth(text) / 2;
    pdf.text(text, width / 2 - half * Math.cos(radians), height / 2 + half * Math.sin(radians), { angle: WATERMARK_ANGLE_DEG });
    pdf.restoreGraphicsState();
  }
  return pdf;
}
