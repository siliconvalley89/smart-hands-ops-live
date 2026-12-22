import { useEffect, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase';

const field = 'w-full rounded-xl border border-slate-600 bg-slate-950 px-3 py-2 text-slate-100';
const empty = { operationalEmails: '', commercialEmail: '', billingEmail: '', billingName: '', billingContactName: '', billingAddress: '' };
const fromCompany = company => ({
  ...empty,
  ...Object.fromEntries(Object.keys(empty).map(key => [key, key === 'operationalEmails'
    ? (company.contactProfile?.operationalEmails || []).join('\n') : company.contactProfile?.[key] || ''])),
});

function ContactEditor({ company, users }) {
  const [form, setForm] = useState(() => fromCompany(company));
  const [revision, setRevision] = useState(company.contactProfile?.revision || 0);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const remoteRevision = company.contactProfile?.revision || 0;
  const stale = remoteRevision > revision;
  const change = key => event => {
    setForm(prev => ({ ...prev, [key]: event.target.value }));
    setConfirmed(false);
    setMessage('');
    setError('');
  };
  const reload = () => {
    setForm(fromCompany(company));
    setRevision(remoteRevision);
    setConfirmed(false);
    setMessage('');
    setError('');
  };
  const submit = async event => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { data } = await httpsCallable(functions, 'setCompanyContacts')({
        companyId: company.id, revision, confirmed,
        contactProfile: { ...form, operationalEmails: form.operationalEmails.split(/[\n,;]+/).map(email => email.trim()).filter(Boolean) },
      });
      setRevision(data.revision);
      setConfirmed(false);
      setMessage('Verified company contacts saved. Existing logins and issued invoices were not changed.');
    } catch (err) {
      setError(err.message || 'Could not save company contacts.');
    } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="grid gap-3 border-t border-slate-700 pt-4">
      <div>
        <p className="font-semibold text-white">{company.name}</p>
        <p className="text-sm text-slate-400">{company.contactProfile?.verified ? 'Verified delivery profile' : 'Billing setup required before issuing company invoices'}</p>
        {users.filter(user => user.role === 'client' && user.companyId === company.id).map(user =>
          <p key={user.id} className="text-xs text-slate-400 break-words">{user.displayName || user.email} · {user.companyAccess === 'member' ? 'Team member' : 'Manager'} · Login: {user.email}</p>)}
      </div>
      <label className="grid gap-1 text-sm">Operational notification emails (one per line)
        <textarea required rows={3} className={field} value={form.operationalEmails} onChange={change('operationalEmails')} placeholder="Job coordination mailboxes" disabled={busy} />
      </label>
      <label className="grid gap-1 text-sm">Commercial / quote email
        <input required type="email" maxLength={254} className={field} value={form.commercialEmail} onChange={change('commercialEmail')} disabled={busy} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">Legal billing name
          <input required maxLength={160} className={field} value={form.billingName} onChange={change('billingName')} disabled={busy} />
        </label>
        <label className="grid gap-1 text-sm">Billing contact name
          <input required maxLength={120} className={field} value={form.billingContactName} onChange={change('billingContactName')} disabled={busy} />
        </label>
      </div>
      <label className="grid gap-1 text-sm">Billing email (invoices and payment reminders)
        <input required type="email" maxLength={254} className={field} value={form.billingEmail} onChange={change('billingEmail')} disabled={busy} />
      </label>
      <label className="grid gap-1 text-sm">Billing address (include country)
        <textarea required rows={3} maxLength={500} className={field} value={form.billingAddress} onChange={change('billingAddress')} disabled={busy} />
      </label>
      <p className="text-xs text-slate-400">These addresses control delivery only. An email does not grant app access. Managers still sign in with their existing accounts; team members cannot see invoices.</p>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={busy} className="mt-1" />
        I independently verified these recipients and billing details with this company.
      </label>
      {stale && <p role="alert" className="text-amber-300 text-sm">Another change was saved. Reload the profile before editing.</p>}
      {error && <p role="alert" className="text-red-300 text-sm">{error}</p>}
      {message && <p role="status" className="text-emerald-300 text-sm">{message}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={!confirmed || busy || stale} className="rounded-xl bg-teal-700 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save verified contacts'}</button>
        <button type="button" onClick={reload} disabled={busy} className="rounded-xl border border-slate-600 px-4 py-2">Reload saved profile</button>
      </div>
    </form>
  );
}

export default function CompanyContacts({ users }) {
  const [expanded, setExpanded] = useState(false);
  const [companies, setCompanies] = useState([]);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!expanded) return;
    return onSnapshot(collection(db, 'companies'), snapshot => {
      setCompanies(snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id })).sort((a, b) => a.name.localeCompare(b.name)));
      setError('');
    }, () => setError('Unable to load company contacts.'));
  }, [expanded]);
  const company = companies.find(item => item.id === selected);
  return (
    <section className="rounded-3xl bg-slate-950/60 border border-slate-700 p-5 grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-white">Company contacts</h2>
          <p className="text-sm text-slate-400">Separate job communication, commercial approvals and accounts payable.</p>
        </div>
        <button type="button" onClick={() => setExpanded(value => !value)} className="rounded-xl border border-slate-600 px-4 py-2">{expanded ? 'Collapse' : 'Expand'}</button>
      </div>
      {expanded && <>
        {error && <p role="alert" className="text-red-300">{error}</p>}
        <label className="grid gap-1 text-sm">Client company
          <select className={field} value={selected} onChange={event => setSelected(event.target.value)}>
            <option value="">Choose a company</option>
            {companies.map(item => <option key={item.id} value={item.id}>{item.name}{item.contactProfile?.verified ? '' : ' — billing setup needed'}</option>)}
          </select>
        </label>
        {company && <ContactEditor key={company.id} company={company} users={users} />}
      </>}
    </section>
  );
}
