# Phase 3 — Management overview

## Existing dashboard audit

The existing landing page is Dispatch with a role/profile card and counts of closed, assigned, dispatched and unassigned jobs. Staff use Jobs, Map, Incoming requests, Quotes and Team & tools; administrators also use Leads & conversion, Money (receivables, timesheets, reports), Contracts and Reviews. The demo additionally has Simulated sends. These views, permissions, default tab, detailed reports/exports and operational actions remain unchanged.

The current conversion source deliberately separates website request outcomes and quote outcomes; it excludes only explicitly marked test records and refuses truncated cohorts. The existing receivables workflow includes sent invoices and completed jobs, with a recent-date option; job billing, priced consumables and non-voided payments are authoritative for operational balances. The existing Reports screen uses a different job-created cohort and signoff definition; this PR deliberately does not redefine it or treat either invoice totals or quotes as accounting revenue. Google Analytics 4 acquisition is a separate consented data source, not a job-level join.

## New tab

Verified administrators only: **Overview**, lazily loaded. Dispatch remains the initial tab on sign-in. Shortcuts open the existing workflows (Jobs and receivables expanded when selected). Nothing can be approved, dispatched, sent, billed or mutated from the overview.

- Website and quote cohorts: last 30 elapsed days, existing pipeline semantics and follow-up eligibility. A missing denominator is “—”, not 0%. Missing job links and excluded QA counts are shown; separate funnels are not summed. Approval-ready, approved for manual send, and contact-held follow-ups are separate.
- Operations: all genuine non-completed jobs; pending/unassigned, assigned, en route/on site, signoff, next seven elapsed days of confirmed schedules. Active overdue excludes held clocks; paused prior breaches remain explicitly counted. Hold reasons are aggregate counts. Technician workload shows open job assignments and next-seven-day assignments (top ten); not utilization percentage, working hours or capacity.
- Invoice ledger: all sent invoices, priced using the same private billing/consumable/payment values as Money, including non-voided receipts. Outstanding is clamped per invoice, so a credit does not hide another client's balance. Net 30 from the first invoice date for newly issued invoices; existing invoices retain signoff-based historical due dates, full elapsed overdue days, with unknown due dates separately flagged. USD current recorded invoice totals and collections are not recognized revenue. Money also includes completed jobs and can use a different time window, so totals can differ.
- Website delivery exceptions: unique genuine requests with customer or management failed/unknown states, plus channel counts. Reviewed, simulated and provider-accepted states are not issues.
- GA4: link to the existing Google Analytics Traffic acquisition report workflow for the SVSH website property and generate_lead key event. No Google access credentials, external integrations, new tracking or imported marketing metrics. Consent means GA4 totals and operational leads are not directly comparable.

The callable requires verified admin before any reads and returns only a bounded aggregate (technician display names, no client details, email addresses, draft bodies, billing records, payment references or marketing identifiers). On opening or manual refresh it loads a snapshot with as-of timestamp across independent reads, not a transactional ledger snapshot; no background listener, scheduler or outbound action. Missing/failed/capped sections are explicitly unavailable, not partial totals or zero. Limits: 500 open jobs and each delivery channel, 200 sent invoices, 100 items and 100 payments per invoice and a 3,000-entry combined ledger detail budget (checked after each small batch), existing 500-row cohort limits. Detailed views remain available when a cap is exceeded. No rules, indexes, environment configuration, migrated data, notifications, or existing function behavior change.

## Acceptance checklist

1. Deploy to demo following CI; sign in as admin. Open Overview. Compare 30-day funnels and follow-ups to Leads & conversion after refresh.
2. Compare sent-invoice balances against individual Money records (all dates, sent only). Confirm QA, test invoices and voided payment records do not count.
3. Check Jobs and Dispatch for upcoming, active, assigned, unassigned, overdue and held figures; pause/resume a fictional unscheduled job, refresh Overview. Verify workload counts and held reason.
4. Compare issue counts with Incoming requests (per-channel plus unique-request counts). Confirm reviewed/simulated records and excluded QA do not count; no outbound action on refresh.
5. Verify clicking each shortcut opens the original section; default landing is still Dispatch; check narrow and desktop layouts.
6. Check admin assistant, client, field tech and senior consultant see no Overview; callable authorization rejects other roles and unverified admin. No production write or test message is required.
7. Verify the existing GA4 link, with no automatic cross-system access and no live test lead submission. Approve protected production deployment separately after demo acceptance.
