import { describe, expect, it } from 'vitest';
import { getAgingBucket, selectReceivableJobs, summarizeReceivables } from '../../src/lib/receivableSummary';

const row = (balance, daysOverdue) => ({ receivable: { balance, daysOverdue } });

describe('summarizeReceivables', () => {
  it('totals open balances and buckets them by days overdue', () => {
    const summary = summarizeReceivables([
      row(100.1, 0),
      row(50.2, 15),
      row(20, 45),
      row(10.05, 90),
      row(0, 200),
    ]);
    expect(summary.outstanding).toBe(180.35);
    expect(summary.openCount).toBe(4);
    expect(summary.overdueTotal).toBe(80.25);
    expect(summary.overdueCount).toBe(3);
    expect(summary.buckets.map((bucket) => [bucket.value, bucket.count, bucket.total])).toEqual([
      ['current', 1, 100.1],
      ['1-30', 1, 50.2],
      ['31-60', 1, 20],
      ['61+', 1, 10.05],
    ]);
  });

  it('returns zeros when nothing is open', () => {
    expect(summarizeReceivables([row(0, 0)]).outstanding).toBe(0);
  });
});

describe('getAgingBucket', () => {
  it.each([
    [-3, 'current'],
    [0, 'current'],
    [1, '1-30'],
    [30, '1-30'],
    [31, '31-60'],
    [60, '31-60'],
    [61, '61+'],
  ])('%i days overdue is %s', (days, bucket) => {
    expect(getAgingBucket(days)).toBe(bucket);
  });
});

describe('selectReceivableJobs', () => {
  const completed = (id, overrides = {}) => ({ id, status: 'Completed', ...overrides });

  it('excludes unissued linked children and anchors from both open and paid invoice rows', () => {
    const child = completed('child', { invoiceParentId: 'anchor', invoiceSent: false });
    const childWithoutFlag = completed('child2', { invoiceParentId: 'anchor' });
    const anchor = completed('anchor', { invoiceChildIds: ['child', 'child2'], invoiceSent: false });
    const standalone = completed('legacy-standalone', { invoiceSent: false });
    expect(selectReceivableJobs([], [child, childWithoutFlag, anchor, standalone])).toEqual([standalone]);
  });

  it('retains the issued anchor exactly once, including after payment, without adding the child', () => {
    const anchor = completed('anchor', { invoiceChildIds: ['child'], invoiceSent: true });
    const child = completed('child', { invoiceParentId: 'anchor', invoiceSent: false });
    const selected = selectReceivableJobs([anchor], [anchor, child]);
    expect(selected).toEqual([anchor]);
    // The selector is shared by all invoice views, independent of balance.
    expect(summarizeReceivables(selected.map(job => ({ job, receivable: { balance: 542, daysOverdue: 0 } }))).outstanding).toBe(542);
    const paidRows = selected.map(job => ({ job, receivable: { balance: 0, daysOverdue: 0 } }));
    expect(paidRows.map(({ job }) => job.id)).toEqual(['anchor']);
    expect(summarizeReceivables(paidRows).openCount).toBe(0);
  });

  it('preserves issued linked records and legacy standalone rows, but still excludes synthetic test records', () => {
    const issuedLinked = completed('issued-linked', { invoiceParentId: 'anchor', invoiceSent: true });
    const standalone = completed('standalone', { invoiceChildIds: [] });
    const synthetic = completed('test', { invoiceSent: true, isTestData: true });
    expect(selectReceivableJobs([issuedLinked, synthetic], [issuedLinked, standalone, synthetic])).toEqual([issuedLinked, standalone]);
  });
});
