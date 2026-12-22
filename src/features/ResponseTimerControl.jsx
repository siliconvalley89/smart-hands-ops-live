import { useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';

const reasons = {
  scopePricing: 'Discussing scope / pricing',
  awaitingClient: 'Awaiting client confirmation',
  awaitingAccess: 'Awaiting access or prerequisites',
  otherReview: 'Other review',
};

export default function ResponseTimerControl({ job, sla }) {
  const [reason, setReason] = useState('scopePricing');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const act = async () => {
    setBusy(true);
    setError('');
    try {
      await httpsCallable(functions, 'setResponseTimer')({
        jobId: job.id, action: sla.paused ? 'resume' : 'pause',
        revision: job.responseTimer?.revision ?? 0,
        ...(sla.paused ? {} : { reason }),
      });
    } catch (err) {
      setError(err.message || 'Unable to update response timer. Refresh and try again.');
    } finally { setBusy(false); }
  };
  return <div className="mt-4 rounded-2xl border border-slate-700 bg-slate-950/50 px-4 py-3 space-y-2 text-sm">
    <p className="font-semibold">Response timer</p>
    {sla.paused ? <p className="text-slate-300">Paused: {reasons[job.responseTimer?.reason] || 'Under review'}</p>
      : <label className="flex flex-wrap items-center gap-2 text-slate-300">Hold reason
        <select value={reason} onChange={event => setReason(event.target.value)} disabled={busy}
          className="rounded-lg border border-slate-600 bg-slate-900 px-2 py-2 text-slate-100">
          {Object.entries(reasons).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>}
    <p className="text-xs text-slate-400">Only the staff response clock changes; the job remains pending. Resume when action is required.</p>
    <button type="button" disabled={busy} onClick={act} className="rounded-xl border border-slate-600 px-3 py-2 font-semibold text-slate-100 disabled:opacity-50">
      {busy ? 'Saving…' : sla.paused ? 'Resume response timer' : 'Pause response timer'}
    </button>
    {error && <p role="alert" className="text-red-300">{error}</p>}
  </div>;
}
