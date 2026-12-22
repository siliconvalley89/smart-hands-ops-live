// Read-only, bounded executive snapshot. Never writes operational records or
// calls outbound providers. Every panel fails independently and never reports
// a partial result as an exact total.
const { DAY, millis } = require('./leadPipeline');
const { invoiceDueMillis, invoiceIssueMillis } = require('./invoiceTerms');
const MAX_ROWS = 500;
const MAX_INVOICES = 200;
const MAX_DETAILS = 100;
const MAX_LEDGER_DETAILS = 3000;
const RESPONSE_MS = 4 * 60 * 60 * 1000;
const HOLD_REASONS = ['scopePricing', 'awaitingClient', 'awaitingAccess', 'otherReview'];

const unavailable = reason => ({ state: 'unavailable', reason });
const ready = value => ({ state: 'ready', ...value });
const documents = snapshot => snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
const genuine = row => row.isTestData !== true;
const nonnegative = value => Number.isFinite(value) && value >= 0;
const time = value => millis(value) ?? (typeof value === 'string' && value ? millis(new Date(value)) : null);

function summarizeOperations(jobs, now) {
  const open = jobs.filter(job => genuine(job) && job.status !== 'Completed');
  const counts = { open: open.length, pendingUnassigned: 0, assigned: 0, dispatched: 0, readyForSignoff: 0,
    upcoming: 0, upcomingUnassigned: 0, held: 0, heldOverdue: 0, overdue: 0, unknownTimer: 0 };
  const holds = Object.fromEntries(HOLD_REASONS.map(reason => [reason, 0]));
  holds.other = 0;
  const workload = new Map();
  for (const job of open) {
    const dispatched = job.status === 'En Route' || (job.status === 'On Site' && !job.checkOutAt);
    const assigned = Boolean(job.assignedTechEmail) && !dispatched && ['Assigned', 'Dispatched', 'Pending'].includes(job.status);
    const scheduled = time(job.scheduledFor);
    const upcoming = scheduled !== null && scheduled >= now && scheduled < now + 7 * DAY;
    if (job.status === 'Pending' && !job.assignedTechEmail) counts.pendingUnassigned++;
    if (assigned) counts.assigned++;
    if (dispatched) counts.dispatched++;
    if (job.status === 'Ready for Signoff') counts.readyForSignoff++;
    if (upcoming) {
      counts.upcoming++;
      if (!job.assignedTechEmail) counts.upcomingUnassigned++;
    }
    if (job.assignedTechEmail) {
      const key = String(job.assignedTechEmail).trim().toLowerCase();
      if (!workload.has(key)) workload.set(key, { name: String(job.assignedTechName || 'Unnamed technician').slice(0, 120), open: 0, upcoming: 0 });
      const row = workload.get(key);
      row.open++;
      if (upcoming) row.upcoming++;
    }
    // Same internal clock as the pending-job UI. A prior breach remains
    // recorded on a held timer, but is not an active overdue response.
    if (job.status !== 'Pending' || job.scheduledFor || job.invoiceSent === true) continue;
    const created = time(job.createdAt);
    const timer = job.responseTimer;
    if (created === null || created > now) { counts.unknownTimer++; continue; }
    const pausedAt = timer?.pausedAtMs;
    const paused = Number.isSafeInteger(pausedAt) && pausedAt >= created && pausedAt <= now;
    const totalPaused = timer?.totalPausedMs ?? 0;
    if (!Number.isSafeInteger(totalPaused) || totalPaused < 0 || totalPaused > (paused ? pausedAt : now) - created ||
        (pausedAt != null && !paused)) { counts.unknownTimer++; continue; }
    const remaining = created + RESPONSE_MS + totalPaused - (paused ? pausedAt : now);
    if (paused) {
      counts.held++;
      holds[HOLD_REASONS.includes(timer.reason) ? timer.reason : 'other']++;
      if (remaining < 0) counts.heldOverdue++;
    } else if (remaining < 0) counts.overdue++;
  }
  const teams = [...workload.values()].sort((a, b) => b.open - a.open || a.name.localeCompare(b.name));
  return ready({ ...counts, holds, workload: teams.slice(0, 10), additionalTechnicians: Math.max(0, teams.length - 10) });
}

function summarizeDeliveries(rows) {
  const issues = new Map();
  for (const row of rows) {
    if (!genuine(row)) continue;
    const channels = ['customer', 'management'].filter(channel => ['failed', 'unknown'].includes(row.delivery?.[channel]?.state));
    if (channels.length) {
      const previous = issues.get(row.id) || new Set();
      channels.forEach(channel => previous.add(channel));
      issues.set(row.id, previous);
    }
  }
  return ready({ requests: issues.size, customer: [...issues.values()].filter(set => set.has('customer')).length,
    management: [...issues.values()].filter(set => set.has('management')).length });
}

function summarizePipeline(result) {
  if (result?.truncated) return unavailable('Reporting limit reached. Open Leads & conversion for a detailed review.');
  if (!result?.metrics?.website || !result?.metrics?.quote || !Array.isArray(result.drafts)) return unavailable('Conversion data is unavailable.');
  const w = result.metrics.website;
  const q = result.metrics.quote;
  const keys = ['received', 'approved', 'booked', 'completed', 'pending', 'declined', 'missingJob', 'excluded'];
  const quoteKeys = ['sent', 'accepted', 'open', 'expired', 'withdrawn', 'missingJob', 'excluded'];
  if (keys.some(key => !nonnegative(w[key])) || quoteKeys.some(key => !nonnegative(q[key]))) return unavailable('Conversion data is incomplete.');
  return ready({
    website: Object.fromEntries(keys.map(key => [key, w[key]])),
    quote: Object.fromEntries(quoteKeys.map(key => [key, q[key]])),
    followups: {
      due: result.drafts.length,
      awaitingApproval: result.drafts.filter(draft => draft.recipient && !draft.approved).length,
      approved: result.drafts.filter(draft => draft.recipient && draft.approved).length,
      held: result.drafts.filter(draft => !draft.recipient).length,
    },
  });
}

// Same total, non-voided receipts and net-30 full-day aging semantics as Money.
// Unknown or malformed billing records make the whole finance panel unavailable.
function summarizeFinance(rows, now) {
  const summary = { invoices: 0, billedCents: 0, paidCents: 0, outstandingCents: 0, openCount: 0,
    overdueCents: 0, overdueCount: 0, unknownDueCount: 0 };
  const number = value => typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;
  const cents = value => Math.round(value * 100);
  for (const { job, billing, items, payments } of rows) {
    if (!genuine(job) || job.invoiceSent !== true) continue;
    if (!billing || !Array.isArray(items) || !Array.isArray(payments)) return unavailable('An invoice is missing billing data. Review Money before relying on totals.');
    const fee = number(billing.serviceFee ?? 0);
    if (!nonnegative(fee)) return unavailable('An invoice contains invalid billing data.');
    let total = fee;
    for (const item of items) {
      const qty = number(item.qty ?? 0);
      const price = number(billing.consumablePrices?.[item.id] ?? 0);
      if (!nonnegative(qty) || !nonnegative(price)) return unavailable('An invoice contains invalid line items.');
      total += qty * price;
    }
    const billed = cents(total);
    let paid = 0;
    for (const payment of payments.filter(item => !item.voided)) {
      const amount = number(payment.amount);
      if (!nonnegative(amount)) return unavailable('An invoice contains invalid payment data.');
      paid += cents(amount);
    }
    if (!Number.isSafeInteger(billed) || !Number.isSafeInteger(paid)) return unavailable('Invoice amount exceeds the reporting limit.');
    const balance = Math.max(0, billed - paid);
    summary.invoices++;
    summary.billedCents += billed;
    summary.paidCents += paid;
    summary.outstandingCents += balance;
    if (balance > 0) {
      summary.openCount++;
      const due = invoiceDueMillis(job);
      const issue = invoiceIssueMillis(job);
      if (due === null || issue === null || issue > now) summary.unknownDueCount++;
      else if (Math.floor((now - due) / DAY) > 0) {
        summary.overdueCount++;
        summary.overdueCents += balance;
      }
    }
  }
  if (Object.values(summary).some(value => !Number.isSafeInteger(value))) return unavailable('Invoice totals exceed the reporting limit.');
  return ready(summary);
}

async function loadManagementOverview(db, loadPipeline, now = Date.now()) {
  const active = async () => {
    const snap = await db.collection('jobs').where('status', '!=', 'Completed').limit(MAX_ROWS + 1).get();
    return snap.size > MAX_ROWS ? unavailable('Too many active jobs for an exact overview. Open Jobs.') : summarizeOperations(documents(snap), now);
  };
  const deliveries = async () => {
    const snapshots = await Promise.all(['customer', 'management'].map(channel => db.collection('websiteIntakes')
      .where('delivery.' + channel + '.state', 'in', ['failed', 'unknown']).limit(MAX_ROWS + 1).get()));
    if (snapshots.some(snap => snap.size > MAX_ROWS)) return unavailable('Too many delivery records for an exact overview. Open Incoming requests.');
    return summarizeDeliveries(snapshots.flatMap(documents));
  };
  const finance = async () => {
    const snap = await db.collection('jobs').where('invoiceSent', '==', true).limit(MAX_INVOICES + 1).get();
    if (snap.size > MAX_INVOICES) return unavailable('Too many sent invoices for an exact overview. Use Money for the detailed ledger.');
    const jobs = documents(snap).filter(genuine);
    const rows = [];
    let detailCount = 0;
    // Deliberate small batches; child record limits keep each refresh bounded.
    for (let i = 0; i < jobs.length; i += 10) {
      const group = await Promise.all(jobs.slice(i, i + 10).map(async job => {
        const ref = db.collection('jobs').doc(job.id);
        const [billing, items, payments] = await Promise.all([
          db.collection('jobBilling').doc(job.id).get(),
          ref.collection('consumables').limit(MAX_DETAILS + 1).get(),
          ref.collection('payments').limit(MAX_DETAILS + 1).get(),
        ]);
        if (items.size > MAX_DETAILS || payments.size > MAX_DETAILS) return null;
        return { job, billing: billing.exists ? billing.data() : null, items: documents(items), payments: documents(payments) };
      }));
      if (group.some(row => row === null)) return unavailable('Invoice detail limit reached. Open Money for individual balances.');
      detailCount += group.reduce((count, row) => count + row.items.length + row.payments.length, 0);
      if (detailCount > MAX_LEDGER_DETAILS) return unavailable('Invoice detail budget exceeded. Open Money for the detailed ledger.');
      rows.push(...group);
    }
    return summarizeFinance(rows, now);
  };
  const keys = ['pipeline', 'operations', 'deliveries', 'finance'];
  const tasks = [async () => summarizePipeline(await loadPipeline(db, 30, now)), active, deliveries, finance];
  const outcomes = await Promise.allSettled(tasks.map(task => task()));
  return { asOf: now, ...Object.fromEntries(keys.map((key, i) => [key, outcomes[i].status === 'fulfilled'
    ? outcomes[i].value : unavailable('Unable to load this section. Refresh or open the detailed view.')])) };
}

module.exports = { loadManagementOverview, summarizePipeline, summarizeOperations, summarizeDeliveries, summarizeFinance };
