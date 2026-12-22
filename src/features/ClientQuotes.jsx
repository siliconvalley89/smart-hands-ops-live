import { useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { doc, onSnapshot } from 'firebase/firestore';
import { db, functions } from '../firebase';
import useQuotes from '../hooks/useQuotes';
import { canAcceptQuote, isQuoteExpired, quoteTotal } from '../lib/quotes';
import { formatPacificDate } from '../lib/pacificTime';
import serviceTerms from '../lib/serviceTerms.json';

const acceptQuoteCall = httpsCallable(functions, 'acceptQuote');
const money = (amount) => `$${Number(amount || 0).toFixed(2)}`;
const formatDate = (timestamp) => (timestamp?.toDate ? formatPacificDate(timestamp.toDate()) : '—');

function AcceptedJobStatus({ jobId }) {
  const [status, setStatus] = useState(null);

  useEffect(() => {
    if (!jobId) return () => {};
    return onSnapshot(
      doc(db, 'jobs', jobId),
      (snap) => setStatus(snap.data()?.status || null),
      () => setStatus(null),
    );
  }, [jobId]);

  return (
    <span className="text-sm font-semibold text-teal-300">
      {status ? `Accepted · Job ${status.toLowerCase()}` : 'Accepted, job created'}
    </span>
  );
}

export default function ClientQuotes({ scope }) {
  const quotes = useQuotes({ scope });
  const [busyId, setBusyId] = useState('');
  const [message, setMessage] = useState('');
  const [acknowledged, setAcknowledged] = useState({});

  if (quotes.length === 0) return null;

  const accept = async (quote) => {
    if (acknowledged[quote.id] !== true || busyId) return;
    setBusyId(quote.id);
    setMessage('');
    try {
      await acceptQuoteCall({ quoteId: quote.id, termsAccepted: true, termsVersion: serviceTerms.version });
      setMessage('Quote accepted. Your job is now in your requests.');
    } catch (err) {
      console.error('Accept quote failed', err);
      setMessage(err.message || 'Unable to accept this quote.');
    } finally {
      setBusyId('');
    }
  };

  return (
    <section className="grid gap-4 rounded-3xl bg-slate-800 border border-slate-700 p-5">
      <h2 className="text-xl font-semibold text-white">Your quotes</h2>
      {message && <p className="text-sm text-slate-300">{message}</p>}
      <div className="grid gap-3">
        {quotes.map((quote) => {
          const expired = quote.status === 'Sent' && isQuoteExpired(quote);
          return (
            <article key={quote.id} className="grid gap-2 rounded-2xl border border-slate-700 bg-slate-900/70 p-4 sm:flex sm:items-center sm:justify-between">
              <div className="grid gap-1">
                <p className="font-semibold text-white">{quote.task || 'Service quote'}</p>
                <p className="text-sm text-slate-400">
                  Total {money(quoteTotal(quote.lines, quote.serviceFee))} · Valid until {formatDate(quote.validUntil)}
                </p>
                {quote.acceptedBy && <p className="text-xs text-slate-500">Accepted by {quote.acceptedByName || quote.acceptedBy}</p>}
                {quote.termsAcceptance && <p className="text-xs text-slate-400">Terms version {quote.termsAcceptance.version} · {formatDate(quote.acceptedAt)}</p>}
                {canAcceptQuote(quote) && <details className="text-sm text-slate-300">
                  <summary className="cursor-pointer text-teal-300">Review scope and pricing</summary>
                  {quote.details && <p className="mt-2 whitespace-pre-wrap">{quote.details}</p>}
                  <ul className="mt-2 space-y-1">
                    {(quote.lines || []).map((line, i) => <li key={i}>{line.description} · {line.qty} × {money(line.unitPrice)}</li>)}
                    <li>{quote.serviceFeeDescription || 'Service fee'} · {money(quote.serviceFee)}</li>
                  </ul>
                </details>}
              </div>
              {canAcceptQuote(quote) && (
                <div className="grid gap-2 sm:max-w-sm">
                  <a href={serviceTerms.path} target="_blank" rel="noopener noreferrer" className="text-sm text-teal-300 underline">Read service terms ({serviceTerms.version})</a>
                  <label className="flex gap-2 items-start text-xs text-slate-300">
                    <input type="checkbox" checked={acknowledged[quote.id] === true} disabled={Boolean(busyId)}
                      onChange={(event) => setAcknowledged(previous => ({ ...previous, [quote.id]: event.target.checked }))} />
                    {serviceTerms.acknowledgment}
                  </label>
                  <button
                    type="button"
                    disabled={!acknowledged[quote.id] || Boolean(busyId)}
                    onClick={() => accept(quote)}
                    className="rounded-2xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-500 transition disabled:opacity-50"
                  >
                    {busyId === quote.id ? 'Accepting…' : 'Accept quote'}
                  </button>
                </div>
              )}
              {quote.status === 'Sent' && expired && <span className="text-sm text-slate-400">Expired</span>}
              {quote.status === 'Accepted' && <AcceptedJobStatus jobId={quote.jobId} />}
            </article>
          );
        })}
      </div>
    </section>
  );
}
