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
