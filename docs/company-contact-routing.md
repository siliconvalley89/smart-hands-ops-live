# Phase 3 — verified client contact separation

## Model and authorization
- Existing Firebase Auth UIDs, login emails, company IDs, and Manager / Team Member roles are unchanged.
- Admin-only companies/{companyId}.contactProfile holds verified operational emails, one commercial email, and one billing email, name, contact and address. A verified administrator attests that they confirmed the endpoints independently. Edits are revision checked and audited transactionally.
- Admin-only editing under Team & tools → Company contacts. A job's expanded admin billing card can instead set an audited job-specific override, including for a customer without a company account.
- Cloud Functions resolve the company using the job company ID and existing client login association. No public name or email alias may create a company membership. Conflicting identities fail closed.
- Team members and technicians do not gain financial access. Managers retain existing rights to sign off, view invoices and pay. An external AP email can receive correspondence, but it is not an app login or permission to access a PDF.

## Routing
- Status/reschedule messages go to verified operational addresses; quotes to the commercial address; invoice and reminder messages to the verified billing address. Company billing missing → hold the company invoice/reminder; overdue balances still appear in the admin digest. Unconfigured single-contact customers retain the legacy delivery address; new PDFs do not treat service location as a billing address.
- The server freezes bill-to information on first PDF preparation in jobBilling. The app preserves saved PDFs on download and resend. Company-level billing mailbox changes affect subsequent email delivery (including reminders on historical invoices) without modifying the PDF, when the resolved company still matches the snapshot. A job-specific override is locked on preparation. If preparation fails after the snapshot was saved, retry the same bill-to snapshot; do not edit it in Firestore manually.
- For an already-issued invoice, an administrator may set a separately verified delivery-only contact in its billing card, including for a client without an app account. This routes subsequent invoice emails and eligible payment reminders, without changing the issued PDF, reminder stage, payments, or access. Saving does not send mail. Revalidate the delivery contact after a client/company reassociation; mismatches and pending reminder reservations fail closed. New authorized Stripe checkouts use the verified delivery email without changing the payer identity.
- A new Stripe checkout uses the verified billing email when configured, but payment identity, amount, metadata, job ID and existing session reuse are unchanged. Legacy authorized payers can still pay without configured company billing. Existing issued invoices cannot be silently rewritten; handle credit/reissue separately.
- Invoices still use the authenticated app link and EmailJS template configured in Phase 2. Billing-only mailboxes without a user account need their authorized manager to open/pay in the app or use a separately agreed manual payment method. No anonymous PDF or payment-login bypass is introduced. Stripe receipt delivery also depends on Stripe settings and checkout behavior.

## Website intake
Optional billing details are unverified suggestions in websiteIntakeBilling/{intakeId}, visible only to admins. Existing operational intake, acknowledgment, Turnstile, SMS consent and receipt/fingerprint behavior remain intact. Approval does not copy suggestions to a job or company. Verify the requester and company, then save company contacts or a per-job override. Deploy backend and rules before exposing new website form fields.

## Historical test data
Admins can explicitly exclude known synthetic jobs/intakes from receivables and reports, reminder eligibility, and website-intake counters. Records and historical payments are retained; an intake and its linked approved job are classified transactionally. Already delivered messages cannot be recalled. Use the separate demo project or local tests for future end-to-end synthetic jobs; the classification action is not a production test sandbox. Do not infer classification from company names, addresses or payment amounts.

## Rollout gate
1. Review and pass CI (lint, unit, emulator permissions, production/demo builds and bundle isolation).
2. Confirm actual billing names/addresses and separately verified operational/commercial/AP mailboxes for existing company clients before enabling production financial routing. Do not commit client emails or addresses; enter them in the verified admin panel.
3. Coordinate backend + rules + app hosting deployment (then website). Until company profiles are populated, company invoice generation and automated billing email will intentionally hold; no existing job/invoice/payment changes automatically occur.
4. On demo, create a fictional company with manager and engineer; verify distinct deliveries, member denial and saved PDF bill-to address, service site and snapshot.
5. Inspect prior issued invoices and explicitly classify known production test records; do not bulk delete. Check stale/ambiguous notification claims before any manual resend.
6. Separate follow-up work: conversion analytics and automated lead follow-ups; multi-AP CC preferences and external AP payment access are not introduced by this change.
