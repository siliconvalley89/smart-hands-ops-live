import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, where, orderBy, limit } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase';

const DELIVERY_PROBLEMS = ['failed', 'unknown'];
const DELIVERY_LABELS = {
  pending: 'Queued', retry: 'Retry queued', sending: 'Sending', sent: 'Provider accepted',
  simulated: 'Simulated (demo only)', failed: 'Failed', unknown: 'Delivery uncertain',
  reviewed: 'Review closed (no resend)',
};
const MANAGEMENT_EMAIL = 'info@siliconvalleysmarthands.com';
const hasDeliveryIssue = item => !item.isTestData && ['customer', 'management'].some(channel => DELIVERY_PROBLEMS.includes(item.delivery?.[channel]?.state));

const field = 'w-full rounded-xl border border-slate-600 bg-slate-950 px-3 py-2';
function IntakeCard({ item, isAdmin }) {
  const [email, setEmail] = useState('');
  const [billingSuggestion, setBillingSuggestion] = useState(null);
  useEffect(() => {
    if (!isAdmin) return;
    return onSnapshot(doc(db, 'websiteIntakeBilling', item.id), snapshot => setBillingSuggestion(snapshot.data() || null), () => setBillingSuggestion(null));
  }, [isAdmin, item.id]);
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [orphanConfirmation, setOrphanConfirmation] = useState(false);
  const resolve = async (action) => {
    setBusy(true);
    setError('');
    try {
      await httpsCallable(functions, 'resolveWebsiteIntake')({ intakeId: item.id, action, verifiedClientEmail: email, confirmed: verified });
    } catch (err) {
      setError(err.message || 'Unable to resolve request.');
    } finally { setBusy(false); }
  };
  const markTest = async (confirmedOrphan = false) => {
    const message = confirmedOrphan
      ? 'The exact linked job is missing. Confirm this is a synthetic request, and exclude the intake only. Its approved status, job reference and history will be retained. No job will be created or modified.'
      : 'Confirm this request is synthetic. Exclude it and any linked job from intake and financial reports. Records will be retained.';
    if (!window.confirm(message)) return;
    setBusy(true);
    setError('');
    setOrphanConfirmation(false);
    try {
      await httpsCallable(functions, 'excludeTestRecord')({ type: 'intake', id: item.id, confirmed: true, confirmedOrphan });
    } catch (err) {
      setOrphanConfirmation(err.details?.missingLinkedJob === true);
      setError(err.message || 'Unable to exclude test data.');
    } finally { setBusy(false); }
  };
  const recoverDelivery = async (channel, action) => {
    const state = item.delivery?.[channel];
    const recipient = channel === 'customer' ? item.email : MANAGEMENT_EMAIL;
    const prompt = action === 'retry'
      ? `Confirm one extra attempt of the previously rejected ${channel} email to ${recipient}. Verify the original contact and provider rejection first. Other recipients will not be retried.`
      : `Close the ${channel} delivery issue without sending an email? Check provider history first. This records review only, not confirmed delivery.`;
    if (!window.confirm(prompt)) return;
    setBusy(true);
    setError('');
    try {
      await httpsCallable(functions, 'reviewWebsiteIntakeDelivery')({
        intakeId: item.id, channel, action, revision: state.revision ?? 0,
        ...(action === 'retry' ? { recipient } : {}), confirmed: true,
      });
    } catch (err) {
      setError(err.message || 'Unable to review delivery. Refresh and try again.');
    } finally { setBusy(false); }
  };
  const requestedWindow = [item.preferredStartDate, item.preferredStartTime, item.preferredEndTime && '– ' + item.preferredEndTime + (item.preferredEndTime < item.preferredStartTime ? ' (next day)' : ''), item.preferredStartTime && item.preferredTimeZone].filter(Boolean).join(' ');
  return (
    <article className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3 break-words">
      <div className="flex flex-wrap justify-between gap-2">
        <h3 className="font-semibold text-lg">{item.serviceType}</h3><span className="text-teal-300">{item.status}</span>
      </div>
      <p className="text-xs text-slate-400">Reference: {item.id}</p>
      <p>{item.fullName} · {item.companyName || 'No company provided'}</p>
      <p className="text-sm text-slate-300">{item.email} · {item.phone}</p>
      <p className="text-sm">Location: {item.location || 'Not specified'}</p>
      <p className="text-sm">Urgency: {item.urgencyLevel || 'Not specified'} · Requested window: {requestedWindow || 'Not specified'}</p>
      <p className="whitespace-pre-wrap text-sm">{item.scopeOfWork}</p>
      {isAdmin && billingSuggestion && (
        <div className="rounded-xl border border-amber-700 bg-slate-950 p-3 text-sm space-y-1">
          <p className="font-semibold text-amber-300">Unverified billing suggestion</p>
          {billingSuggestion.billingCompany && <p>Billing company: {billingSuggestion.billingCompany}</p>}
          {billingSuggestion.billingContactName && <p>Billing contact: {billingSuggestion.billingContactName}</p>}
          {billingSuggestion.billingEmail && <p>Billing email: {billingSuggestion.billingEmail}</p>}
          {billingSuggestion.billingAddress && <p className="whitespace-pre-wrap">Billing address: {billingSuggestion.billingAddress}</p>}
          <p className="text-slate-400">Independently verify and save in Team &amp; tools → Company contacts, or set a billing override on the approved job. Approval of this request does not change billing delivery.</p>
        </div>
      )}
      <div className="rounded-xl border border-slate-700 p-3 space-y-2 text-sm">
        <p className="font-semibold">Email delivery</p>
        {['customer', 'management'].map(channel => {
          const delivery = item.delivery?.[channel];
          const issue = DELIVERY_PROBLEMS.includes(delivery?.state);
          const recipient = channel === 'customer' ? item.email : MANAGEMENT_EMAIL;
          const canRetry = delivery?.state === 'failed' && delivery.failureReason === 'rateLimit' &&
            delivery.attempts === 3 && (delivery.manualRetryCount ?? 0) === 0 &&
            item.status === 'Pending review' && Boolean(recipient);
          return <div key={channel} className="space-y-1">
            <div className="flex flex-wrap justify-between gap-1">
              <span className="capitalize">{channel}</span>
              <span className={issue ? 'text-amber-300' : 'text-slate-300'}>
                {DELIVERY_LABELS[delivery?.state] || 'Not tracked'}{Number.isInteger(delivery?.attempts) ? ` · ${delivery.attempts} attempt(s)` : ''}
              </span>
            </div>
            {issue && !item.isTestData && <>
              <p className="text-xs text-slate-400">{canRetry
                ? 'Provider rate-limited all three attempts. One reviewed retry is available.'
                : 'Check provider history. No automatic resend is allowed.'}</p>
              {isAdmin && <div className="flex flex-wrap gap-2">
                {canRetry && <button type="button" disabled={busy} onClick={() => recoverDelivery(channel, 'retry')}
                  className="rounded-lg border border-teal-600 px-3 py-2 text-teal-300 disabled:opacity-50">Retry rejected email once</button>}
                <button type="button" disabled={busy} onClick={() => recoverDelivery(channel, 'close')}
                  className="rounded-lg border border-slate-600 px-3 py-2 disabled:opacity-50">Close without resend</button>
              </div>}
            </>}
          </div>;
        })}
      </div>
      {item.status === 'Approved' && <p className="text-sm">Job: {item.jobId} · Approved contact: {item.verifiedClientEmail}</p>}
      {item.isTestData && <p className="text-amber-300 text-sm">Synthetic test request — excluded from counts</p>}
      {isAdmin && !item.isTestData && <button type="button" disabled={busy} onClick={() => markTest()} className="text-sm text-slate-400 hover:text-amber-300">Exclude synthetic test request</button>}
      {item.isTestData && item.testLinkResolution === 'missingLinkedJob' && <p className="text-sm text-slate-400">Linked job was missing when this synthetic request was excluded. Original approval and reference retained.</p>}
      {error && <p role="alert" className="text-red-300 text-sm">{error}</p>}
      {isAdmin && !item.isTestData && orphanConfirmation && <button type="button" disabled={busy} onClick={() => markTest(true)} className="rounded-xl border border-amber-600 px-3 py-2 text-sm font-semibold text-amber-300">Exclude orphaned synthetic request only</button>}
      {isAdmin && !item.isTestData && item.status === 'Pending review' && (
        <div className="grid gap-2 border-t border-slate-700 pt-3">
          <label className="grid gap-1 text-sm">Verified client email
            <input className={field} type="email" value={email} onChange={(event) => { setEmail(event.target.value); setVerified(false); }} placeholder="Verified contact email" disabled={busy} />
          </label>
          <label className="flex gap-2 text-sm"><input type="checkbox" checked={verified} onChange={event => setVerified(event.target.checked)} disabled={busy} /> I have verified the contact and intended company association.</label>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy || !verified || !email.trim()} onClick={() => resolve('approve')} className="rounded-xl bg-teal-700 px-4 py-2 font-semibold disabled:opacity-50">Approve and create pending job</button>
            <button type="button" disabled={busy} onClick={() => { if (window.confirm('Decline this request?')) resolve('decline'); }} className="rounded-xl border border-slate-600 px-4 py-2">Decline request</button>
          </div>
        </div>
      )}
    </article>
  );
}

export default function WebsiteIntakePanel({ isAdmin }) {
  const [pending, setPending] = useState([]);
  const [history, setHistory] = useState([]);
  const [stats, setStats] = useState({});
  const [error, setError] = useState('');
  const [view, setView] = useState('pending');
  const [customerIssues, setCustomerIssues] = useState([]);
  const [managementIssues, setManagementIssues] = useState([]);
  useEffect(() => {
    const onError = () => setError('Unable to load incoming requests.');
    const unsubscribePending = onSnapshot(query(collection(db, 'websiteIntakes'), where('status', '==', 'Pending review'), limit(100)), snapshot => setPending(snapshot.docs.map(d => ({ id: d.id, ...d.data() }))), onError);
    const unsubscribeRecent = onSnapshot(query(collection(db, 'websiteIntakes'), orderBy('createdAt', 'desc'), limit(100)), snapshot => setHistory(snapshot.docs.map(d => ({ id: d.id, ...d.data() }))), onError);
    const unsubscribeStats = onSnapshot(doc(db, 'websiteIntakeStats', 'summary'), snapshot => setStats(snapshot.data() || {}), onError);
    // Separate bounded queries avoid a composite index and find unresolved
    // failures even when the original intake is no longer pending/recent.
    const unsubscribeCustomer = onSnapshot(query(collection(db, 'websiteIntakes'), where('delivery.customer.state', 'in', DELIVERY_PROBLEMS), limit(100)), snapshot => setCustomerIssues(snapshot.docs.map(d => ({ id: d.id, ...d.data() }))), onError);
    const unsubscribeManagement = onSnapshot(query(collection(db, 'websiteIntakes'), where('delivery.management.state', 'in', DELIVERY_PROBLEMS), limit(100)), snapshot => setManagementIssues(snapshot.docs.map(d => ({ id: d.id, ...d.data() }))), onError);
    return () => { unsubscribePending(); unsubscribeRecent(); unsubscribeStats(); unsubscribeCustomer(); unsubscribeManagement(); };
  }, []);
  const issues = [...new Map([...customerIssues, ...managementIssues].map(item => [item.id, item])).values()].filter(hasDeliveryIssue);
  const records = view === 'issues' ? issues : view === 'history'
    ? history.filter(item => item.status !== 'Pending review' || item.isTestData) : pending.filter(item => !item.isTestData);
  const truncated = view === 'issues' ? customerIssues.length === 100 || managementIssues.length === 100
    : view === 'history' ? history.length === 100 : pending.length === 100;
  return (
    <section className="rounded-3xl border border-slate-700 bg-slate-900/50 p-4 grid gap-4">
      <h2 className="text-xl font-bold">Incoming website requests</h2>
      <div className="grid grid-cols-3 gap-2 text-center">
        {['received', 'approved', 'declined'].map(key => <div key={key} className="rounded-xl bg-slate-800 p-3"><div className="text-xl font-bold">{stats[key] || 0}</div><div className="capitalize text-xs text-slate-300">{key}</div></div>)}
      </div>
      <p className="text-xs text-slate-400">Counts since the intake queue was introduced.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setView('pending')} className="rounded-xl border border-slate-600 px-3 py-2" aria-pressed={view === 'pending'}>Pending review</button>
        <button type="button" onClick={() => setView('history')} className="rounded-xl border border-slate-600 px-3 py-2" aria-pressed={view === 'history'}>Recent resolved</button>
        <button type="button" onClick={() => setView('issues')} className="rounded-xl border border-amber-700 px-3 py-2" aria-pressed={view === 'issues'}>Delivery issues ({issues.length}{customerIssues.length === 100 || managementIssues.length === 100 ? '+' : ''})</button>
      </div>
      {view === 'issues' && <p className="text-sm text-slate-400">Unresolved website email issues, excluding synthetic test records. Provider acceptance does not prove inbox delivery. Only verified administrators may review or queue recovery.</p>}
      {error && <p role="alert" className="text-red-300">{error}</p>}
      {!records.length && !error && <p className="text-slate-400">No requests in this view.</p>}
      {records.map(item => <IntakeCard key={item.id} item={item} isAdmin={isAdmin} />)}
      {truncated && <p className="text-sm text-amber-300">{view === 'issues' ? 'Showing up to 100 issues per recipient channel; more may exist.' : 'Showing up to 100 records.'}</p>}
    </section>
  );
}
