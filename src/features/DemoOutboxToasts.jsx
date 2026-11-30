import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { FlaskConical, X } from 'lucide-react';
import { db } from '../firebase';

// Demo builds only: shows each simulated send (functions/outbound.js) as a toast, so the
// email, push and payment workflows can still be demonstrated without anything leaving.
const LABELS = {
  email: 'Email',
  push: 'Push notification',
  payment: 'Payment',
  external_fetch: 'External request',
  sms: 'SMS',
};
const TOAST_MS = 7000;
const MAX_TOASTS = 4;

const headline = (channel) =>
  `Demo Mode: ${LABELS[channel] || 'Message'} simulated — ${channel === 'payment' ? 'no card charged' : 'no message sent'}`;

export default function DemoOutboxToasts({ uid, isAdmin }) {
  const [toasts, setToasts] = useState([]);

  useEffect(() => {
    if (!uid) return undefined;
    const outbox = collection(db, 'demoOutbox');
    const recent = isAdmin
      ? query(outbox, orderBy('createdAt', 'desc'), limit(10))
      : query(outbox, where('recipientUids', 'array-contains', uid), orderBy('createdAt', 'desc'), limit(10));

    const timers = new Set();
    let initialLoad = true;
    const unsubscribe = onSnapshot(recent, (snapshot) => {
      // Only toast sends that happen while this user is signed in, not older history.
      if (initialLoad) {
        initialLoad = false;
        return;
      }
      snapshot.docChanges()
        .filter((change) => change.type === 'added')
        .forEach((change) => {
          const entry = { id: change.doc.id, ...change.doc.data() };
          setToasts((current) => [...current.filter((t) => t.id !== entry.id), entry].slice(-MAX_TOASTS));
          const timer = setTimeout(() => {
            timers.delete(timer);
            setToasts((current) => current.filter((t) => t.id !== entry.id));
          }, TOAST_MS);
          timers.add(timer);
        });
    }, (error) => {
      console.warn('Demo outbox unavailable:', error.code);
    });

    return () => {
      unsubscribe();
      timers.forEach(clearTimeout);
    };
  }, [uid, isAdmin]);

  if (!toasts.length) return null;

  return (
    <div aria-live="polite" className="fixed bottom-4 right-4 z-50 flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2">
      {toasts.map((toast) => (
        <div key={toast.id} role="status" className="flex items-start gap-3 rounded-2xl border border-amber-400/50 bg-slate-900/95 px-4 py-3 text-sm text-amber-100 shadow-lg">
          <FlaskConical size={18} className="mt-0.5 shrink-0 text-amber-300" />
          <div className="min-w-0 flex-1">
            <div className="font-semibold">{headline(toast.channel)}</div>
            {toast.summary && <div className="mt-0.5 break-words text-amber-100/80">{toast.summary}</div>}
          </div>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setToasts((current) => current.filter((t) => t.id !== toast.id))}
            className="shrink-0 rounded-lg p-1 hover:bg-white/10 transition"
          >
            <X size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
