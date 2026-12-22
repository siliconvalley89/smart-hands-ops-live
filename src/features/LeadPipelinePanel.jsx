import { useCallback, useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';

const button = 'rounded-xl border border-slate-600 px-3 py-2 text-sm disabled:opacity-50';
const primary = 'rounded-xl bg-teal-700 px-3 py-2 text-sm font-semibold disabled:opacity-50';
const formatDate = ms => new Date(ms).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', year: 'numeric' });
const rate = (count, total) => total ? (100 * count / total).toFixed(0) + '%' : '—';

function Funnel({ title, items, denominator, footnote }) {
  return <div className="rounded-2xl border border-slate-700 p-4 space-y-3 min-w-0">
    <h3 className="font-semibold">{title}</h3>
    {items.map(([label, count]) => <div key={label}>
      <div className="flex justify-between gap-2 text-sm"><span>{label}</span><span className="font-semibold tabular-nums">{count} <span className="text-slate-400 font-normal">({rate(count, denominator)})</span></span></div>
      <div className="h-2 mt-1 bg-slate-800 rounded-full overflow-hidden"><div className="h-full bg-teal-500 rounded-full" style={{ width: denominator ? Math.min(100, count / denominator * 100) + '%' : '0%' }} /></div>
    </div>)}
    <p className="text-xs text-slate-400">{footnote}</p>
  </div>;
}

function DraftCard({ draft, onReview, busy }) {
  const [verified, setVerified] = useState(false);
  const [copyMessage, setCopyMessage] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText('To: ' + draft.recipient + '\nSubject: ' + draft.subject + '\n\n' + draft.body);
      setCopyMessage('Draft copied. Review and send from your business mailbox.');
    } catch { setCopyMessage('Clipboard unavailable. Select and copy the draft text manually.'); }
  };
  return <article className="rounded-2xl border border-slate-700 bg-slate-950/50 p-4 space-y-3 break-words">
    <div className="flex flex-wrap justify-between gap-2"><h4 className="font-semibold">{draft.label}</h4><span className="text-sm text-amber-300">{draft.kind === 'intake' ? 'Website request' : 'Quote'} · Follow-up {draft.stage}</span></div>
    <p className="text-xs text-slate-400">Opened {formatDate(draft.createdAt)} · Ref: {draft.id}</p>
    {!draft.recipient ? <p className="text-amber-300 text-sm">Held: no verified commercial destination. Review the contact profile before following up.</p> : <>
      <p className="text-sm"><strong>To:</strong> {draft.recipient}</p>
      <p className="text-sm"><strong>Subject:</strong> {draft.subject}</p>
      <p className="text-sm whitespace-pre-wrap bg-slate-900 rounded-xl p-3">{draft.body}</p>
      {!draft.approved ? <label className="flex gap-2 text-sm items-start"><input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} disabled={busy} />I verified this contact and checked the existing thread for replies, opt-outs and prior follow-ups. I will honor opt-outs and review any promotional email for the business address and opt-out instructions. I approve this draft.</label> : <p className="text-sm text-teal-300">Approved for manual sending. Recheck the email thread before sending.</p>}
    </>}
    <div className="flex flex-wrap gap-2">
      {draft.recipient && !draft.approved && <button type="button" className={primary} disabled={!verified || busy} onClick={() => onReview(draft, 'approve')}>Approve draft</button>}
      {draft.approved && <>
        <button type="button" className={primary} disabled={busy} onClick={copy}>Copy approved draft</button>
        <button type="button" className={button} disabled={busy} onClick={() => { if (window.confirm('Confirm you already sent this follow-up manually from your business mailbox. This does not send an email.')) onReview(draft, 'sent'); }}>Mark manually sent</button>
      </>}
      <button type="button" className={button} disabled={busy} onClick={() => { if (window.confirm('Stop all future follow-up suggestions for this request or quote?')) onReview(draft, 'suppress'); }}>Stop follow-ups</button>
    </div>
    {copyMessage && <p role="status" className="text-sm text-slate-300">{copyMessage}</p>}
  </article>;
}

export default function LeadPipelinePanel() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const load = useCallback(() => setRefresh(value => value + 1), []);
  useEffect(() => {
    let active = true;
    httpsCallable(functions, 'getLeadPipeline')({ days }).then(result => {
      if (active) { setData(result.data); setLoading(false); }
    }).catch(err => {
      if (active) { setData(null); setError(err.message || 'Unable to load conversion data.'); setLoading(false); }
    });
    return () => { active = false; };
  }, [days, refresh]);
  const reload = () => { setLoading(true); setError(''); setData(null); load(); };
  const review = async (draft, action) => {
    setBusy(true);
    setError('');
    try {
      await httpsCallable(functions, 'reviewLeadFollowup')({ kind: draft.kind, id: draft.id, revision: draft.revision, recipient: draft.recipient, action, confirmed: true });
      reload();
    } catch (err) {
      setData(null);
      setError(err.message || 'Unable to review draft. Refresh before taking another action.');
    } finally { setBusy(false); }
  };
  const website = data?.metrics?.website;
  const quote = data?.metrics?.quote;
  return <section className="rounded-3xl border border-slate-700 bg-slate-900/50 p-4 space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-xl font-bold">Leads &amp; conversion</h2>
      <div className="flex gap-2">
        <select aria-label="Reporting period" className="rounded-xl border border-slate-600 bg-slate-950 px-3 py-2 text-sm" value={days} disabled={busy} onChange={e => { setLoading(true); setData(null); setError(''); setDays(Number(e.target.value)); }}>
          {[30, 90, 365].map(value => <option key={value} value={value}>Last {value} days</option>)}
        </select>
        <button type="button" className={button} disabled={loading || busy} onClick={reload}>Refresh</button>
      </div>
    </div>
    {loading && <p role="status" className="text-slate-300">Checking leads…</p>}
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {data?.truncated && <p role="alert" className="text-amber-300">This period exceeds the reporting limit. Select a shorter period; incomplete conversion figures are not displayed.</p>}
    {website && quote && <>
      <div className="grid gap-3 lg:grid-cols-2">
        <Funnel title="Website request conversion" denominator={website.received} items={ [['Requests received', website.received], ['Approved / job created', website.approved], ['Scheduled or started', website.booked], ['Completed jobs', website.completed]] } footnote={website.pending + ' pending · ' + website.declined + ' declined · ' + website.excluded + ' test records excluded'} />
        <Funnel title="Quote conversion" denominator={quote.sent} items={ [['Quotes sent', quote.sent], ['Accepted', quote.accepted], ['Open', quote.open], ['Expired', quote.expired], ['Withdrawn', quote.withdrawn]] } footnote={quote.excluded + ' test quotes or linked test jobs excluded'} />
      </div>
      <p className="text-xs text-slate-400">Cohorts use request received and quote sent dates; outcomes reflect current records. Website approvals and quote acceptances are separate and must not be added together. No website traffic, revenue or payment conversion is inferred.</p>
      {website.missingJob + quote.missingJob > 0 && <p className="text-amber-300 text-sm">{website.missingJob + quote.missingJob} approved/accepted records have a missing or inconsistent job link. Check these records before using job conversion figures.</p>}
      <div className="border-t border-slate-700 pt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-lg">Follow-ups due ({data.drafts.length})</h3><span className="text-xs text-slate-400">{data.lastScanAt ? 'Last scheduled check: ' + formatDate(data.lastScanAt) : 'Live check on refresh'}</span></div>
        <p className="text-sm text-slate-300">Website requests: after 24 hours. Open quotes: after 3 days. A second suggestion is due 7 days after a manually logged send, within 30 days of the original lead. No email is sent automatically.</p>
        {data.drafts.length === 0 ? <p className="rounded-xl p-4 bg-slate-800 text-sm text-slate-300">No eligible follow-ups due.</p> : data.drafts.map(draft => <DraftCard key={draft.kind + draft.id + ':' + draft.revision} draft={draft} onReview={review} busy={busy} />)}
      </div>
    </>}
  </section>;
}
