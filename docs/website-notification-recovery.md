# Phase 3 — Website intake email recovery

Incoming requests → Delivery issues lists known failed or uncertain customer and management email deliveries separately. Synthetic test records are excluded from the queue. An administrator with a verified account may close a reviewed issue without sending an email, or approve one extra attempt for a still-pending request whose three attempts received confirmed HTTP 429 rate limits. The server validates the original destination, status, classification, revision and retry limit; it does not accept a new destination or message body.

The existing five-minute live scheduler claims the selected channel transactionally. It never resends provider-accepted email, never automatically retries a timeout/5xx/expired send lease, and never sends to billing contacts. A changed contact, resolved request or excluded synthetic request blocks queued recovery. Historical failure records without an explicit rate-limit classification are review-only. Provider acceptance is not proof of inbox receipt.

Review closure records an audit entry without marking delivery successful. The retry decision also creates an audit entry; the source record retains attempts, result, classification and revision. No invoice, verification-link, quote, job status or push retries have been added in this increment.

## Demo validation (before production)
1. Deploy to demo, reset the demo data with authorization, and sign in as demo administrator.
2. Incoming requests → Delivery issues should show two fictional issues: exhausted customer rate-limit on DemoLeadRequest00001 (management accepted) and uncertain customer delivery on DemoLeadRequest00002. The excluded synthetic DemoLeadRequest00003 is absent.
3. Retry the first customer notification once after confirmation. Its state becomes Simulated (demo only) and management stays Provider accepted. Check the Simulated sends log for one fictional customer recipient; real outbound delivery is impossible in demo.
4. The uncertain issue offers Close without resend, not retry. Confirm review closure and verify no additional simulated send.
5. Verify client, technician and assistant cannot execute recovery; staff may see existing intake delivery status. No test record is eligible, no lead counts change, and no new job or invoice is created.
6. Validate PR checks, then approve production separately. Do not deliberately fail the live provider or resend genuine customer notifications for QA.
