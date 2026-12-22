# Operational EmailJS branding

This is separate from Firebase Authentication branding. Keep the existing verified-email template, native password reset, domains, security controls, public/private keys, service and recipients unchanged. Keep Account > Security > API access **Server-side**. The application does not require or accept EmailJS credentials in Firestore. Do not add new legal/disclaimer language.

## Stage 1 — create three new templates (do not overwrite existing templates)

For each one use the existing Gmail service. Use `{{to_email}}` for To, no BCC/CC, uncheck the default sender address and select the listed already-authorized Gmail Send-as alias. Set From Name and Reply-To as listed. Test only with synthetic data and a mailbox you control. Template HTML below uses escaped variables and conditional sections as documented by EmailJS (https://www.emailjs.com/docs/user-guide/dynamic-variables-templates/). Never use triple-brace raw HTML for these variables.

### A. Website customer acknowledgment

- Name: SVSH — Website request received
- Subject: Service request received — Silicon Valley Smart Hands
- From: info@siliconvalleysmarthands.com
- From Name: Silicon Valley Smart Hands
- Reply-To: info@siliconvalleysmarthands.com
- To: `{{to_email}}`
- HTML:

```html
<!doctype html>
<html lang="en">
<body style="margin:0;background:#f4f7f9;font-family:Arial,sans-serif;color:#172b3a">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px">
<tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border-radius:12px;padding:32px">
<tr><td style="color:#0f766e;font-size:14px;font-weight:bold">Silicon Valley Smart Hands</td></tr>
<tr><td><h1 style="font-size:24px;margin:24px 0 16px">Service request received</h1>
<p>Hello,</p>
<p style="white-space:pre-wrap;overflow-wrap:anywhere">{{status_message}}</p>
{{#job_id}}<p style="font-size:14px"><strong>Reference:</strong> {{job_id}}</p>{{/job_id}}
<p>Our team will review your request and confirm next steps.</p>
<p style="border-top:1px solid #e4e9ed;padding-top:16px;font-size:13px;color:#465a68"><strong>Silicon Valley Smart Hands LLC</strong><br>Service Requests · info@siliconvalleysmarthands.com</p>
</td></tr></table></td></tr></table></body></html>
```

The message remains the existing live acknowledgment text; the new template does not add or change its approval/pricing language. The reference identifies an intake, not a job. No unverified location, service scope, contact identity or technician information is included.

### B. Website management alert

- Name: SVSH — Incoming website request
- Subject: New website request — SV Smart Aide
- From: dispatch@siliconvalleysmarthands.com
- From Name: SV Smart Aide Dispatch
- Reply-To: dispatch@siliconvalleysmarthands.com
- To: `{{to_email}}` (production backend supplies info@siliconvalleysmarthands.com, unchanged)
- HTML:

```html
<!doctype html>
<html lang="en">
<body style="margin:0;background:#f4f7f9;font-family:Arial,sans-serif;color:#172b3a">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px">
<tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border-radius:12px;padding:32px">
<tr><td style="color:#0f766e;font-size:14px;font-weight:bold">Silicon Valley Smart Hands</td></tr>
<tr><td><h1 style="font-size:24px;margin:24px 0 16px">New website request</h1>
<p style="white-space:pre-wrap;overflow-wrap:anywhere">{{status_message}}</p>
{{#job_id}}<p style="font-size:14px"><strong>Reference:</strong> {{job_id}}</p>{{/job_id}}
<p style="margin:24px 0"><a href="https://smart-hands-live.web.app/" style="background:#0f766e;color:white;display:inline-block;padding:14px 22px;border-radius:6px;text-decoration:none;font-weight:bold">Open SV Smart Aide</a></p>
<p style="border-top:1px solid #e4e9ed;padding-top:16px;font-size:13px;color:#465a68"><strong>Silicon Valley Smart Hands LLC</strong><br>Dispatch · dispatch@siliconvalleysmarthands.com</p>
</td></tr></table></td></tr></table></body></html>
```

### C. Billing reminders and admin receivables digest

- Name: SVSH — Billing notifications
- Subject: `{{job_status}} — Silicon Valley Smart Hands`
- From: billing@siliconvalleysmarthands.com
- From Name: Silicon Valley Smart Hands Billing
- Reply-To: billing@siliconvalleysmarthands.com
- To: `{{to_email}}`
- HTML:

```html
<!doctype html>
<html lang="en">
<body style="margin:0;background:#f4f7f9;font-family:Arial,sans-serif;color:#172b3a">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px">
<tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border-radius:12px;padding:32px">
<tr><td style="color:#0f766e;font-size:14px;font-weight:bold">Silicon Valley Smart Hands</td></tr>
<tr><td><h1 style="font-size:24px;margin:24px 0 16px">{{job_status}}</h1>
<p>Hello {{to_name}},</p>
<p style="white-space:pre-wrap;overflow-wrap:anywhere">{{status_message}}</p>
{{#job_id}}<p style="font-size:14px"><strong>Reference:</strong> {{job_id}}</p>{{/job_id}}
<p style="margin:24px 0"><a href="https://smart-hands-live.web.app/" style="background:#0f766e;color:white;display:inline-block;padding:14px 22px;border-radius:6px;text-decoration:none;font-weight:bold">Open SV Smart Aide</a></p>
<p style="border-top:1px solid #e4e9ed;padding-top:16px;font-size:13px;color:#465a68"><strong>Silicon Valley Smart Hands LLC</strong><br>Billing · billing@siliconvalleysmarthands.com</p>
</td></tr></table></td></tr></table></body></html>
```

Preview both Payment reminder (with job_id) and Receivables digest (empty job_id). Use fictional amounts and a two-line digest; verify that line breaks render. The scheduled reminder stages, amounts, recipients, reservation and duplicate safeguards are unchanged. No new billing job is triggered by this configuration.

## Stage 2 — activate after review and functions deployment

In the **smart-hands-live** project, add the server-managed Firestore document `systemMetadata/operationalEmailBranding`. Its three optional string fields are:

| Field | Value |
| --- | --- |
| customerTemplateId | Actual new template ID from A |
| managementTemplateId | Actual new template ID from B |
| billingTemplateId | Actual new template ID from C |

Do not enter the sample labels, existing authentication, status or invoice template IDs. The three dedicated IDs must be distinct. They are identifiers, not secrets. Existing Firestore rules restrict client writes to systemMetadata. If a setting is missing, malformed, matches the legacy status ID, or is duplicated among these three settings, that channel retains the current status template. If the config read fails, the current status template remains in use. Activate website fields first, then billing once the preview is satisfactory. The app never retries a potentially sent email through a different template based on a provider error.

## Stage 3 — existing job-status and invoice templates

Only after confirming Stage 2, back up the current HTML, subject, sender and settings in the EmailJS dashboard. Preview in a duplicate template first. When satisfied, update the existing templates in place without changing their IDs, routing or attachment/link settings. This avoids a new secret or deploy. No changes to the verification template are needed.

Job-status template (existing EMAILJS_STATUS_TEMPLATE_ID): To `{{to_email}}`; From dispatch@siliconvalleysmarthands.com; From Name SV Smart Aide Dispatch; Reply-To same; Subject `{{job_status}} — SV Smart Aide`. Preserve all existing parameters and legacy verification fallback text. Preview with empty optional fields and with a sample job.

```html
<!doctype html>
<html lang="en">
<body style="margin:0;background:#f4f7f9;font-family:Arial,sans-serif;color:#172b3a">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px">
<tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border-radius:12px;padding:32px">
<tr><td style="color:#0f766e;font-size:14px;font-weight:bold">Silicon Valley Smart Hands</td></tr>
<tr><td><h1 style="font-size:24px;margin:24px 0 16px">{{job_status}}</h1>
<p>Hello {{to_name}},</p>
<p style="white-space:pre-wrap;overflow-wrap:anywhere">{{status_message}}</p>
{{#job_task}}<p><strong>Service:</strong> {{job_task}}</p>{{/job_task}}
{{#job_location}}<p><strong>Location:</strong> {{job_location}}</p>{{/job_location}}
{{#tech_name}}<p><strong>Technician:</strong> {{tech_name}}</p>{{/tech_name}}
{{#job_id}}<p style="font-size:14px"><strong>Reference:</strong> {{job_id}}</p>{{/job_id}}
<p style="border-top:1px solid #e4e9ed;padding-top:16px;font-size:13px;color:#465a68"><strong>Silicon Valley Smart Hands LLC</strong><br>Dispatch · dispatch@siliconvalleysmarthands.com</p>
</td></tr></table></td></tr></table></body></html>
```

Invoice template (existing EMAILJS_INVOICE_TEMPLATE_ID): To `{{to_email}}`; From billing@siliconvalleysmarthands.com; From Name Silicon Valley Smart Hands Billing; Reply-To same; Subject `Invoice available — Silicon Valley Smart Hands`. Preserve any existing invoice-specific operational information after comparing the original template; the backend currently supplies to_email, to_name, job_id, amount_due and invoice_link. Do not add or remove payment terms or disclaimers.

```html
<!doctype html>
<html lang="en">
<body style="margin:0;background:#f4f7f9;font-family:Arial,sans-serif;color:#172b3a">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px">
<tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border-radius:12px;padding:32px">
<tr><td style="color:#0f766e;font-size:14px;font-weight:bold">Silicon Valley Smart Hands</td></tr>
<tr><td><h1 style="font-size:24px;margin:24px 0 16px">Your invoice is available</h1>
<p>Hello {{to_name}},</p>
<p>Your invoice is available in SV Smart Aide.</p>
<p><strong>Amount due:</strong> {{amount_due}}</p>
{{#job_id}}<p style="font-size:14px"><strong>Reference:</strong> {{job_id}}</p>{{/job_id}}
<p style="margin:24px 0"><a href="{{invoice_link}}" style="background:#0f766e;color:white;display:inline-block;padding:14px 22px;border-radius:6px;text-decoration:none;font-weight:bold">View invoice</a></p>
<p style="border-top:1px solid #e4e9ed;padding-top:16px;font-size:13px;color:#465a68"><strong>Silicon Valley Smart Hands LLC</strong><br>Billing · billing@siliconvalleysmarthands.com</p>
</td></tr></table></td></tr></table></body></html>
```

## Acceptance and rollback

- Verify the EmailJS provider preview sends from each intended alias and the visible From/Reply-To are correct. Do not change Gmail's account default sender or use a real customer's address for a preview.
- Submit one labeled QA-only public request. Confirm that both new templates appear in EmailJS history and Gmail, that the reference is correct, and that both delivery statuses are sent. Do not approve or dispatch the QA request.
- Confirm previews for job status, invoices, customer overdue reminder and admin digest without triggering real operational transactions. Use controlled test records if an end-to-end event is needed.
- Confirm verification continues to use the dedicated authentication template and password recovery remains native Firebase.
- If activation fails, remove only the corresponding field from operationalEmailBranding (no deploy needed), and restore any edited existing dashboard template from its backup. Failed or uncertain deliveries require review; do not automatically resend because duplicates may occur. Never downgrade the EmailJS API access mode.
