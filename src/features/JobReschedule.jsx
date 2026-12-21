import { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { getJobWindow, JOB_WINDOW_MS } from '../lib/jobTime';
import { pacificInputParts, startFromInputs } from '../lib/reschedule';

const inputClass = 'rounded-2xl bg-slate-950 border border-slate-600 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-teal-500';

export default function JobReschedule({ job, onReschedule }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const open = () => {
    const win = getJobWindow(job);
    const start = win?.start ?? Date.now();
    const end = win?.end ?? start + JOB_WINDOW_MS;
    const from = pacificInputParts(start);
    const to = pacificInputParts(end);
    setDraft({ ...from, endDate: to.date, endTime: to.time, duration: end - start, endEdited: false });
    setError('');
  };

  const changeStart = (field, value) => setDraft((prev) => {
    const next = { ...prev, [field]: value };
    const ms = startFromInputs(next.date, next.time);
    if (ms != null && !prev.endEdited) {
      const end = pacificInputParts(ms + prev.duration);
      next.endDate = end.date;
      next.endTime = end.time;
    }
    return next;
  });

  const submit = async (e) => {
    e.preventDefault();
    const startMs = startFromInputs(draft.date, draft.time);
    const endMs = startFromInputs(draft.endDate, draft.endTime);
    if (startMs == null || endMs == null || endMs <= startMs) {
      setError('Enter valid Pacific dates and times, with end later than start.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const message = await onReschedule(job, { startMs, endMs });
      if (message) setError(message);
      else setDraft(null);
    } catch {
      setError('Unable to save the schedule.');
    } finally {
      setBusy(false);
    }
  };

  if (!draft) {
    return (
      <button type="button" onClick={open} className="inline-flex items-center gap-1 rounded-xl border border-slate-600 bg-slate-800 px-3 py-1 text-xs text-slate-200 hover:bg-slate-700 transition">
        <CalendarClock size={14} /> Reschedule
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="grid gap-2 rounded-2xl border border-teal-700 bg-slate-900 p-3 text-left">
      <div className="text-xs text-slate-400">Scheduled start and end (Pacific time). Actual check-in and checkout are unchanged.</div>
      <div className="flex flex-wrap gap-2">
        <label className="grid gap-1 text-xs text-slate-400">Start date
          <input type="date" required value={draft.date} onChange={(e) => changeStart('date', e.target.value)} className={inputClass} />
        </label>
        <label className="grid gap-1 text-xs text-slate-400">Start time
          <input type="time" required value={draft.time} onChange={(e) => changeStart('time', e.target.value)} className={inputClass} />
        </label>
        <label className="grid gap-1 text-xs text-slate-400">End date
          <input type="date" required value={draft.endDate} onChange={(e) => setDraft((prev) => ({ ...prev, endDate: e.target.value, endEdited: true }))} className={inputClass} />
        </label>
        <label className="grid gap-1 text-xs text-slate-400">End time
          <input type="time" required value={draft.endTime} onChange={(e) => setDraft((prev) => ({ ...prev, endTime: e.target.value, endEdited: true }))} className={inputClass} />
        </label>
      </div>
      {error && <p className="text-sm text-red-300" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="rounded-2xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-500 transition disabled:opacity-50">{busy ? 'Saving…' : 'Save new time'}</button>
        <button type="button" disabled={busy} onClick={() => setDraft(null)} className="rounded-2xl border border-slate-600 px-4 py-2 text-sm text-slate-200 hover:bg-slate-700 transition">Cancel</button>
      </div>
    </form>
  );
}
