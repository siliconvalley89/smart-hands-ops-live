import { useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { doc, setDoc } from 'firebase/firestore';
import { functions, db } from '../firebase';

export default function ProjectInvoice({ job, profile, activeJobs = [] }) {
  const [child, setChild] = useState('');
  const [fee, setFee] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const children = job.invoiceChildIds || [];
  const options = activeJobs.filter(other => other.id !== job.id && job.companyId && other.companyId === job.companyId &&
    !other.invoiceParentId && !other.invoiceChildIds?.length && !other.invoiceSent && !other.isTestData);
  const canLink = profile.role === 'admin' && !job.invoiceParentId && !job.isTestData && !job.invoiceSent &&
    job.status !== 'Completed' && children.length < 3 && options.length > 0;
  const canSetFee = profile.role === 'admin' && children.length > 0 && job.status === 'Completed' && !job.invoiceSent && !job.billingSnapshot;
  if (!job.invoiceParentId && !children.length && !canLink) return null;
  const run = async action => {
    setBusy(true); setError(''); setMessage('');
    try { await action(); setMessage('Saved.'); }
    catch (err) { setError(err.message || 'Unable to save project billing.'); }
    finally { setBusy(false); }
  };
  return <section className="my-3 rounded-xl border border-slate-700 p-3 text-sm text-slate-200 space-y-2">
    <h3 className="font-semibold">Project billing</h3>
    {job.invoiceParentId && <p>Included in invoice work order {job.invoiceParentId}. No separate fee or invoice; operational closeout remains independent.</p>}
    {children.length > 0 && <p>Consolidated invoice work order · {children.length} linked work order(s): {children.join(', ')}. Finalize all work before issuing the single invoice.</p>}
    {canLink && <>
      <p>Link a zero-charge work order from the same company. All charges must be recorded on this invoice work order. Links cannot be removed in this release.</p>
      <select aria-label="Work order to link" value={child} onChange={e => setChild(e.target.value)} className="w-full bg-slate-900 rounded-lg p-2">
        <option value="">Select work order</option>{options.map(other => <option key={other.id} value={other.id}>{other.task} — {other.location}</option>)}
      </select>
      <button disabled={!child || busy} onClick={() => run(async () => { await httpsCallable(functions, 'linkInvoiceWorkOrder')({anchorId:job.id,childId:child}); setChild(''); })} className="rounded-lg bg-teal-700 p-2 disabled:opacity-50">Link to this invoice work order</button>
    </>}
    {canSetFee && <>
      <p>Final project service fee: ${Number(job.serviceFee || 0).toFixed(2)}. Reconcile actual costs before issuing.</p>
      <input aria-label="Final fee description" value={description} onChange={e => setDescription(e.target.value)} placeholder="Final description of all project charges" className="w-full bg-slate-900 rounded-lg p-2"/>
      <input aria-label="Final project fee" type="number" min="0.01" step="0.01" value={fee} onChange={e => setFee(e.target.value)} placeholder="Final USD amount" className="w-full bg-slate-900 rounded-lg p-2"/>
      <button disabled={busy || !Number.isFinite(Number(fee)) || Number(fee)<=0 || !description.trim()} onClick={() => run(() => setDoc(doc(db,'jobBilling',job.id),{serviceFee:Number(fee),serviceFeeDescription:description.trim(),updatedAt:new Date()},{merge:true}))} className="rounded-lg bg-teal-700 p-2 disabled:opacity-50">Save final project fee</button>
    </>}
    {error && <p role="alert" className="text-rose-300">{error}</p>}{message && <p role="status">{message}</p>}
  </section>;
}
