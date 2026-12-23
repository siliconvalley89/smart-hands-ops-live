# Demo-only simulated GPS

In a demo build, the technician's usual check-in, checkout and break actions use the fictional work order's mapped latitude/longitude instead of requesting browser/device location. A persistent demo banner labels this explicitly. A job with no valid mapped location must be corrected in demo before testing. The existing distance calculation, per-job override, role permissions, timestamps, break length, evidence/approval gates and Firestore rules are unchanged. No production settings or records are modified.

The demo module is dynamically imported only when the build-time environment is demo; existing project-ID build and runtime guards remain in effect. CI checks for both GPS markers in the demo bundle and rejects either marker in production. No new backend endpoint, permission, or dependency is introduced.

## Acceptance
Use existing demo-job-12 linked to demo-job-07, without resetting demo data. Check in as its assigned technician; request a fictional photography exception and obtain admin review; check out, request signoff, close the child without an invoice, then issue one consolidated demo invoice from the anchor. Confirm only the anchor has an invoice/payment link and that the simulated payment and reminder flows are isolated. Never deploy to production as part of this test.
