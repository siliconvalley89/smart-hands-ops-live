import { describe, expect, it } from 'vitest';
import { jsPDF } from 'jspdf';
import { DEMO_INVOICE_WATERMARK, DEMO_PAYMENT_HEADING, addDemoWatermark } from '../../src/lib/invoiceDemo';

describe('demo invoice marking', () => {
  it('labels the demo bank block as fictional', () => {
    expect(DEMO_PAYMENT_HEADING).toBe('SAMPLE BANK DETAILS (FICTIONAL)');
  });

  it('stamps the watermark on every page', () => {
    const pdf = new jsPDF({ unit: 'pt', format: 'letter' });
    pdf.text('Page one', 48, 100);
    pdf.addPage();
    pdf.text('Page two', 48, 100);
    addDemoWatermark(pdf);

    expect(DEMO_INVOICE_WATERMARK).toBe('DEMO — NOT A REAL INVOICE');
    const pages = pdf.internal.pages.slice(1).map((ops) => ops.join('\n'));
    expect(pages).toHaveLength(2);
    // jsPDF writes the em dash as the WinAnsi byte 0x97 (PDF readers decode it back to U+2014).
    for (const content of pages) expect(content).toMatch(/DEMO \x97 NOT A REAL INVOICE/);
  });
});
