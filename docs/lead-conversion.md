# Lead conversion and approval-first follow-ups

The administrator-only Leads & conversion tab uses callable functions that require the
verified administrator role. Firestore follow-up state is server-only. There are no
outbound email, SMS, push, or invoice calls in the lead pipeline.

## Cohorts
- Website requests: received timestamp, with approved / linked job created, scheduled
  or started, and completed outcomes from the current linked job. A requested date is
  not a booking. Approving a request is not a sale.
- Quotes: sent timestamp, with accepted, open, expired and withdrawn outcomes. Drafts
  are not sent quotes. An accepted quote is not a collected payment.
- The last 30, 90 or 365 elapsed days are independent cohorts. Website requests and
  quotes must not be summed as unique sales; there is no general link between them.
- Only explicit test markers are excluded (including correctly linked test jobs).
  Use Incoming requests, Jobs and Quotes to classify known synthetic records.
  Do not classify genuine business records or guess based on email/name.
- If an approved synthetic intake's exact same-ID job is absent, the server requires
  separate confirmation to exclude the intake alone. The original approved status,
  job reference, delivery history and audit entry remain; both intake counters
  are decremented transactionally. A present but inconsistent job is never
  eligible for this repair; the server rechecks existence on confirmation.
- Reports show missing/inconsistent links and refuse to show truncated data if either
  source has more than 500 records in the reporting period.
- This phase does not measure website visitors or ad attribution and does not infer
  revenue. A separate analytics-tag configuration is required for visitor conversion.

## Follow-up queue
- The production scheduler checks weekdays at 09:00 Pacific; the dashboard computes
  the current queue at open/refresh. Only recent, unresolved website submissions
  (24 hours) or still-valid sent quotes (72 hours) are eligible.
- At most two suggestions per source: the second is due seven days after a manually
  logged send. Both must be within 30 days of the opened request/sent quote.
- Verify the contact and original thread, including responses, opt-outs, duplicate
  outreach and current status, before every approval or manual send.
- A known company quote needs a verified commercial contact; no financial address
  or invoice-specific delivery override is used. Public request addresses are
  unverified until the administrator checks them independently.
- Approve drafts individually, copy the text into the appropriate business-email
  thread, and mark manually sent only after actual sending. Approval does not send;
  the application cannot read external mailbox replies or verify delivery.
- Stop follow-ups permanently for a record if the lead has replied, declined,
  requested no contact, or is already being handled elsewhere.
- The transaction rechecks source status, age, revision and recipient. A changed
  recipient invalidates the saved draft approval. No automatic sending or retry is
  possible, including in the demo.
- The feature is intentionally not a replacement for broader Gmail prospect reviews,
  existing job notifications, or invoice payment reminders.

## Demo review before production
1. Sign in as administrator. Open Leads & conversion, compare 30/90/365-day cohorts,
   check quote eligibility and test data exclusions.
2. In demo, inspect/approve one fictional draft. No notification should be sent.
   Copy it only for inspection, then mark it manually sent to test the workflow
   (do not actually email a fictional recipient). Refresh and confirm it is gone.
3. Stop another fictional follow-up and refresh. Test exclusions from Quotes.
4. Check that client, technician and admin-assistant personas cannot open the tab
   or invoke the two callables. Verify existing job and invoice notifications remain
   unchanged. Reset the demo afterward.
