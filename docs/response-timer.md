# Pause/resume for the pending-job response timer

The existing four-hour internal response countdown runs on an unscheduled Pending job. An administrator can open the job in Active jobs, pick a hold reason (scope/pricing discussions, client confirmation, access/prerequisites, or other review), then select Pause response timer. The job remains Pending, with its real creation timestamp, customer, status, assigned tech, scheduling, invoice, payments and notifications untouched. The staff clock freezes even if it was already overdue. Resume continues from exactly the same signed remaining time; multiple holds accumulate. Booking or dispatch makes the response clock inapplicable as before. If a job is reopened as pending/unscheduled, its explicit hold is retained until an admin resumes it.

The state is written only by the verified-admin callable with transaction and revision guard. Every pause/resume is recorded in the audit log with server time and reason. Clients and other staff cannot change it directly, and ordinary job edits keep working. No free-text reason or internal client correspondence is stored. This does not change created-to-check-in service reporting or any external service-level obligation. Resume is manual; email replies are not automatically ingested.

## Acceptance checks in demo

- Open an unscheduled Pending job (not an excluded test record). Pause it and verify pending status, label, frozen countdown, audit and no simulated customer message.
- Wait or refresh, then resume: exactly the remaining or overdue time is retained and now runs again.
- Repeat, test stale/duplicate actions, and verify role and direct-write restrictions.
- Schedule or dispatch the job; its response clock is no longer applicable. Confirm status notifications and invoice workflows remain unchanged.
- Run required PR checks and review demo before production approval; do not change the live Cloud Ninjas job until the feature is approved.
