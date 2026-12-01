// Regenerates the demo's sample job attachments: small, clearly fictional PDFs.
// From the repo root (uses the app's jspdf dependency):  node functions/demo/media/make-demo-files.mjs
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsPDF } from 'jspdf';

const outDir = path.dirname(fileURLToPath(import.meta.url));

function samplePdf(fileName, title, lines) {
  const pdf = new jsPDF({ unit: 'pt', format: 'letter' });
  pdf.setProperties({ title, creator: 'SV Smart Aide demo seed' });
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(18);
  pdf.text(title, 48, 72);
  pdf.setFontSize(10);
  pdf.setTextColor(185, 28, 28);
  pdf.text('SAMPLE DOCUMENT - FICTIONAL DEMO DATA', 48, 92);
  pdf.setTextColor(15, 23, 42);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(11);
  lines.forEach((line, index) => pdf.text(line, 48, 128 + index * 18));
  const out = path.join(outDir, fileName);
  writeFileSync(out, Buffer.from(pdf.output('arraybuffer')));
  console.log(fileName.padEnd(32), `${Buffer.byteLength(pdf.output())} bytes`);
}

samplePdf('rack-elevation-sample.pdf', 'Rack elevation - Cage 7, Rack R12', [
  'U42-U41  Patch panel PP-1 (24 x Cat6A)',
  'U40      Top-of-rack switch (48 x 10G, 6 x 100G)',
  'U38-U31  4 x GPU server, 2U each (install pending)',
  'U30-U29  Blanking panels',
  'U28-U25  Storage array controller pair',
  'U24-U01  Reserved',
  '',
  'Power: A/B feeds, 2 x 30A PDUs, C13/C19 outlets.',
  'All names, locations and equipment are fictional.',
]);

samplePdf('site-access-checklist-sample.pdf', 'Site access checklist', [
  '[ ] Visitor badge requested 24 hours ahead',
  '[ ] Photo ID matches the work order',
  '[ ] Escort assigned for cage entry',
  '[ ] Anti-static wrist strap and ESD mat',
  '[ ] Before photos taken on arrival',
  '[ ] After photos taken before check-out',
  '[ ] Packaging removed from the data hall',
  '',
  'Sample checklist for demonstration only.',
]);
