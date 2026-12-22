import { useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';

const field = 'w-full rounded-xl border border-slate-600 bg-slate-950 px-3 py-2';
const blank = { billingName: '', billingContactName: '', billingEmail: '', billingAddress: '' };

export default function JobBillingContact({ job }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(blank);
  const [revision, setRevision] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [deliveryForm, setDeliveryForm] = useState({ billingContactName: '', billingEmail: '' });
  const [deliveryRevision, setDeliveryRevision] = useState(0);
  const [deliveryConfirmed, setDeliveryConfirmed] = useState(false);
  const markTest = async () => {
    if (!window.confirm('Confirm this is synthetic test data. Exclude it from reports, receivables and future invoice/payment reminders. Existing records and payments will be retained.')) return;
    setBusy(true);
    setError('');
    try {
      await httpsCallable(functions, 'excludeTestRecord')({ type: 'job', id: job.id, confirmed: true });
      setMessage('Test data excluded.');
    } catch (err) { setError(err.message || 'Unable to exclude test data.'); }
    finally { setBusy(false); }
  };
  const locked = Boolean(job.isTestData || job.billingSnapshot || job.invoicePdfPath || job.invoiceSent);
  const contact = job.billingSnapshot || job.billingOverride;
  const openEditor = () => {
    setForm(Object.fromEntries(Object.keys(blank).map(key => [key, job.billingOverride?.[key] || ''])));
    setRevision(job.billingOverrideRevision || 0);
    setConfirmed(false);
    setError('');
    setMessage('');
    setOpen(value => !value);
  };
  const change = key => event => {
    setForm(prev => ({ ...prev, [key]: event.target.value }));
    setConfirmed(false);
  };
  const save = async useCompanyDefault => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { data } = await httpsCallable(functions, 'setJobBillingContact')({
        jobId: job.id, revision, confirmed, billingContact: form, useCompanyDefault,
      });
      setRevision(data.revision);
      setConfirmed(false);
      if (useCompanyDefault) setForm(blank);
      setMessage(useCompanyDefault ? 'Default billing restored.' : 'Verified job billing override saved.');
      setOpen(false);
    } catch (err) {
      setError(err.message || 'Unable to save billing details.');
    } finally { setBusy(false); }
  };
  const issued = !job.isTestData && Boolean(job.invoicePdfPath || job.invoiceSent);
  const delivery = job.billingDeliveryOverride;
  const editDelivery = () => {
    setDeliveryForm({ billingContactName: delivery?.billingContactName || contact?.billingContactName || '', billingEmail: delivery?.billingEmail || contact?.billingEmail || '' });
    setDeliveryRevision(job.billingDeliveryRevision || 0);
    setDeliveryConfirmed(false);
    setError('');
    setMessage('');
    setDeliveryOpen(value => !value);
  };
  const changeDelivery = key => event => {
    setDeliveryForm(prev => ({ ...prev, [key]: event.target.value }));
    setDeliveryConfirmed(false);
  };
  const saveDelivery = async event => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { data } = await httpsCallable(functions, 'setInvoiceDeliveryContact')({
        jobId: job.id, revision: deliveryRevision, confirmed: deliveryConfirmed, deliveryContact: deliveryForm,
      });
      setDeliveryRevision(data.revision);
      setDeliveryConfirmed(false);
      setDeliveryOpen(false);
      setMessage('Verified delivery contact saved. No invoice or reminder was sent; original PDF and payment history are unchanged.');
    } catch (err) { setError(err.message || 'Unable to save invoice delivery contact.'); }
    finally { setBusy(false); }
  };
  return (
    <div className="mt-4 rounded-2xl bg-slate-950 border border-slate-700 p-3 grid gap-2 text-sm">
      {job.isTestData ? <p className="font-semibold text-amber-300">Synthetic test record — excluded from financial reporting</p>
        : <button type="button" onClick={markTest} disabled={busy} className="justify-self-start text-xs text-slate-400 hover:text-amber-300">Exclude synthetic test record</button>}
      <p className="font-semibold text-slate-100">{locked ? 'Invoice billing' : 'Job billing contact'}</p>
      {contact ? (
        <div className="text-slate-300 break-words">
          <div>{contact.billingName} · {contact.billingContactName}</div>
          <div>{contact.billingEmail}</div>
          <div className="whitespace-pre-wrap">{contact.billingAddress}</div>
          <p className="text-xs text-slate-400">{job.billingSnapshot ? 'Bill-to snapshot locked at invoice preparation' : 'Verified job-specific override'}</p>
        </div>
      ) : <p className="text-slate-400">{locked ? 'Historical invoice — original PDF preserved.' : 'Uses verified company billing when available. A one-off client or project can have a separately verified billing contact.'}</p>}
      {job.invoiceEmailError && <p role="alert" className="text-red-300">Invoice delivery requires review: {job.invoiceEmailError}</p>}
      {job.invoiceEmailSentTo && <p className="text-slate-400">Last confirmed invoice delivery: {job.invoiceEmailSentTo}</p>}
      {issued && <div className="grid gap-2 border-t border-slate-700 pt-3">
        <p className="font-semibold">Invoice and payment communication</p>
        {delivery ? <p className="text-slate-300 break-words">{delivery.billingContactName} · {delivery.billingEmail}</p> : <p className="text-slate-400">Uses the current billing contact. Change delivery only if accounts payable has a different mailbox.</p>}
        <button type="button" onClick={editDelivery} disabled={busy} className="justify-self-start rounded-xl border border-slate-600 px-3 py-2">{deliveryOpen ? 'Close delivery editor' : 'Set invoice delivery contact'}</button>
        {deliveryOpen && <form className="grid gap-2" onSubmit={saveDelivery}>
          <label className="grid gap-1">Delivery contact name<input required maxLength={120} className={field} value={deliveryForm.billingContactName} onChange={changeDelivery('billingContactName')} disabled={busy} /></label>
          <label className="grid gap-1">Invoice and reminder email<input required type="email" maxLength={254} className={field} value={deliveryForm.billingEmail} onChange={changeDelivery('billingEmail')} disabled={busy} /></label>
          <label className="flex items-start gap-2"><input type="checkbox" checked={deliveryConfirmed} onChange={event => setDeliveryConfirmed(event.target.checked)} disabled={busy} />I independently verified this delivery contact for this invoice.</label>
          <p className="text-xs text-slate-400">Applies to future invoice and payment communications only. It does not change the issued PDF, reset reminder history, grant access or send an email.</p>
          <button type="submit" disabled={!deliveryConfirmed || busy} className="justify-self-start rounded-xl bg-teal-700 px-3 py-2 font-semibold text-white disabled:opacity-50">Save verified delivery contact</button>
        </form>}
      </div>}
      {!locked && <button type="button" onClick={openEditor} disabled={busy} className="justify-self-start rounded-xl border border-slate-600 px-3 py-2">{open ? 'Close editor' : 'Set job billing override'}</button>}
      {!locked && open && (
        <form className="grid gap-2" onSubmit={event => { event.preventDefault(); save(false); }}>
          <label className="grid gap-1">Legal billing name<input required maxLength={160} className={field} value={form.billingName} onChange={change('billingName')} disabled={busy} /></label>
          <label className="grid gap-1">Billing contact name<input required maxLength={120} className={field} value={form.billingContactName} onChange={change('billingContactName')} disabled={busy} /></label>
          <label className="grid gap-1">Billing email<input required type="email" maxLength={254} className={field} value={form.billingEmail} onChange={change('billingEmail')} disabled={busy} /></label>
          <label className="grid gap-1">Billing address (include country)<textarea required maxLength={500} rows={3} className={field} value={form.billingAddress} onChange={change('billingAddress')} disabled={busy} /></label>
          <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={busy} />I independently verified these details for this job.</label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={!confirmed || busy} className="rounded-xl bg-teal-700 px-3 py-2 font-semibold text-white disabled:opacity-50">Save override</button>
            {job.billingOverride && <button type="button" disabled={busy} onClick={() => save(true)} className="rounded-xl border border-slate-600 px-3 py-2">Restore default</button>}
          </div>
        </form>
      )}
      {error && <p role="alert" className="text-red-300">{error}</p>}
      {message && <p role="status" className="text-emerald-300">{message}</p>}
    </div>
  );
}
