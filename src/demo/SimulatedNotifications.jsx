import { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { FlaskConical } from 'lucide-react';
import { db } from '../firebase';
import { formatDate } from '../lib/jobDisplay';
import { CHANNELS, channelLabel, countByChannel, recipientLabels } from './outboxFormat';

const MAX_ENTRIES = 200;

const CHANNEL_STYLES = {
  email: 'bg-sky-500/15 text-sky-200 border-sky-500/40',
  push: 'bg-violet-500/15 text-violet-200 border-violet-500/40',
  sms: 'bg-emerald-500/15 text-emerald-200 border-emerald-500/40',
  payment: 'bg-amber-500/15 text-amber-200 border-amber-500/40',
  external_fetch: 'bg-slate-500/15 text-slate-200 border-slate-500/40',
};

// Demo builds only (admin tab): every email, push, SMS, payment and external request the app
// would have sent in production, recorded by functions/outbound.js instead of being sent.
// Demo resets wipe the log along with the rest of the demo data.
export default function SimulatedNotifications() {
  const [entries, setEntries] = useState([]);
  const [filter, setFilter] = useState('all');
  const [error, setError] = useState('');

  useEffect(() => onSnapshot(
    query(collection(db, 'demoOutbox'), orderBy('createdAt', 'desc'), limit(MAX_ENTRIES)),
    (snapshot) => {
      setError('');
      setEntries(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
    },
    (err) => {
      console.warn('Simulated notifications unavailable:', err.code);
      setError('Unable to load simulated notifications.');
    },
  ), []);

  const counts = useMemo(() => countByChannel(entries), [entries]);
  const shown = filter === 'all' ? entries : entries.filter((entry) => entry.channel === filter);
  const filters = [['all', `All (${entries.length})`], ...CHANNELS.map((channel) => [channel, `${channelLabel(channel)} (${counts[channel] || 0})`])];

  return (
    <section className="grid gap-4 rounded-3xl bg-slate-800 border border-amber-500/40 p-5">
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-amber-400 p-2 text-slate-950"><FlaskConical size={20} /></div>
        <div>
          <h2 className="text-xl font-semibold text-white">Simulated sends</h2>
          <p className="text-slate-400 text-sm mt-1">
            Everything the app would have sent in production during this demo. Nothing here left the demo:
            no emails, push notifications, texts or card charges. Resetting demo data clears this log.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by channel">
        {filters.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            aria-pressed={filter === key}
            className={`rounded-2xl px-3 py-1.5 text-xs font-semibold transition ${filter === key ? 'bg-teal-600 text-white' : 'border border-slate-600 bg-slate-900 text-slate-300 hover:bg-slate-700'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-red-300">{error}</p>}

      {!error && shown.length === 0 && (
        <p className="rounded-2xl border border-dashed border-slate-600 p-6 text-center text-sm text-slate-400">
          {entries.length === 0
            ? 'Nothing simulated yet. Try moving a job to En Route, sending a quote or paying an invoice as the client.'
            : 'No simulated sends on this channel yet.'}
        </p>
      )}

      {shown.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-slate-700">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-900 text-xs uppercase tracking-wider text-slate-400">
              <tr>
                <th scope="col" className="px-4 py-3 font-semibold">When</th>
                <th scope="col" className="px-4 py-3 font-semibold">Channel</th>
                <th scope="col" className="px-4 py-3 font-semibold">Recipient</th>
                <th scope="col" className="px-4 py-3 font-semibold">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-700">
              {shown.map((entry) => {
                const recipients = recipientLabels(entry);
                return (
                  <tr key={entry.id} className="align-top">
                    <td className="whitespace-nowrap px-4 py-3 text-slate-300">{entry.createdAt ? formatDate(entry.createdAt) : 'Just now'}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold ${CHANNEL_STYLES[entry.channel] || CHANNEL_STYLES.external_fetch}`}>
                        {channelLabel(entry.channel)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-300">
                      {recipients.length ? recipients.map((label) => <div key={label} className="break-all">{label}</div>) : <span className="text-slate-500">—</span>}
                    </td>
                    <td className="px-4 py-3 text-slate-100">{entry.summary}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {entries.length >= MAX_ENTRIES && <p className="text-xs text-slate-500">Showing the latest {MAX_ENTRIES} entries.</p>}
    </section>
  );
}
