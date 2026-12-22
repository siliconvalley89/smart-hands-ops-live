# SV Smart Aide authentication email branding

## Safe rollout

Firebase continues to generate and validate all verification and recovery action codes. Existing account passwords, role claims, verification state, and job notification templates are unchanged. A missing branding setting retains the previous initial-account email and native Firebase resend. Password reset always uses Firebase's native service; no unauthenticated custom recovery endpoint is introduced. After an uncertain custom resend, the user can explicitly choose the standard Firebase verification email.

## 1. Dedicated EmailJS verification template

Create a NEW template (do not replace the job status or invoice template).
Use the existing approved SVSH sender/service and these template settings:

- To: `{{to_email}}`
- From name: Silicon Valley Smart Hands
- Reply-To: support@siliconvalleysmarthands.com
- Subject: Verify your email — SV Smart Aide
- HTML: use `docs/email-templates/verify-email.html` as the content.
- The action URL comes exclusively from Firebase Admin SDK. Never copy a real one-time code into the template or a test fixture. Use a harmless dummy URL for a provider preview.

Test the template preview using a dummy action URL before configuring production.

In the **smart-hands-live** Firebase project, via the Firebase Console (not client app), create the document `systemMetadata/authEmailBranding` with a string field `verificationTemplateId` containing the actual dedicated EmailJS template ID. Firestore rules already prohibit client writes to systemMetadata. Do not use an existing job or invoice template ID. The non-secret template identifier is read server-side; remove the field to revert to the existing safe delivery paths. No code change is needed to turn the configured template on or off.

## 2. Native Firebase fallback and password reset

In **smart-hands-live**, open Authentication > Templates. Leave the existing Firebase action URL and domains unchanged.
- Email address verification: sender name Silicon Valley Smart Hands; subject Verify your email — SV Smart Aide. Firebase constrains the body of this built-in template. Update the authentication app's public-facing name where available so the built-in project-name placeholder is recognizable.
- Password reset: sender name Silicon Valley Smart Hands; subject Reset your password — SV Smart Aide; use the body in `docs/email-templates/reset-password.txt`. Keep the Firebase `%LINK%` placeholder. This uses Firebase's existing account recovery controls.
- Email address change (if enabled): sender name Silicon Valley Smart Hands; subject Email address changed — SV Smart Aide. Keep Firebase-generated message and action links; no new flow is enabled.

Never place a real verification or reset URL in a dashboard preview, GitHub issue, log, screenshot, or test. Do not change authorized domains or email/password sign-in settings just to modify branding.

## 3. Deployment and acceptance

Deploy from main with the existing protected workflow, target all (functions and hosting). Register the dedicated template only after it has been reviewed. Confirm using a controlled test account: newly created account gets branded verification, resend works, already verified accounts bypass verification, standard fallback works, and password reset completes via native Firebase. Verify demo does not send real authentication email. Remove the test account after review.

This PR does not itself change the provider dashboard, application name, Firebase Authentication templates, or any legal disclosure.
