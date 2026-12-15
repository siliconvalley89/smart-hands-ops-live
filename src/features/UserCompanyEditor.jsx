import { useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';
import { COMPANY_ACCESS_LABELS } from '../lib/clientAccess';
import ClientCompanyFields from './ClientCompanyFields';

// Shows which company a client login belongs to, and lets an admin change it.
export default function UserCompanyEditor({ user, companies }) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const save = async () => {
    setBusy(true);
    setMessage('');
    try {
      const { data } = await httpsCallable(functions, 'setClientCompany')({ uid: user.id, companyName: draft.companyName, companyAccess: draft.companyAccess });
      setDraft(null);
      setMessage(`Saved.${data.recordsMoved ? ` ${data.recordsMoved} earlier record(s) moved with them.` : ''} If they are signed in, they need to refresh the page.`);
    } catch (error) {
      console.error('Save client company failed', error);
      setMessage(error.message || 'Unable to save the company.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 border-t border-slate-800 pt-3 grid gap-3">
      {!draft ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-slate-300">
            {user.companyName ? `${user.companyName} · ${COMPANY_ACCESS_LABELS[user.companyAccess] || COMPANY_ACCESS_LABELS.manager}` : 'No company'}
          </span>
          <button
            type="button"
            onClick={() => { setMessage(''); setDraft({ companyName: user.companyName || '', companyAccess: user.companyAccess || 'manager' }); }}
            className="rounded-xl border border-slate-600 px-3 py-1 text-xs text-slate-200 hover:bg-slate-800 transition"
          >
            Edit company
          </button>
        </div>
      ) : (
        <>
          <ClientCompanyFields id={`user-${user.id}`} companies={companies} {...draft} onChange={(change) => setDraft((prev) => ({ ...prev, ...change }))} />
          {user.companyName && draft.companyName.trim().toLowerCase() !== user.companyName.toLowerCase() && (
            <p className="text-xs text-amber-300">
              Jobs requested under {user.email} will leave {user.companyName} with them. If this person has left the company, delete their login instead: their access ends and the jobs stay.
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={save} disabled={busy} className="rounded-2xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 transition disabled:opacity-60">
              {busy ? 'Saving…' : 'Save company'}
            </button>
            <button type="button" onClick={() => setDraft(null)} disabled={busy} className="rounded-2xl border border-slate-600 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800 transition disabled:opacity-60">
              Cancel
            </button>
          </div>
        </>
      )}
      {message && <p role="status" className="text-xs text-slate-300">{message}</p>}
    </div>
  );
}
