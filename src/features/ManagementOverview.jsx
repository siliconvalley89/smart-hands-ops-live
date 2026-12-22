import { useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';

const money = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
const percent = (n, d) => d > 0 ? Math.round(100 * n / d) + '%' : '—';
const panel = 'rounded-3xl border border-slate-700 bg-slate-900/60 p-4 sm:p-5 space-y-4 min-w-0';
const button = 'rounded-xl border border-slate-600 bg-slate-800 px-3 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-teal-400';
const holdLabels = { scopePricing: 'Scope / pricing', awaitingClient: 'Client confirmation', awaitingAccess: 'Access / prerequisites', otherReview: 'Other review', other: 'Unspecified' };
const isReady = section => section?.state === 'ready';

function Section({ title, detail, action, onAction, children }) {
  return <section className={panel}>
    <header className="flex flex-wrap justify-between items-center gap-3">
      <div className="min-w-0"><h3 className="font-semibold text-lg text-white">{title}</h3>{detail && <p className="text-xs text-slate-400 mt-1">{detail}</p>}</div>
      {action && <button type="button" className={button} onClick={onAction}>{action}</button>}
    </header>
    {children}
  </section>;
}

function Metric({ label, value, detail, alert = false }) {
  return <div className="rounded-2xl border border-slate-700 bg-slate-950/50 p-4 min-w-0">
    <div className="text-sm text-slate-400">{label}</div>
    <div className={'mt-2 text-2xl sm:text-3xl font-semibold tabular-nums break-words ' + (alert ? 'text-amber-300' : 'text-slate-100')}>{value}</div>
    {detail && <div className="mt-1 text-xs text-slate-400">{detail}</div>}
  </div>;
}

function Unavailable({ section }) {
  return <p role="status" className="rounded-xl border border-amber-800/70 bg-amber-950/20 p-3 text-sm text-amber-200">{section?.reason || 'Data unavailable.'}</p>;
}

function Funnel({ title, rows, total }) {
  return <div className="space-y-3 min-w-0">
    <h4 className="text-sm font-semibold text-white">{title}</h4>
    {rows.map(([name, count]) => <div key={name} className="space-y-1">
      <div className="flex justify-between gap-2 text-sm"><span className="text-slate-300">{name}</span><span className="font-medium tabular-nums">{count} <span className="text-xs text-slate-400">({percent(count, total)})</span></span></div>
      <div aria-hidden="true" className="h-2 bg-slate-800 rounded-full overflow-hidden"><div className="h-full bg-teal-500 rounded-full" style={{ width: total ? Math.min(100, count / total * 100) + '%' : '0%' }} /></div>
    </div>)}
  </div>;
}

function AttentionLink({ label, count, onClick, note, available = true }) {
  return <button type="button" onClick={onClick} className="text-left flex justify-between items-center gap-3 rounded-xl border border-slate-700 bg-slate-950/50 p-3 hover:border-teal-600 focus-visible:outline-2 focus-visible:outline-teal-400 min-w-0">
    <span className="min-w-0"><span className="block text-sm font-medium text-slate-200">{label}</span>{note && <span className="block mt-1 text-xs text-slate-400">{note}</span>}</span>
    <span className={'shrink-0 tabular-nums font-semibold text-lg ' + (available && count > 0 ? 'text-amber-300' : 'text-slate-400')}>{available ? count : '—'}</span>
  </button>;
}

export default function ManagementOverview({ onNavigate }) {
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    httpsCallable(functions, 'getManagementOverview')({}).then(response => {
      if (!active) return;
      setResult(response.data);
      setLoading(false);
    }).catch(() => {
      if (!active) return;
      setResult(null);
      setError('Unable to load the management overview. Refresh to try again.');
      setLoading(false);
    });
    return () => { active = false; };
  }, [refresh]);
  const reload = () => {
    setResult(null);
    setError('');
    setLoading(true);
    setRefresh(value => value + 1);
  };

  const ops = result?.operations;
  const pipeline = result?.pipeline;
  const finance = result?.finance;
  const deliveries = result?.deliveries;
  const w = pipeline?.website;
  const q = pipeline?.quote;
  const f = pipeline?.followups;
  const snapshotTime = Number.isFinite(result?.asOf) ? new Date(result.asOf).toLocaleString('en-US', {
    timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }) : null;
  return <section className="space-y-5" aria-labelledby="overview-heading">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 id="overview-heading" className="text-2xl sm:text-3xl font-bold text-white">Management overview</h2>
        <p className="text-sm text-slate-400 mt-1">{snapshotTime ? 'Snapshot as of ' + snapshotTime + ' · Refresh for current data' : 'Business performance and operational priorities'}</p>
      </div>
      <button type="button" className={button + ' disabled:opacity-50'} disabled={loading} onClick={reload}>{loading ? 'Loading…' : 'Refresh overview'}</button>
    </header>
    {loading && <p role="status" className="rounded-2xl border border-slate-700 p-5 text-slate-300">Loading management snapshot…</p>}
    {error && <p role="alert" className="rounded-2xl border border-red-700 p-4 text-sm text-red-300">{error}</p>}
    {result && <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Website requests" value={isReady(pipeline) ? w.received : '—'} detail="Last 30 days · excluding QA" />
        <Metric label="Quote acceptance" value={isReady(pipeline) ? percent(q.accepted, q.sent) : '—'} detail={isReady(pipeline) ? q.accepted + ' accepted / ' + q.sent + ' sent · 30 days' : 'Last 30 days'} />
        <Metric label="Outstanding invoices" value={isReady(finance) ? money(finance.outstandingCents) : '—'} detail={isReady(finance) ? finance.openCount + ' unpaid or part-paid · all sent invoices' : 'Sent invoices · all dates'} alert={isReady(finance) && finance.overdueCount > 0} />
        <Metric label="Upcoming jobs" value={isReady(ops) ? ops.upcoming : '—'} detail="Next 7 days · active schedule" />
      </div>

      <Section title="Needs attention">
        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          <AttentionLink label="Follow-ups awaiting approval" count={f?.awaitingApproval} available={isReady(pipeline)} onClick={() => onNavigate('leads')} note="Review before sending manually" />
          <AttentionLink label="Approved follow-ups" count={f?.approved} available={isReady(pipeline)} onClick={() => onNavigate('leads')} note="Not automatically sent" />
          <AttentionLink label="Follow-ups held for contact review" count={f?.held} available={isReady(pipeline)} onClick={() => onNavigate('leads')} />
          <AttentionLink label="Overdue active response timers" count={ops?.overdue} available={isReady(ops)} onClick={() => onNavigate('jobs')} note="Paused clocks excluded" />
          <AttentionLink label="Jobs on response hold" count={ops?.held} available={isReady(ops)} onClick={() => onNavigate('jobs')} note={isReady(ops) ? ops.heldOverdue + ' paused after breach' : undefined} />
          <AttentionLink label="Upcoming jobs without technician" count={ops?.upcomingUnassigned} available={isReady(ops)} onClick={() => onNavigate('dispatch')} />
          <AttentionLink label="Jobs ready for signoff" count={ops?.readyForSignoff} available={isReady(ops)} onClick={() => onNavigate('jobs')} />
          <AttentionLink label="Website delivery issues" count={deliveries?.requests} available={isReady(deliveries)} onClick={() => onNavigate('intake')} note={isReady(deliveries) ? deliveries.customer + ' customer · ' + deliveries.management + ' management' : undefined} />
          <AttentionLink label="Overdue sent invoices" count={finance?.overdueCount} available={isReady(finance)} onClick={() => onNavigate('money')} note={isReady(finance) ? money(finance.overdueCents) + ' overdue' : undefined} />
        </div>
        {!isReady(deliveries) && <Unavailable section={deliveries} />}
      </Section>

      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <Section title="Lead conversion" detail="30-day cohorts · outcomes as of this snapshot" action="Leads & conversion" onAction={() => onNavigate('leads')}>
          {isReady(pipeline) ? <>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <Funnel title="Website requests" total={w.received} rows={[['Received', w.received], ['Approved', w.approved], ['Scheduled or started', w.booked], ['Completed', w.completed]]} />
              <Funnel title="Quotes" total={q.sent} rows={[['Sent', q.sent], ['Accepted', q.accepted], ['Open', q.open]]} />
            </div>
            <p className="text-xs text-slate-400">{w.pending} pending requests · {w.excluded} test requests and {q.excluded} test quotes excluded. Funnels are separate, not unique combined sales.</p>
            {w.missingJob + q.missingJob > 0 && <p className="text-sm text-amber-300">{w.missingJob + q.missingJob} records have missing or inconsistent job links; review conversion detail.</p>}
          </> : <Unavailable section={pipeline} />}
        </Section>

        <Section title="Invoice ledger" detail="All sent invoices · recorded USD amounts" action="Money" onAction={() => onNavigate('money')}>
          {isReady(finance) ? <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Metric label="Invoiced total" value={money(finance.billedCents)} detail={finance.invoices + ' sent invoice(s)'} />
              <Metric label="Recorded collections" value={money(finance.paidCents)} detail="Non-voided payments" />
              <Metric label="Outstanding" value={money(finance.outstandingCents)} detail={finance.openCount + ' open invoice(s)'} />
              <Metric label="Overdue" value={money(finance.overdueCents)} detail={finance.overdueCount + ' overdue invoice(s)'} alert={finance.overdueCount > 0} />
            </div>
            <p className="text-xs text-slate-400">Operational billing totals, not recognized revenue. Net 30 from invoice date; previously issued invoices retain their original due dates. Full overdue days. Excludes unsent invoices and marked QA records. Money includes completed jobs and may use a different date scope.</p>
            {finance.unknownDueCount > 0 && <p className="text-sm text-amber-300">{finance.unknownDueCount} unpaid invoice(s) have no valid due date; review Money.</p>}
          </> : <Unavailable section={finance} />}
        </Section>

        <Section title="Operations" detail="Genuine open jobs · next 7 days" action="Dispatch" onAction={() => onNavigate('dispatch')}>
          {isReady(ops) ? <>
            <div className="grid grid-cols-2 gap-3">
              <Metric label="Open jobs" value={ops.open} />
              <Metric label="Pending / unassigned" value={ops.pendingUnassigned} />
              <Metric label="Assigned" value={ops.assigned} />
              <Metric label="En route / on site" value={ops.dispatched} />
            </div>
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">Response holds by reason</h4>
              {ops.held > 0 ? Object.entries(ops.holds).filter(([, count]) => count > 0).map(([reason, count]) => (
                <div key={reason} className="flex justify-between gap-2 text-sm text-slate-300"><span>{holdLabels[reason] || 'Other'}</span><span className="tabular-nums">{count}</span></div>
              )) : <p className="text-sm text-slate-400">No eligible response timers are paused.</p>}
              {ops.unknownTimer > 0 && <p className="text-sm text-amber-300">{ops.unknownTimer} pending job(s) have incomplete timer data.</p>}
            </div>
          </> : <Unavailable section={ops} />}
        </Section>

        <Section title="Technician workload" detail="Assigned open jobs, not capacity utilization" action="Dispatch" onAction={() => onNavigate('dispatch')}>
          {isReady(ops) ? ops.workload.length > 0 ? <>
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead className="text-slate-400 border-b border-slate-700"><tr><th scope="col" className="text-left py-2 font-medium">Technician</th><th scope="col" className="text-right py-2 font-medium">Open</th><th scope="col" className="text-right py-2 font-medium">Next 7d</th></tr></thead>
              <tbody>{ops.workload.map((row, index) => <tr key={row.name + index} className="border-b border-slate-800">
                <td className="py-3 pr-2 text-slate-200 break-words">{row.name}</td><td className="py-3 text-right tabular-nums">{row.open}</td><td className="py-3 text-right tabular-nums">{row.upcoming}</td>
              </tr>)}</tbody>
            </table></div>
            {ops.additionalTechnicians > 0 && <p className="text-xs text-slate-400">Top 10 by open jobs; {ops.additionalTechnicians} additional technician(s).</p>}
          </> : <p className="text-sm text-slate-400">No active jobs assigned to technicians.</p> : <Unavailable section={ops} />}
        </Section>
      </div>
    </>}
    <Section title="Marketing performance" detail="Website acquisition · Google Analytics 4">
      <p className="text-sm text-slate-300">Review Traffic acquisition for channel, sessions, and the <span className="font-medium">generate_lead</span> key-event rate in the SVSH website property.</p>
      <a className={button + ' inline-block'} href="https://analytics.google.com/analytics/web/" target="_blank" rel="noopener noreferrer">Open Google Analytics <span aria-hidden="true">↗</span></a>
      <p className="text-xs text-slate-400">GA4 measures consented traffic separately from operational leads. Analytics figures are not imported into this private snapshot.</p>
    </Section>
  </section>;
}
