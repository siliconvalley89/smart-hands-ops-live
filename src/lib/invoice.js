import { doc, getDoc } from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';
import { httpsCallable } from 'firebase/functions';
import { db, storage, functions } from '../firebase';
import logoPath from '../assets/sv-smart-dispatch-logo.jpg';
import { loadImageDataUrl } from './media';
import { BUSINESS_NAME } from './branding';
import { NET_TERMS_DAYS, drawInvoice, invoiceDateTexts } from './invoiceLayout';
import { invoiceIssueMillis } from './invoiceTerms';
import { DEMO_PAYMENT_HEADING, addDemoWatermark } from './invoiceDemo';

// Compared directly so production builds fold this to false and drop the demo branches.
const DEMO_BUILD = import.meta.env.VITE_APP_ENV === 'demo';

export { NET_TERMS_DAYS };

export const invoiceStoragePath = (jobId) => `invoices/${jobId}.pdf`;

export const loadInvoiceBilling = async () => {
  const snapshot = await getDoc(doc(db, 'invoiceBilling', 'invoice_details'));
  if (!snapshot.exists()) throw new Error('Invoice billing details are not configured.');
  return snapshot.data();
};

export const buildInvoicePdf = async (job) => {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'pt', format: 'letter' });
  const [logoDataUrl, billing] = await Promise.all([loadImageDataUrl(logoPath), loadInvoiceBilling()]);
  const issuedMs = invoiceIssueMillis(job);
  drawInvoice(pdf, {
    job: job.invoiceChildIds?.length ? { ...job, details: `${job.details || ''}\nConsolidated project work orders: ${[job.id, ...job.invoiceChildIds].join(', ')}` } : job,
    billing,
    logoDataUrl,
    businessName: BUSINESS_NAME,
    ...invoiceDateTexts(issuedMs === null ? null : new Date(issuedMs)),
    paymentHeading: DEMO_BUILD ? DEMO_PAYMENT_HEADING : 'PAYMENT DETAILS',
  });
  if (DEMO_BUILD) addDemoWatermark(pdf);
  return pdf;
};

export const uploadInvoicePdf = async (job, signedOffAt) => {
  const pdf = await buildInvoicePdf({ ...job, adminSignedOffAt: signedOffAt });
  const path = invoiceStoragePath(job.id);
  await uploadBytes(ref(storage, path), pdf.output('blob'), { contentType: 'application/pdf' });
  return path;
};

export const downloadInvoice = async (job, role, onError) => {
  if (role === 'admin' && !job.invoicePdfPath) return generateInvoicePdf(job, onError);
  try {
    const { data } = await httpsCallable(functions, 'getInvoicePdf')({ jobId: job.id });
    const bytes = Uint8Array.from(atob(data.base64), (char) => char.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `SV-Smart-Dispatch-Invoice-${job.id}.pdf`;
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    console.error('Invoice download failed', error);
    onError('Unable to download invoice. Please try again.');
  }
};

export const generateInvoicePdf = async (job, onError) => {
  try {
    const pdf = await buildInvoicePdf(job);
    pdf.save(`SV-Smart-Dispatch-Invoice-${job.id}.pdf`);
  } catch (error) {
    console.error('Invoice generation failed', error);
    onError('Unable to generate invoice PDF.');
    return;
  }
};
