import { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { getJobWindow } from '../lib/jobTime';
import { pacificInputParts, startFromInputs } from '../lib/reschedule';

const inputClass = 'rounded-2xl bg-slate-950 border border-slate-600 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-teal-500';

// Lets admins and assistants type a new date, time or both for a job that hasn't started.
// The visit keeps its length and its tech; the tech gets a push about the new time.
export default function JobReschedule({ job, onReschedule }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const open = () => {
    const win = getJobWindow(job);
    setDraft(win ? pacificInputParts(win.start) : { date: '', time: '08:00' });
    setError('');
  };

  const submit = async (e) => {
    e.preventDefault();
    const startMs = startFromInputs(draft.date, draft.time);
    if (startMs == null) {
      setError('Enter a date and a start time.');
      return;
    }
    setBusy(true);
    const message = await onReschedule(job, { techEmail: job.assignedTechEmail || '', startMs });
    setBusy(false);
    if (message) {
      setError(message);
      return;
    }
    setDraft(null);
  };

  if (!draft) {
    return (
      <button
        type="button"
        onClick={open}
        className="inline-flex items-center gap-1 rounded-xl border border-slate-600 bg-slate-800 px-3 py-1 text-xs text-slate-200 hover:bg-slate-700 transition"
      >
        <CalendarClock size={14} /> Reschedule
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="grid gap-2 rounded-2xl border border-teal-700 bg-slate-900 p-3 text-left">
      <div className="text-xs text-slate-400">New date and start time (PT). Change either or both.</div>
      <div className="flex flex-wrap gap-2">
        <label className="grid gap-1 text-xs text-slate-400">
          Date
          <input type="date" required value={draft.date} onChange={(e) => setDraft((prev) => ({ ...prev, date: e.target.value }))} className={inputClass} />
        </label>
        <label className="grid gap-1 text-xs text-slate-400">
          Start
          <input type="time" required value={draft.time} onChange={(e) => setDraft((prev) => ({ ...prev, time: e.target.value }))} className={inputClass} />
        </label>
      </div>
      {error && <p className="text-sm text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="rounded-2xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-500 transition disabled:opacity-50">
          {busy ? 'Saving…' : 'Save new time'}
        </button>
        <button type="button" onClick={() => setDraft(null)} className="rounded-2xl border border-slate-600 px-4 py-2 text-sm text-slate-200 hover:bg-slate-700 transition">Cancel</button>
      </div>
    </form>
  );
}
