const { onDocumentCreated, onDocumentUpdated, onDocumentWritten } = require('firebase-functions/v2/firestore');
const { onRequest, onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { defineSecret } = require('firebase-functions/params');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { getStorage } = require('firebase-admin/storage');
const { getMessaging } = require('firebase-admin/messaging');
const crypto = require('crypto');
const { partStockAdjustments, stockChangeAlerts } = require('./stock');
const { reminderStageFor } = require('./reminders');
const { quoteTotalCents, quoteAcceptProblem, termsAcceptanceProblem, quoteTermsReceipt, buildQuoteJob } = require('./quote');
const { invoiceDueMillis, hasIssueTerms } = require('./invoiceTerms');
const Stripe = require('stripe');
const { checkoutAction, checkoutProblem, checkoutSessionParams, paymentFromCheckoutSession, demoPaymentRecord } = require('./stripe');
const { validateWebsiteIntake, canonicalIntake, splitIntakeBilling, consentRecord, requestedWindow, DELIVERY_CHANNELS, initialDelivery, deliveryDueAt, claimIntakeDelivery, completeDelivery, websiteDeliveryOutcome, websiteDeliveryRecipient, reviewIntakeDelivery } = require('./websiteIntake');
const { normalizeEmail } = require('./emails');
const { intakeExclusionDecision } = require('./leadPipeline');
const { parseBillingContact, parseDeliveryContact, parseContactProfile, readContactContext, notificationRecipients, invoiceIdentityMatches, effectiveBillingContext, effectiveDeliveryContext, snapshotForInvoice } = require('./companyContacts');
const { authTemplateId, canRequestVerification, nextVerificationWindow, verificationParams } = require('./authEmails');
const { operationalTemplates } = require('./operationalEmails');
const { RESPONSE_TIMER_REASONS, transitionResponseTimer } = require('./responseTimer');
const { parseCompany, canApprove, ownsRecord, findOrCreateCompany, companyFields, syncRecordCompany, syncClientRecords } = require('./companies');
const { REVERT_FIELDS, getTargetWindowMs, hasTechConflict, needsConflictCheck, toMillisValue } = require('./schedule');
const { FIELD_ROLES, parseStaffAccount } = require('./accounts');
const { FREQUENCIES, advanceOccurrence, dueOccurrences } = require('./contracts');
const { messagePushTarget, clientMessageRecipient, messagePushText } = require('./messages');
const { isLive, isDemo, currentProjectId, appUrl } = require('./environment');
const { createOutbound, emailSummary } = require('./outbound');
const { PERSONAS, PERSONA_UIDS, publicPersonaList } = require('./demo/personas');
const { parseDemoSignInRequest, codesMatch, lockoutStatus, stateAfterFailure, clientIpKey } = require('./demo/access');
const { resetDemoData, ensurePersonaReady } = require('./demo/reset');
const { RESET_DOC, writtenDuringReset } = require('./demo/resetWindow');

const WEBSITE_INTAKE_LIMIT = 10;
const WEBSITE_INTAKE_GLOBAL_LIMIT = 50;
const WEBSITE_INTAKE_WINDOW_MS = 60 * 60 * 1000;

function nextIntakeWindow(current, limit, now) {
  const windowOpen = current && now - current.windowStartMs < WEBSITE_INTAKE_WINDOW_MS;
  const count = windowOpen ? current.count : 0;
  if (count >= limit) return null;
  return { count: count + 1, windowStartMs: windowOpen ? current.windowStartMs : now };
}

// Cloud Functions appends the real client IP last; earlier entries are client-supplied and can be spoofed.
const websiteClientIp = (req) => String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',').pop().trim();

const websiteIntakeAllowed = (db, req) => {
  const clientIp = websiteClientIp(req);
  const ipRef = db.collection('websiteIntakeLimits').doc(crypto.createHash('sha256').update(clientIp).digest('hex'));
  const globalRef = db.collection('websiteIntakeLimits').doc('global');
  return db.runTransaction(async (tx) => {
    const [ipSnap, globalSnap] = await Promise.all([tx.get(ipRef), tx.get(globalRef)]);
    const now = Date.now();
    const ip = nextIntakeWindow(ipSnap.data(), WEBSITE_INTAKE_LIMIT, now);
    const global = nextIntakeWindow(globalSnap.data(), WEBSITE_INTAKE_GLOBAL_LIMIT, now);
    if (!ip || !global) return false;
    tx.set(ipRef, ip);
    tx.set(globalRef, global);
    return true;
  });
};

const turnstileVerified = async (token, req, expectedAction) => {
  if (typeof token !== 'string' || !token) return false;
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({
      secret: turnstileSecretKey.value().trim(),
      response: token,
      remoteip: websiteClientIp(req),
    }),
  });
  const result = await response.json();
  if (result.success !== true) console.warn('Website intake Turnstile rejected', result['error-codes']);
  return result.success === true && (!expectedAction ||
    (result.action === expectedAction && result.hostname === 'www.siliconvalleysmarthands.com'));
};

initializeApp();

// ── Outbound gateway ─────────────────────────────────────────────────────────
// Every email, push, payment and external request goes through `outbound`. Outside the
// production project nothing is sent; a demoOutbox entry is written instead and the app
// shows it as a "Demo Mode" toast to the recipients.
// recipientUids drives who sees the toast (and the demoOutbox read rule); recipients holds the
// name and address shown in the admin "Simulated sends" log, including addresses that have no
// app account (for example a client company's NOC mailbox).
async function recordDemoOutbox({ channel, summary, recipientUids, recipientEmails }) {
  const db = getFirestore();
  const recipients = new Map();
  const addUser = (userDoc) => {
    const user = userDoc.data() || {};
    recipients.set(userDoc.id, { uid: userDoc.id, name: user.displayName || '', email: user.email || '' });
  };
  const uidDocs = await Promise.all(recipientUids.map((uid) => db.collection('users').doc(uid).get()));
  uidDocs.forEach((userDoc) => (userDoc.exists ? addUser(userDoc) : recipients.set(userDoc.id, { uid: userDoc.id, name: '', email: '' })));
  for (const email of recipientEmails) {
    if ([...recipients.values()].some((recipient) => recipient.email === email)) continue;
    const snap = await db.collection('users').where('email', '==', email).limit(1).get();
    if (snap.empty) recipients.set(`email:${email}`, { uid: null, name: '', email });
    else addUser(snap.docs[0]);
  }
  const list = [...recipients.values()];
  await db.collection('demoOutbox').add({
    channel,
    summary,
    recipientUids: list.map((recipient) => recipient.uid).filter(Boolean),
    recipients: list.map(({ name, email }) => ({ name, email })),
    createdAt: FieldValue.serverTimestamp(),
  });
}

const outbound = createOutbound({ isLive: () => isLive(), recordSimulation: recordDemoOutbox });

// Demo project only: Firestore triggers skip their side effects (auto-assignment, notifications,
// stock sync, media counts, audit entries) for writes and deletes made while a demo reset runs,
// so the seeded dataset lands exactly as defined. Always false outside the demo project.
async function skipDuringDemoReset(event) {
  if (!isDemo()) return false;
  const lock = (await getFirestore().doc(RESET_DOC).get()).data();
  return writtenDuringReset(lock, event);
}

// Public access: every onRequest function sets invoker: 'public' explicitly, because the Firebase
// CLI re-applies Cloud Run public access on update only when the invoker is explicit. onCall
// ignores the option; the CLI makes callables public only when it first creates them. In both
// cases authorization happens in code (role checks, Stripe signatures, Turnstile, rejectUnlessLive).
// Production-only HTTP endpoints (public website hooks, Stripe webhook) answer 404 elsewhere.
// They stay exported everywhere so a deploy can never delete them from production by mistake.
function rejectUnlessLive(res) {
  if (isLive()) return false;
  res.status(404).json({ error: 'Not found' });
  return true;
}

// ── EmailJS secrets ───────────────────────────────────────────────────────────
// Set once via:
//   firebase functions:secrets:set EMAILJS_SERVICE_ID
//   firebase functions:secrets:set EMAILJS_STATUS_TEMPLATE_ID
//   firebase functions:secrets:set EMAILJS_PUBLIC_KEY
//   firebase functions:secrets:set EMAILJS_PRIVATE_KEY
const emailjsServiceId  = defineSecret('EMAILJS_SERVICE_ID');
const emailjsTemplateId = defineSecret('EMAILJS_STATUS_TEMPLATE_ID');
const emailjsPublicKey  = defineSecret('EMAILJS_PUBLIC_KEY');
const emailjsPrivateKey = defineSecret('EMAILJS_PRIVATE_KEY');
const emailjsInvoiceTemplateId = defineSecret('EMAILJS_INVOICE_TEMPLATE_ID');
// Stripe: firebase functions:secrets:set STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET
const stripeSecretKey = defineSecret('STRIPE_SECRET_KEY');
const stripeWebhookSecret = defineSecret('STRIPE_WEBHOOK_SECRET');
const turnstileSecretKey = defineSecret('TURNSTILE_SECRET_KEY');
const googlePlacesApiKey = defineSecret('GOOGLE_PLACES_API_KEY');
const googlePlaceId = defineSecret('GOOGLE_PLACE_ID');
const GOOGLE_CACHE_MS = 6 * 60 * 60 * 1000;
let googleReviewsCache = { at: 0, data: null };

/**
 * Looks up the assigned tech's FCM token and sends a push notification
 * with the full dispatch payload: task, serial number, site location, details.
 */
async function sendDispatchNotification(jobId, job) {
  if (!job.assignedTechEmail) return;

  const targets = await getPushTargets(
    getFirestore().collection('users').where('email', '==', job.assignedTechEmail).limit(1)
  );

  if (!targets.length) {
    console.log(`No FCM token stored for tech: ${job.assignedTechEmail}`);
    return;
  }

  const title = `Dispatch: ${job.task || 'New Job'}`;
  const bodyParts = [job.location || 'See app for site location'];
  if (job.serialNumber) bodyParts.push(`S/N: ${job.serialNumber}`);
  const body = bodyParts.join('  |  ');

  const message = {
    notification: { title, body },
    // data fields are all strings — available even when app is in background
    data: {
      jobId: String(jobId),
      task: String(job.task || ''),
      location: String(job.location || ''),
      serialNumber: String(job.serialNumber || ''),
      details: String(job.details || ''),
      client: String(job.client || ''),
      clientPhone: String(job.clientPhone || ''),
    },
    webpush: {
      notification: {
        title,
        body,
        requireInteraction: true,
        tag: `job-${jobId}`,
      },
      fcmOptions: { link: '/' },
    },
  };

  try {
    const { simulated, result: response } = await outbound.send(
      'push',
      { summary: `Push to technician: ${title}`, recipientUids: targets.map((t) => t.ref.id) },
      () => getMessaging().sendEachForMulticast({ ...message, tokens: targets.map((t) => t.token) }),
    );
    if (simulated) return;
    await pruneInvalidTokens(targets, response.responses);
    console.log('FCM dispatch notification sent to', response.successCount, 'device(s)');
  } catch (err) {
    console.error('FCM send failed:', err.code, err.message);
  }
}

async function sendEmailJs(serviceId, templateId, publicKey, privateKey, templateParams) {
  await outbound.send(
    'email',
    { summary: emailSummary(templateParams), recipientEmails: [templateParams.to_email] },
    async () => {
      const response = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service_id:   serviceId,
          template_id:  templateId,
          user_id:      publicKey,
          accessToken:  privateKey,
          template_params: templateParams,
        }),
      });
      if (!response.ok) throw new Error(`EmailJS ${response.status}: ${await response.text()}`);
    },
  );
}

// Non-secret template identifier in server-managed production configuration.
// A missing or temporarily unavailable setting preserves the existing delivery paths.
async function configuredAuthTemplate() {
  if (!isLive()) return '';
  const snap = await getFirestore().doc('systemMetadata/authEmailBranding').get().catch(() => null);
  return authTemplateId(snap?.get('verificationTemplateId'));
}

// Non-secret, server-managed template selection. No configuration means no behavior change.
async function configuredOperationalTemplates(db, fallback) {
  if (!isLive()) return operationalTemplates(null, fallback);
  const snap = await db.doc('systemMetadata/operationalEmailBranding').get().catch(() => null);
  return operationalTemplates(snap?.data(), fallback);
}

// A configured company may have multiple operational contacts; send each separately
// (no exposed distribution list). Financial delivery has a single verified destination.
async function sendRoutedEmail(record, category, serviceId, templateId, publicKey, privateKey, params) {
  const db = getFirestore();
  const collection = category === 'commercial' ? 'quotes' : 'jobs';
  const current = (await db.collection(collection).doc(params.job_id).get()).data();
  // Out-of-order triggers must not send details belonging to a previous company
  // after an administrator has reassociated the underlying job or quote.
  if (!current || current.isTestData === true || current.clientEmail !== record.clientEmail ||
      (record.companyId && current.companyId !== record.companyId)) return;
  const context = await readContactContext(db, current);
  const recipients = notificationRecipients(context, category, { allowLegacyCompany: !isLive() });
  if (!recipients.length) throw new Error('No verified ' + category + ' contact; review company contacts.');
  const outcomes = await Promise.allSettled(recipients.map(email =>
    sendEmailJs(serviceId, templateId, publicKey, privateKey, {
      ...params, to_email: email,
      // A job requested by an engineer may also notify the director.
      // Use the verified company greeting instead of the other person's name.
      to_name: context.companyId ? context.companyName || 'Client team' : params.to_name,
    })));
  if (outcomes.some(result => result.status === 'rejected')) throw new Error('One or more notification deliveries failed.');
}

// Sends a status-change email to the client via EmailJS REST API.
// Only fires for the statuses that are meaningful to the client.
async function sendClientStatusEmail(serviceId, templateId, publicKey, privateKey, jobId, job, newStatus) {
  if (job.isTestData === true) return;

  const statusMessages = {
    'Assigned':          `${job.assignedTechName || 'A technician'} has been assigned to your request.`,
    'Dispatched':        `${job.assignedTechName || 'A technician'} has been assigned to your request.`,
    'En Route':          `${job.assignedTechName || 'Your technician'} is on the way to your location.`,
    'On Site':           `${job.assignedTechName || 'Your technician'} has arrived on site and work is underway.`,
    'Ready for Signoff': 'Your technician has completed the work. Please log in to review and sign off.',
    'Completed':         'Your service request has been completed. Thank you for choosing Silicon Valley Smart Hands LLC.',
  };

  const statusMessage = statusMessages[newStatus];
  if (!statusMessage) return;

  try {
    await sendRoutedEmail(job, 'operational', serviceId, templateId, publicKey, privateKey, {
      to_name:        job.client || 'Valued Customer',
      job_status:     newStatus,
      job_task:       job.task || '',
      job_location:   job.location || '',
      tech_name:      job.assignedTechName || '',
      status_message: statusMessage,
      job_id:         jobId,
    });
    console.log(`Status email sent for job ${jobId} — status: ${newStatus}`);
  } catch (err) {
    console.error('EmailJS send failed:', err.message);
  }
}

// Fires when a new job document is created (auto-dispatch or admin creation)
exports.notifyTechOnJobCreated = onDocumentCreated('jobs/{jobId}', async (event) => {
  if (await skipDuringDemoReset(event)) return null;
  if (event.data.data().isTestData === true) return null;
  await sendDispatchNotification(event.params.jobId, event.data.data());
  return null;
});

// Fires when an existing job is updated — notifies tech only when assignedTechEmail changes
exports.notifyTechOnJobAssigned = onDocumentUpdated('jobs/{jobId}', async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();

  if (after.isTestData === true || !after.assignedTechEmail) return null;
  if (before.assignedTechEmail === after.assignedTechEmail) return null;

  await sendDispatchNotification(event.params.jobId, after);
  return null;
});

// Fires when a job's start time changes for the tech already on it; reassignment is covered by notifyTechOnJobAssigned
exports.notifyTechOnJobRescheduled = onDocumentUpdated('jobs/{jobId}', async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();

  if (after.isTestData === true || !after.assignedTechEmail || before.assignedTechEmail !== after.assignedTechEmail) return null;
  const newStart = toMillisValue(after.scheduledFor);
  if (newStart == null || toMillisValue(before.scheduledFor) === newStart) return null;

  const when = new Date(newStart).toLocaleString('en-US', {
    timeZone: 'America/Los_Angeles',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  const targets = await getPushTargets(
    getFirestore().collection('users').where('email', '==', after.assignedTechEmail).limit(1)
  );
  await sendJobPush(targets, event.params.jobId, {
    title: `Rescheduled: ${after.task || 'Job'}`,
    body: `New time: ${when} at ${after.location || 'site'}`,
    tag: `reschedule-${event.params.jobId}`,
  });
  return null;
});
const STAFF_ROLES = ['admin', 'adminAssistant', 'seniorConsultant'];

const INVALID_TOKEN_CODES = new Set([
  'messaging/invalid-registration-token',
  'messaging/registration-token-not-registered',
]);

async function getPushTargets(query) {
  const snapshot = await query.get();
  // Simulated pushes go to every matching user; demo users never register device tokens.
  if (!isLive()) return snapshot.docs.map((doc) => ({ ref: doc.ref, token: null, field: null }));
  const seen = new Set();
  const targets = [];
  for (const doc of snapshot.docs) {
    const data = doc.data();
    const entries = [
      ...(data.fcmTokens || []).map((token) => ({ token, field: 'fcmTokens' })),
      ...(data.fcmToken ? [{ token: data.fcmToken, field: 'fcmToken' }] : []),
    ];
    for (const entry of entries) {
      if (seen.has(entry.token)) continue;
      seen.add(entry.token);
      targets.push({ ref: doc.ref, ...entry });
    }
  }
  return targets;
}

async function pruneInvalidTokens(targets, responses) {
  await Promise.all(responses.map((response, index) => {
    if (response.success || !INVALID_TOKEN_CODES.has(response.error?.code)) return null;
    const { ref, token, field } = targets[index];
    const update = field === 'fcmTokens'
      ? { fcmTokens: FieldValue.arrayRemove(token) }
      : { fcmToken: FieldValue.delete() };
    return ref.update(update);
  }));
}

async function sendJobPush(targets, jobId, { title, body, tag }) {
  if (!targets.length) return;
  const { simulated, result: response } = await outbound.send(
    'push',
    { summary: `Push: ${title}`, recipientUids: targets.map((t) => t.ref.id) },
    () => getMessaging().sendEachForMulticast({
      tokens: targets.map((t) => t.token),
      notification: { title, body },
      data: { jobId: String(jobId) },
      webpush: {
        notification: { title, body, requireInteraction: true, tag },
        fcmOptions: { link: '/' },
      },
    }),
  );
  if (simulated) return;
  response.responses.forEach((r) => {
    if (!r.success) console.error('FCM send failed:', r.error?.code, r.error?.message);
  });
  await pruneInvalidTokens(targets, response.responses);
}

async function notifyAdmins(jobId, alert) {
  const targets = await getPushTargets(getFirestore().collection('users').where('role', 'in', ['admin', 'adminAssistant']));
  await sendJobPush(targets, jobId, alert);
}

async function refreshJobMediaCounts(jobId) {
  const jobRef = getFirestore().collection('jobs').doc(jobId);
  const [jobSnap, photosSnap, filesSnap] = await Promise.all([
    jobRef.get(),
    jobRef.collection('photos').get(),
    jobRef.collection('files').get(),
  ]);
  if (!jobSnap.exists) return;
  const photoDocs = photosSnap.docs.map((d) => d.data());
  const photoCounts = {};
  for (const type of ['before', 'after']) {
    photoCounts[type] = new Set(photoDocs.filter((p) => p.type === type).map((p) => p.url)).size;
  }
  photoCounts.files = new Set(filesSnap.docs.map((d) => d.get('path') || d.get('url') || d.id)).size;
  await jobRef.update({ photoCounts });
}

// Admins hear about requests from clients, assistants, and the website; admin-created jobs are excluded
exports.notifyAdminsOnNewRequest = onDocumentCreated('jobs/{jobId}', async (event) => {
  if (await skipDuringDemoReset(event)) return null;
  const job = event.data.data();
  if (job.createdByRole === 'admin' || job.isTestData === true) return null;
  await notifyAdmins(event.params.jobId, {
    title: `New job request: ${job.task || 'Service'}`,
    body: [job.client, job.location].filter(Boolean).join('  |  ') || 'Open the app for details',
    tag: `request-${event.params.jobId}`,
  });
  return null;
});

// Admins hear when a technician checks in or out, requests sign-off, or adds photos or files
exports.notifyAdminsOnTechActivity = onDocumentUpdated('jobs/{jobId}', async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();
  const jobId = event.params.jobId;
  const who = after.assignedTechName || 'A technician';
  const site = after.location || after.client || 'a job';
  const alerts = [];

  if (!before.checkInAt && after.checkInAt) {
    alerts.push({ title: 'Technician checked in', body: `${who} checked in at ${site}`, tag: `checkin-${jobId}` });
  }
  if (!before.checkOutAt && after.checkOutAt) {
    alerts.push({ title: 'Technician checked out', body: `${who} checked out from ${site}`, tag: `checkout-${jobId}` });
  }
  if (before.status !== 'Ready for Signoff' && after.status === 'Ready for Signoff') {
    alerts.push({ title: 'Sign-off requested', body: `${who} requested sign-off for ${site}`, tag: `signoff-${jobId}` });
  }

  for (const alert of alerts) await notifyAdmins(jobId, alert);
  return null;
});

async function jobAlertContext(jobId) {
  const job = (await getFirestore().collection('jobs').doc(jobId).get()).data() || {};
  return {
    who: job.assignedTechName || 'A technician',
    site: job.location || job.client || 'a job',
  };
}

exports.refreshPhotoCountsOnPhotoWrite = onDocumentWritten('jobs/{jobId}/photos/{photoId}', async (event) => {
  if (await skipDuringDemoReset(event)) return null;
  await refreshJobMediaCounts(event.params.jobId);
  return null;
});

exports.refreshPhotoCountsOnFileWrite = onDocumentWritten('jobs/{jobId}/files/{fileId}', async (event) => {
  if (await skipDuringDemoReset(event)) return null;
  await refreshJobMediaCounts(event.params.jobId);
  return null;
});

exports.syncPartStockOnConsumableWrite = onDocumentWritten('jobs/{jobId}/consumables/{itemId}', async (event) => {
  if (await skipDuringDemoReset(event)) return null;
  const adjustments = partStockAdjustments(event.data?.before?.data(), event.data?.after?.data());
  const partIds = Object.keys(adjustments);
  if (!partIds.length) return null;
  const db = getFirestore();
  const markerRef = db.collection('stockEvents').doc(event.id);
  const changes = await db.runTransaction(async (tx) => {
    if ((await tx.get(markerRef)).exists) return [];
    const partRefs = partIds.map((partId) => db.collection('parts').doc(partId));
    const partSnaps = await Promise.all(partRefs.map((ref) => tx.get(ref)));
    const applied = [];
    partSnaps.forEach((snap, index) => {
      if (!snap.exists) return;
      const partId = partIds[index];
      const delta = adjustments[partId];
      const data = snap.data();
      const before = Number(data.onHand) || 0;
      tx.update(partRefs[index], { onHand: FieldValue.increment(delta) });
      applied.push({ partId, name: data.name, delta, before, after: before + delta, reorderPoint: Number(data.reorderPoint) || 0 });
    });
    tx.set(markerRef, { createdAt: new Date() });
    return applied;
  });
  const alerts = stockChangeAlerts(changes, event.params.jobId);
  if (!alerts.length) return null;
  const targets = await getPushTargets(db.collection('users').where('role', 'in', ['admin', 'adminAssistant']));
  for (const alert of alerts) {
    await sendJobPush(targets, event.params.jobId, alert);
  }
  return null;
});

exports.notifyAdminsOnPhotoAdded = onDocumentCreated('jobs/{jobId}/photos/{photoId}', async (event) => {
  if (await skipDuringDemoReset(event)) return null;
  const jobId = event.params.jobId;
  const { who, site } = await jobAlertContext(jobId);
  await notifyAdmins(jobId, { title: 'Photo uploaded', body: `${who} added a photo at ${site}`, tag: `photos-${jobId}` });
  return null;
});

exports.notifyAdminsOnFileAdded = onDocumentCreated('jobs/{jobId}/files/{fileId}', async (event) => {
  if (await skipDuringDemoReset(event)) return null;
  const jobId = event.params.jobId;
  const file = event.data.data();
  const job = (await getFirestore().collection('jobs').doc(jobId).get()).data();
  if (!job) return null;
  const alert = { title: 'Job document uploaded', body: 'A new document is available in your job. Open SV Smart Aide to view it.', tag: `files-${jobId}` };
  await addAuditEntry({ entityType: 'file', jobId, action: 'fileUploaded', details: { name: file.name, size: file.size, role: file.uploaderRole || '' } }, file.uploadedBy);
  await notifyAdmins(jobId, alert);
  if (job.assignedTechEmail && job.assignedTechEmail !== file.uploadedBy && job.billingMigrated === true) {
    const targets = await getPushTargets(getFirestore().collection('users').where('email', '==', job.assignedTechEmail).limit(1));
    await sendJobPush(targets, jobId, alert);
  }
  return null;
});

exports.deleteJobAttachment = onCall(async (request) => {
  if (request.auth?.token?.role !== 'admin') throw new HttpsError('permission-denied', 'Only admins can remove uploaded documents.');
  const { jobId, fileId } = request.data || {};
  if (typeof jobId !== 'string' || !jobId || jobId.includes('/') ||
      typeof fileId !== 'string' || !/^[A-Za-z0-9]{20}$/.test(fileId)) throw new HttpsError('invalid-argument', 'Invalid document.');
  const fileRef = getFirestore().collection('jobs').doc(jobId).collection('files').doc(fileId);
  const file = (await fileRef.get()).data();
  if (!file) throw new HttpsError('not-found', 'Document not found.');
  if (typeof file.uploaderUid !== 'string' || !file.uploaderUid || file.uploaderUid.includes('/') ||
      file.path !== `jobs/${jobId}/attachments/${file.uploaderUid}/${fileId}`) throw new HttpsError('failed-precondition', 'Invalid document path.');
  await getStorage().bucket().file(file.path).delete({ ignoreNotFound: true });
  await fileRef.delete();
  await addAuditEntry({ entityType: 'file', jobId, action: 'fileDeleted', details: { name: file.name, uploadedBy: file.uploadedBy } }, request.auth.token.email);
  return { deleted: true };
});

exports.notifyOnClientMessageCreated = onDocumentCreated(
  { document: 'jobs/{jobId}/clientMessages/{messageId}' },
  async (event) => {
    if (await skipDuringDemoReset(event)) return null;
    const jobId = event.params.jobId;
    const message = event.data.data();
    const db = getFirestore();
    const jobRef = db.collection('jobs').doc(jobId);
    const jobSnap = await jobRef.get();
    if (!jobSnap.exists) return null;
    const job = jobSnap.data();

    await jobRef.update({ lastClientMessageAt: message.createdAt || FieldValue.serverTimestamp(), lastClientMessageBy: message.authorEmail || null });

    const recipient = clientMessageRecipient(message, job);
    if (!recipient) return null;
    const users = db.collection('users');
    const query = recipient.companyId
      ? users.where('companyId', '==', recipient.companyId).where('role', '==', 'client')
      : recipient.email
        ? users.where('email', '==', recipient.email).limit(1)
        : users.where('role', 'in', recipient.roles);
    const targets = await getPushTargets(query);
    await sendJobPush(targets, jobId, { ...messagePushText(message, job), tag: `client-message-${jobId}` });
    return null;
  },
);

exports.notifyOnJobMessageCreated = onDocumentCreated('jobs/{jobId}/messages/{messageId}', async (event) => {
  if (await skipDuringDemoReset(event)) return null;
  const jobId = event.params.jobId;
  const message = event.data.data();
  const db = getFirestore();
  const jobRef = db.collection('jobs').doc(jobId);
  const jobSnap = await jobRef.get();
  if (!jobSnap.exists) return null;
  const job = jobSnap.data();

  await jobRef.update({ lastMessageAt: message.createdAt || FieldValue.serverTimestamp(), lastMessageBy: message.authorEmail || null });

  const target = messagePushTarget(message, job);
  if (!target) return null;
  const query = target.email
    ? db.collection('users').where('email', '==', target.email).limit(1)
    : db.collection('users').where('role', 'in', target.roles);
  const targets = await getPushTargets(query);
  await sendJobPush(targets, jobId, { ...messagePushText(message, job), tag: `message-${jobId}` });
  return null;
});

// Technicians hear about status changes made by staff; their own changes are excluded
exports.notifyTechOnStaffStatusChange = onDocumentUpdated('jobs/{jobId}', async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();
  if (!after.status || before.status === after.status) return null;
  if (before.assignedTechEmail !== after.assignedTechEmail) return null;
  if (!after.assignedTechEmail || !STAFF_ROLES.includes(after.statusUpdatedByRole)) return null;

  const targets = await getPushTargets(
    getFirestore().collection('users').where('email', '==', after.assignedTechEmail).limit(1)
  );
  await sendJobPush(targets, event.params.jobId, {
    title: `Job update: ${after.status}`,
    body: `${after.task || 'Your job'} at ${after.location || 'site'} is now ${after.status}`,
    tag: `status-${event.params.jobId}`,
  });
  return null;
});
// A technician is busy only while en route or on site; future scheduled/assigned jobs do not make them busy.
const ACTIVE_FIELD_STATUSES = ['En Route', 'On Site'];

async function syncTechAvailability(email) {
  if (!email) return;
  const db = getFirestore();
  const techSnap = await db.collection('technicians').where('email', '==', email).limit(1).get();
  if (techSnap.empty) return;
  const jobsSnap = await db.collection('jobs')
    .where('assignedTechEmail', '==', email)
    .where('status', 'in', ACTIVE_FIELD_STATUSES)
    .get();
  const busy = jobsSnap.docs.some((d) => {
    const j = d.data();
    return j.isTestData !== true && ACTIVE_FIELD_STATUSES.includes(j.status) && !j.checkOutAt;
  });
  await techSnap.docs[0].ref.update(busy ? { status: 'busy', lastAssignedAt: new Date() } : { status: 'available' });
}

// Fires on job creation — recomputes the assigned technician's availability
exports.manageTechStatusOnJobCreated = onDocumentCreated('jobs/{jobId}', async (event) => {
  if (await skipDuringDemoReset(event)) return null;
  const job = event.data.data();
  await syncTechAvailability(job.assignedTechEmail);
  return null;
});

// ── Auto-assign: nearest technician with no overlapping job ──────────────────
const APP_CREATOR_ROLES = ['client', 'adminAssistant', 'admin'];

function distanceMiles(lat1, lon1, lat2, lon2) {
  const toRad = (value) => (value * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 3958.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

exports.assignTechOnJobCreate = onDocumentCreated('jobs/{jobId}', async (event) => {
  if (await skipDuringDemoReset(event)) return null;
  const job = event.data.data();
  if (job.isTestData === true || !APP_CREATOR_ROLES.includes(job.createdByRole)) return null;
  if (job.status !== 'Pending' || job.assignedTechEmail) return null;
  if (typeof job.lat !== 'number' || typeof job.lng !== 'number') return null;

  const db = getFirestore();
  const jobId = event.params.jobId;
  const now = Date.now();
  const target = { id: jobId, ...job };
  const [techsSnap, openJobs] = await Promise.all([
    db.collection('technicians').get(),
    openJobsNearWindow(db, getTargetWindowMs(target, now)),
  ]);

  let nearest = null;
  for (const techDoc of techsSnap.docs) {
    const tech = techDoc.data();
    if (!tech.email || typeof tech.lat !== 'number' || typeof tech.lng !== 'number') continue;
    if (hasTechConflict(target, tech.email, openJobs, now)) continue;
    const miles = distanceMiles(job.lat, job.lng, tech.lat, tech.lng);
    if (!nearest || miles < nearest.miles) nearest = { name: tech.name || '', email: tech.email, miles };
  }
  if (!nearest) return null;

  const ref = db.collection('jobs').doc(jobId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const current = snap.data();
    if (current.status !== 'Pending' || current.assignedTechEmail) return;
    tx.update(ref, {
      status: 'Assigned',
      statusUpdatedByRole: 'system',
      assignedTechName: nearest.name,
      assignedTechEmail: nearest.email,
      assignedTechDistanceMiles: nearest.miles,
      assignedTechDistanceKm: null,
    });
  });
  return null;
});

// Open jobs that could overlap a window: scheduled up to a day before it or later, or already underway
const SCHEDULE_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const UNDERWAY_STATUSES = ['En Route', 'On Site'];

async function openJobsNearWindow(db, span, techEmail = null) {
  const scope = (query) => (techEmail ? query.where('assignedTechEmail', '==', techEmail) : query);
  const jobs = db.collection('jobs');
  const [scheduledSnap, underwaySnap] = await Promise.all([
    scope(jobs)
      .where('scheduledFor', '>=', new Date(span.start - SCHEDULE_LOOKBACK_MS))
      .where('scheduledFor', '<=', new Date(span.end))
      .get(),
    scope(jobs).where('status', 'in', UNDERWAY_STATUSES).get(),
  ]);
  const byId = new Map();
  for (const docItem of [...scheduledSnap.docs, ...underwaySnap.docs]) {
    const job = docItem.data();
    if (job.status !== 'Completed') byId.set(docItem.id, { id: docItem.id, ...job });
  }
  return [...byId.values()];
}

// Undoes a schedule or technician change that double-books someone, since rules cannot query other jobs
exports.revertConflictingScheduleChanges = onDocumentUpdated('jobs/{jobId}', async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();
  if (!needsConflictCheck(before, after)) return null;
  const jobId = event.params.jobId;

  const now = Date.now();
  const target = { id: jobId, ...after };
  const openJobs = await openJobsNearWindow(getFirestore(), getTargetWindowMs(target, now), after.assignedTechEmail);
  if (!hasTechConflict(target, after.assignedTechEmail, openJobs, now)) return null;

  const reverted = await getFirestore().runTransaction(async (tx) => {
    const latest = (await tx.get(event.data.after.ref)).data();
    if (!latest || REVERT_FIELDS.some((field) => JSON.stringify(latest[field]) !== JSON.stringify(after[field]))) return false;
    const revert = { conflictRevertedAt: FieldValue.serverTimestamp() };
    // Do not roll back unrelated status changes for an edit to a live job.
    const fields = ['En Route', 'On Site', 'Ready for Signoff'].includes(after.status) ? ['scheduledFor', 'scheduledEnd'] : REVERT_FIELDS;
    for (const field of fields) revert[field] = before[field] === undefined ? FieldValue.delete() : before[field];
    tx.update(event.data.after.ref, revert);
    return true;
  });
  if (!reverted) return null;
  await notifyAdmins(jobId, {
    title: 'Schedule change undone',
    body: `${after.assignedTechName || 'The technician'} is already booked then, so ${after.client || 'this job'} went back to its previous schedule.`,
    tag: `conflict-revert-${jobId}-${Date.now()}`,
  });
  return null;
});

// Fires on job update — syncs technician availability when assignment changes or job completes
// Also sends EmailJS status emails to the client on key status transitions.
exports.manageTechStatusOnJobUpdated = onDocumentUpdated(
  {
    document: 'jobs/{jobId}',
    secrets: [emailjsServiceId, emailjsTemplateId, emailjsPublicKey, emailjsPrivateKey],
  },
  async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();

  // Recompute availability for affected techs when assignment, status, or check-out changes
  const changed = before.assignedTechEmail !== after.assignedTechEmail
    || before.status !== after.status
    || Boolean(before.checkOutAt) !== Boolean(after.checkOutAt);
  if (changed) {
    const emails = new Set([before.assignedTechEmail, after.assignedTechEmail].filter(Boolean));
    for (const email of emails) await syncTechAvailability(email);
  }
  // Email client on meaningful status transitions
  const notifyStatuses = ['Assigned', 'Dispatched', 'En Route', 'On Site', 'Ready for Signoff', 'Completed'];
  if (before.status !== after.status && notifyStatuses.includes(after.status)) {
    await sendClientStatusEmail(
      emailjsServiceId.value().trim(),
      emailjsTemplateId.value().trim(),
      emailjsPublicKey.value().trim(),
      emailjsPrivateKey.value().trim(),
      event.params.jobId,
      after,
      after.status,
    );
  }

  return null;
});

// ── Receivables: client reminders on day 1, 7 and 14 past due, plus a daily admin digest ──
const DAY_MS = 24 * 60 * 60 * 1000;
const NET_TERMS_DAYS = 30;
const REMINDER_PAGE_SIZE = 200;
const REMINDER_STAGES = [
  { afterDays: 1, action: 'Please submit payment using the bank details on your invoice.' },
  { afterDays: 7, action: 'Please submit payment as soon as possible.' },
  { afterDays: 14, prefix: 'Final reminder: ', action: 'Please contact us today to arrange payment.' },
];

function reminderMessage(stage, days, balance) {
  const age = `${days} day${days === 1 ? '' : 's'}`;
  return `${stage.prefix || ''}Your invoice is ${age} past due. ${stage.action} Balance due: $${balance.toFixed(2)}.`;
}

async function getInvoiceBalance(jobId, transaction) {
  const db = getFirestore();
  const jobRef = db.collection('jobs').doc(jobId);
  const read = (ref) => transaction ? transaction.get(ref) : ref.get();
  const [billingSnap, consumablesSnap, paymentsSnap] = await Promise.all([
    read(db.collection('jobBilling').doc(jobId)),
    read(jobRef.collection('consumables')),
    read(jobRef.collection('payments')),
  ]);
  const billing = billingSnap.data() || {};
  const prices = billing.consumablePrices || {};
  const totalCents = Math.round(Number(billing.serviceFee || 0) * 100) + consumablesSnap.docs.reduce(
    (sum, item) => sum + Math.round(Number(item.data().qty || 0) * Number(prices[item.id] || 0) * 100),
    0,
  );
  const paidCents = paymentsSnap.docs
    .map((item) => item.data())
    .filter((payment) => !payment.voided)
    .reduce((sum, payment) => sum + Math.round(Number(payment.amount || 0) * 100), 0);
  return { billing, balance: Math.max(0, totalCents - paidCents) / 100 };
}

// Match src/lib/payments.js: new invoice due date; legacy issued invoices retain signoff-based aging.
// Reserve before sending. Never call EmailJS inside a retryable transaction.
async function reserveReminder(db, jobRef, now) {
  return db.runTransaction(async (tx) => {
    const job = (await tx.get(jobRef)).data();
    if (job?.invoiceSent !== true || job.isTestData === true) return null;
    const dueMs = invoiceDueMillis(job);
    if (dueMs === null) return null;
    if (now <= dueMs) return null;
    const daysOverdue = Math.floor((now - dueMs) / DAY_MS);

    const { billing, balance } = await getInvoiceBalance(jobRef.id, tx);
    if (!Number.isFinite(balance) || balance <= 0) return null;
    const context = effectiveDeliveryContext(await readContactContext(db, job, tx), billing);
    const billingEmail = invoiceIdentityMatches(billing.billingSnapshot, context)
      ? notificationRecipients(context, 'billing', { allowLegacyCompany: !isLive() })[0] : '';
    const item = { jobId: jobRef.id, job, balance, daysOverdue, billingEmail,
      billingName: context.profile?.billingContactName || job.client || 'Valued Customer' };
    // Include partial days in the digest without reserving a customer reminder.
    if (daysOverdue < 1) return item;
    const stage = reminderStageFor(daysOverdue, REMINDER_STAGES);
    const previous = billing.paymentReminderStage ?? 0;
    if (!billingEmail || billing.paymentReminderPending ||
        !Number.isInteger(previous) || previous < 0 || stage <= previous) return item;

    tx.set(db.collection('jobBilling').doc(jobRef.id), {
      paymentReminderPending: { stage, startedAt: new Date(now) },
    }, { merge: true });
    return { ...item, stage };
  });
}

exports.sendPaymentReminders = onSchedule(
  {
    schedule: '15 9 * * *',
    timeZone: 'America/Los_Angeles',
    timeoutSeconds: 540,
    secrets: [emailjsServiceId, emailjsTemplateId, emailjsPublicKey, emailjsPrivateKey],
  },
  async () => {
    const db = getFirestore();
    const now = Date.now();
    const serviceId = emailjsServiceId.value().trim();
    const { billing } = await configuredOperationalTemplates(db, emailjsTemplateId.value().trim());
    const templateId = billing;
    const publicKey = emailjsPublicKey.value().trim();
    const privateKey = emailjsPrivateKey.value().trim();

    const cutoff = Timestamp.fromMillis(now - NET_TERMS_DAYS * DAY_MS);
    const overdue = [];
    // Separately scan legacy signoff candidates and explicitly dated new invoices.
    // Both use single-field indexes; the disjoint cohorts prevent duplicate digest rows.
    for (const scan of [
      { field: 'adminSignedOffAt', cutoff, explicit: false },
      { field: 'invoiceDueAt', cutoff: Timestamp.fromMillis(now), explicit: true },
    ]) {
      let lastDoc = null;
      for (;;) {
        let pageQuery = db.collection('jobs')
          .where(scan.field, '<', scan.cutoff)
          .orderBy(scan.field)
          .limit(REMINDER_PAGE_SIZE);
        if (lastDoc) pageQuery = pageQuery.startAfter(lastDoc);
        const page = await pageQuery.get();

        for (const jobDoc of page.docs) {
          if (jobDoc.data().invoiceSent !== true || hasIssueTerms(jobDoc.data()) !== scan.explicit) continue;
          try {
            const item = await reserveReminder(db, jobDoc.ref, now);
            if (!item) continue;
            overdue.push(item);
            const { job, stage, daysOverdue, balance, billingEmail, billingName } = item;
            if (!stage) continue;
            await sendEmailJs(serviceId, templateId, publicKey, privateKey, {
              to_email:       billingEmail,
              to_name:        billingName,
              job_status:     'Payment reminder',
              job_task:       job.task || '',
              job_location:   job.location || '',
              tech_name:      '',
              status_message: reminderMessage(REMINDER_STAGES[stage - 1], daysOverdue, balance),
              job_id:         jobDoc.id,
            });
            await db.collection('jobBilling').doc(jobDoc.id).set({
              paymentReminderStage: stage,
              paymentReminderPending: null,
              paymentRemindedAt: new Date(),
            }, { merge: true });
          } catch (err) {
            console.error(`Payment reminder failed for job ${jobDoc.id}. Check delivery before clearing any pending claim:`, err.message);
          }
        }

        if (page.size < REMINDER_PAGE_SIZE) break;
        lastDoc = page.docs[page.docs.length - 1];
      }
    }

    if (overdue.length === 0) return;

    const total = overdue.reduce((sum, item) => sum + item.balance, 0);
    const lines = overdue
      .sort((a, b) => b.daysOverdue - a.daysOverdue)
      .map((item) => `${item.job.client || 'Unnamed client'} (${item.jobId}): $${item.balance.toFixed(2)}, ${item.daysOverdue} day(s) overdue${item.billingEmail ? '' : ' — billing contact needs review'}`);
    const digestMessage = `${overdue.length} overdue invoice(s), $${total.toFixed(2)} total:\n${lines.join('\n')}`;

    const adminsSnap = await db.collection('users').where('role', '==', 'admin').get();
    for (const adminDoc of adminsSnap.docs) {
      const adminEmail = adminDoc.data().email;
      if (!adminEmail) continue;
      try {
        await sendEmailJs(serviceId, templateId, publicKey, privateKey, {
          to_email:       adminEmail,
          to_name:        adminDoc.data().displayName || 'Admin',
          job_status:     'Receivables digest',
          job_task:       '',
          job_location:   '',
          tech_name:      '',
          status_message: digestMessage,
          job_id:         '',
        });
      } catch (err) {
        console.error(`Receivables digest failed for ${adminEmail}:`, err.message);
      }
    }
  },
);

// Emails a link to the job's invoice; the PDF is not attached because EmailJS rejects attachments over 500 KB
async function sendInvoiceEmail(jobId, job) {
  const serviceId = emailjsServiceId.value().trim();
  const templateId = emailjsInvoiceTemplateId.value().trim();
  const publicKey = emailjsPublicKey.value().trim();
  const privateKey = emailjsPrivateKey.value().trim();

  const db = getFirestore();
  const billingRef = db.collection('jobBilling').doc(jobId);
  try {
    const current = (await db.collection('jobs').doc(jobId).get()).data();
    if (!current?.adminSignedOff || !current.invoicePdfPath || current.invoicePdfPath !== job.invoicePdfPath) {
      throw new Error('Invoice is no longer available for this job.');
    }
    job = current;
    const { billing, balance } = await getInvoiceBalance(jobId);
    if (job.isTestData === true) throw new Error('Test data: invoice delivery disabled.');
    const context = effectiveDeliveryContext(await readContactContext(db, job), billing);
    const recipient = invoiceIdentityMatches(billing.billingSnapshot, context)
      ? notificationRecipients(context, 'billing', { allowLegacyCompany: !isLive() })[0] : '';
    if (!recipient) throw new Error('No verified billing contact for this invoice. Review company contacts.');
    await sendEmailJs(serviceId, templateId, publicKey, privateKey, {
      to_email:     recipient,
      to_name:      context.profile?.billingContactName || job.client || 'Valued Customer',
      job_id:       jobId,
      amount_due:   `$${balance.toFixed(2)}`,
      invoice_link: appUrl(),
    });
    await billingRef.set({ invoiceEmailError: FieldValue.delete(), invoiceEmailSentAt: new Date(), invoiceEmailSentWith: 'link', invoiceEmailSentTo: recipient }, { merge: true });
    return recipient;
  } catch (err) {
    console.error(`Invoice email failed for job ${jobId}:`, err.message);
    await billingRef.set({ invoiceEmailError: err.message, invoiceEmailAttemptedAt: new Date() }, { merge: true });
    throw err;
  }
}

exports.sendInvoiceEmailOnSignOff = onDocumentUpdated(
  {
    document: 'jobs/{jobId}',
    secrets: [emailjsServiceId, emailjsInvoiceTemplateId, emailjsPublicKey, emailjsPrivateKey],
  },
  async (event) => {
    const before = event.data.before.data();
    const after = event.data.after.data();
    if (!after.invoicePdfPath || after.invoicePdfPath === before.invoicePdfPath || !after.adminSignedOff) return;
    await sendInvoiceEmail(event.params.jobId, after).catch(() => {});
  },
);

exports.resendInvoiceEmail = onCall(
  { secrets: [emailjsServiceId, emailjsInvoiceTemplateId, emailjsPublicKey, emailjsPrivateKey] },
  async (request) => {
    requireVerifiedAdmin(request);
    const jobId = request.data?.jobId;
    if (!jobId) throw new HttpsError('invalid-argument', 'Missing job.');
    const snap = await getFirestore().collection('jobs').doc(jobId).get();
    if (!snap.exists) throw new HttpsError('not-found', 'Job not found.');
    const job = snap.data();
    if (!job.adminSignedOff || !job.invoicePdfPath) throw new HttpsError('failed-precondition', 'Sign off the work before sending the invoice.');
    try {
      return { sentTo: await sendInvoiceEmail(jobId, job) };
    } catch {
      throw new HttpsError('failed-precondition', 'Invoice email not confirmed. Check company billing contacts and delivery history before retrying.');
    }
  },
);

// Verified administrators approve separate contact endpoints. Company membership,
// login email, account roles and historical jobs are deliberately untouched.
function requireVerifiedAdmin(request) {
  if (request.auth?.token?.role !== 'admin' || request.auth.token.email_verified !== true) {
    throw new HttpsError('permission-denied', 'Verified administrators only.');
  }
}
function requiredDocumentId(value) {
  if (typeof value !== 'string' || !value || value.length > 150 || value.includes('/')) {
    throw new HttpsError('invalid-argument', 'Invalid record ID.');
  }
  return value;
}
// All project charges live on one invoice work order. Linking never creates
// invoices, moves existing money, or changes work status.
exports.linkInvoiceWorkOrder = onCall(async request => {
  requireVerifiedAdmin(request);
  const anchorId = requiredDocumentId(request.data?.anchorId);
  const childId = requiredDocumentId(request.data?.childId);
  if (anchorId === childId) throw new HttpsError('invalid-argument', 'Choose a different work order.');
  const db = getFirestore();
  const anchorRef = db.collection('jobs').doc(anchorId);
  const childRef = db.collection('jobs').doc(childId);
  const { linkProblem } = require('./projectInvoice');
  return db.runTransaction(async tx => {
    const [anchor, child, anchorBilling, childBilling, items, payments] = await Promise.all([
      tx.get(anchorRef), tx.get(childRef), tx.get(db.collection('jobBilling').doc(anchorId)),
      tx.get(db.collection('jobBilling').doc(childId)), tx.get(childRef.collection('consumables').limit(1)),
      tx.get(childRef.collection('payments').limit(1)),
    ]);
    const problem = linkProblem(anchor.data(), child.data(), anchorBilling.data(), childBilling.data(), !items.empty, !payments.empty);
    if (problem) throw new HttpsError('failed-precondition', problem);
    const children = anchor.get('invoiceChildIds') || [];
    tx.update(anchorRef, { invoiceChildIds: [...children, childId], updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth.token.email });
    tx.update(childRef, { invoiceParentId: anchorId, updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth.token.email });
    tx.create(db.collection('auditLog').doc(), { entityType: 'job', jobId: anchorId, action: 'invoiceWorkOrderLinked',
      actorEmail: request.auth.token.email, createdAt: FieldValue.serverTimestamp(), details: { childId } });
    return { linked: true };
  });
});

exports.closeProjectWorkOrder = onCall(async request => {
  requireVerifiedAdmin(request);
  const jobId = requiredDocumentId(request.data?.jobId);
  const db = getFirestore();
  const ref = db.collection('jobs').doc(jobId);
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const job = snap.data();
    if (!job || !(job.invoiceParentId || job.invoiceChildIds?.length) || job.isTestData ||
        job.status !== 'Ready for Signoff' || job.invoiceSent || job.invoicePdfPath || !job.checkInAt || !job.checkOutAt ||
        (job.breaks || []).some(b => b.startAt && !b.endAt)) {
      throw new HttpsError('failed-precondition', 'Linked work must be checked out and ready for signoff.');
    }
    const { completionEvidencePresent } = require('./projectInvoice');
    if (!completionEvidencePresent(job)) {
      throw new HttpsError('failed-precondition', 'Complete the photo evidence or obtain a current approved photography exception.');
    }
    const parent = job.invoiceParentId ? (await tx.get(db.collection('jobs').doc(job.invoiceParentId))).data() : null;
    if (job.invoiceParentId && (!parent || !parent.invoiceChildIds?.includes(jobId) || parent.companyId !== job.companyId || parent.invoiceSent)) {
      throw new HttpsError('failed-precondition', 'Review the project association.');
    }
    tx.update(ref, { status: 'Completed', statusUpdatedByRole: 'admin', adminSignedOff: true,
      adminSignedOffAt: FieldValue.serverTimestamp(), completedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth.token.email });
    tx.create(db.collection('auditLog').doc(), { entityType: 'job', jobId, action: 'projectWorkClosedWithoutInvoice',
      actorEmail: request.auth.token.email, createdAt: FieldValue.serverTimestamp() });
    return { closed: true };
  });
});

// A technician submits actual written evidence; a distinct verified admin reviews it.
exports.reviewPhotoException = onCall(async request => {
  const token = request.auth?.token;
  if (token?.email_verified !== true || !token.email) throw new HttpsError('permission-denied', 'Verified account required.');
  const jobId = requiredDocumentId(request.data?.jobId);
  const action = request.data?.action;
  const db = getFirestore();
  const ref = db.collection('jobs').doc(jobId);
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const job = snap.data();
    if (!job || job.status === 'Completed' || job.invoiceSent || job.billingMigrated !== true) {
      throw new HttpsError('failed-precondition', 'Only an open job can receive a photography exception.');
    }
    const { photoExceptionDecision } = require('./photoException');
    const result = photoExceptionDecision(job, token, request.data);
    if (result.error) throw new HttpsError(result.code, result.error);
    const receipt = { ...result.receipt, ...(action === 'request' ? { requestedAt: FieldValue.serverTimestamp() } : { reviewedAt: FieldValue.serverTimestamp() }), updatedAt: FieldValue.serverTimestamp() };
    tx.update(ref, { photoException: receipt, updatedAt: FieldValue.serverTimestamp(), updatedBy: token.email });
    tx.create(db.collection('auditLog').doc(), {
      entityType: 'job', jobId, action: 'photoException' + action,
      actorEmail: token.email, createdAt: FieldValue.serverTimestamp(), details: receipt,
    });
    return { saved: true };
  });
});

// A staff-only hold never changes a booking, assignment, or customer's job status.
exports.setResponseTimer = onCall(async request => {
  requireVerifiedAdmin(request);
  const { action, reason, revision } = request.data || {};
  const jobId = requiredDocumentId(request.data?.jobId);
  if (!['pause', 'resume'].includes(action) || !Number.isSafeInteger(revision) || revision < 0 ||
      (action === 'pause' && !RESPONSE_TIMER_REASONS.includes(reason))) {
    throw new HttpsError('invalid-argument', 'Choose a valid response timer action and reason.');
  }
  const db = getFirestore();
  const ref = db.collection('jobs').doc(jobId);
  const audit = db.collection('auditLog').doc();
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'Job not found.');
    const next = transitionResponseTimer(snap.data(), { action, reason, revision }, Date.now());
    if (!next) throw new HttpsError('failed-precondition', 'Timer changed or job is no longer an unscheduled pending request. Reload and review.');
    tx.update(ref, { responseTimer: next });
    tx.create(audit, { entityType: 'job', jobId, action: action === 'pause' ? 'responseTimerPaused' : 'responseTimerResumed',
      actorEmail: request.auth.token.email, createdAt: FieldValue.serverTimestamp(),
      details: { reason: next.reason ?? null, pausedAtMs: next.pausedAtMs, totalPausedMs: next.totalPausedMs, revision: next.revision } });
    return { ok: true };
  });
});

exports.setCompanyContacts = onCall(async request => {
  requireVerifiedAdmin(request);
  const companyId = requiredDocumentId(request.data?.companyId);
  const profile = parseContactProfile(request.data?.contactProfile);
  if (!profile || request.data?.confirmed !== true) {
    throw new HttpsError('invalid-argument', 'Provide and independently verify all company contact fields.');
  }
  const db = getFirestore();
  const ref = db.collection('companies').doc(companyId);
  const audit = db.collection('auditLog').doc();
  return db.runTransaction(async tx => {
    const company = await tx.get(ref);
    if (!company.exists) throw new HttpsError('not-found', 'Company not found.');
    const previous = company.get('contactProfile') || null;
    const revision = previous?.revision || 0;
    if (request.data.revision !== revision) throw new HttpsError('aborted', 'This company changed. Reload before saving.');
    const next = { ...profile, verified: true, revision: revision + 1,
      verifiedBy: request.auth.token.email, verifiedAt: FieldValue.serverTimestamp() };
    tx.update(ref, { contactProfile: next });
    tx.create(audit, { entityType: 'account', action: 'companyContactsChanged',
      actorEmail: request.auth.token.email, createdAt: FieldValue.serverTimestamp(),
      details: { companyId, company: company.get('name'), previous, next } });
    return { revision: revision + 1 };
  });
});

// A one-off project or client without a login can use a verified per-job
// billing override. It stays private and does not change the company default.
exports.setJobBillingContact = onCall(async request => {
  requireVerifiedAdmin(request);
  const jobId = requiredDocumentId(request.data?.jobId);
  const db = getFirestore();
  const jobRef = db.collection('jobs').doc(jobId);
  const billingRef = db.collection('jobBilling').doc(jobId);
  const audit = db.collection('auditLog').doc();
  const remove = request.data?.useCompanyDefault === true;
  const parsed = remove ? null : parseBillingContact(request.data?.billingContact);
  if (!remove && (!parsed || request.data?.confirmed !== true)) {
    throw new HttpsError('invalid-argument', 'Independently verify the billing name, contact, email and address.');
  }
  return db.runTransaction(async tx => {
    const [jobDoc, billingDoc] = await Promise.all([tx.get(jobRef), tx.get(billingRef)]);
    if (!jobDoc.exists) throw new HttpsError('not-found', 'Job not found.');
    const job = jobDoc.data();
    if (job.invoiceParentId || job.invoiceSent || job.invoicePdfPath || billingDoc.get('billingSnapshot')) {
      throw new HttpsError('failed-precondition', 'Invoice billing details are locked. Do not rewrite an issued invoice.');
    }
    const context = await readContactContext(db, job, tx);
    if (context.blocked) throw new HttpsError('failed-precondition', 'Review the job association first.');
    const previous = billingDoc.get('billingOverride') || null;
    const revision = billingDoc.get('billingOverrideRevision') || 0;
    if (request.data.revision !== revision) throw new HttpsError('aborted', 'Billing details changed. Reload and try again.');
    const next = parsed ? { ...parsed, companyId: context.companyId, clientEmail: context.email,
      verified: true, verifiedBy: request.auth.token.email, verifiedAt: FieldValue.serverTimestamp() } : null;
    tx.set(billingRef, { billingOverride: next, billingOverrideRevision: revision + 1 }, { merge: true });
    tx.create(audit, { entityType: 'job', jobId, action: 'billingContactChanged',
      actorEmail: request.auth.token.email, createdAt: FieldValue.serverTimestamp(), details: { previous, next } });
    return { revision: revision + 1 };
  });
});

// Change only the delivery mailbox on an issued invoice, including legacy jobs
// whose client has not been onboarded. Never rewrite the bill-to PDF or snapshot.
exports.setInvoiceDeliveryContact = onCall(async request => {
  requireVerifiedAdmin(request);
  const jobId = requiredDocumentId(request.data?.jobId);
  const parsed = parseDeliveryContact(request.data?.deliveryContact);
  if (!parsed || request.data?.confirmed !== true) {
    throw new HttpsError('invalid-argument', 'Independently verify the invoice delivery name and email.');
  }
  const db = getFirestore();
  const jobRef = db.collection('jobs').doc(jobId);
  const billingRef = db.collection('jobBilling').doc(jobId);
  const audit = db.collection('auditLog').doc();
  return db.runTransaction(async tx => {
    const [jobDoc, billingDoc] = await Promise.all([tx.get(jobRef), tx.get(billingRef)]);
    if (!jobDoc.exists) throw new HttpsError('not-found', 'Job not found.');
    const job = jobDoc.data();
    if (job.isTestData === true || (!job.invoiceSent && !job.invoicePdfPath)) {
      throw new HttpsError('failed-precondition', 'Use job billing contacts before issuing an invoice.');
    }
    const context = await readContactContext(db, job, tx);
    if ((!context.companyId && !context.email) || effectiveBillingContext(context, billingDoc.data()).blocked ||
        !invoiceIdentityMatches(billingDoc.get('billingSnapshot'), context)) {
      throw new HttpsError('failed-precondition', 'Review the invoice ownership before changing delivery.');
    }
    if (billingDoc.get('paymentReminderPending')) {
      throw new HttpsError('failed-precondition', 'A reminder delivery is pending. Review its delivery history before changing its recipient.');
    }
    const previous = billingDoc.get('billingDeliveryOverride') || null;
    const revision = billingDoc.get('billingDeliveryRevision') || 0;
    if (request.data.revision !== revision) throw new HttpsError('aborted', 'Invoice delivery contact changed. Reload and try again.');
    const next = { ...parsed, companyId: context.companyId, clientEmail: context.email,
      verified: true, verifiedBy: request.auth.token.email, verifiedAt: FieldValue.serverTimestamp() };
    tx.set(billingRef, { billingDeliveryOverride: next, billingDeliveryRevision: revision + 1 }, { merge: true });
    tx.create(audit, { entityType: 'job', jobId, action: 'invoiceDeliveryContactChanged',
      actorEmail: request.auth.token.email, createdAt: FieldValue.serverTimestamp(), details: { previous, next } });
    return { revision: revision + 1 };
  });
});

// Historical synthetic records are classified explicitly, never guessed by name
// or deleted. A website intake and its approved job are classified together.
exports.excludeTestRecord = onCall(async request => {
  requireVerifiedAdmin(request);
  if (request.data?.confirmed !== true || !['job', 'intake', 'quote'].includes(request.data?.type)) {
    throw new HttpsError('invalid-argument', 'Confirm the record is synthetic.');
  }
  const id = requiredDocumentId(request.data.id);
  const db = getFirestore();
  if (request.data.type === 'quote') {
    const ref = db.collection('quotes').doc(id);
    return db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      const quote = snap.data();
      if (!quote) throw new HttpsError('not-found', 'Quote not found.');
      if (quote.isTestData === true) return { excluded: true };
      let linked = null;
      if (quote.status === 'Accepted' || quote.jobId) {
        if (!quote.jobId) throw new HttpsError('failed-precondition', 'Review the linked job before classifying this quote.');
        linked = await tx.get(db.collection('jobs').doc(requiredDocumentId(quote.jobId)));
        if (!linked.exists || linked.get('source') !== 'quote' || linked.get('quoteId') !== id) {
          throw new HttpsError('failed-precondition', 'Review the linked job before classifying this quote.');
        }
      }
      if (linked?.get('invoiceParentId') || linked?.get('invoiceChildIds')?.length) throw new HttpsError('failed-precondition', 'Review project-linked work before classifying test data.');
      const marker = { isTestData: true, testDataMarkedBy: request.auth.token.email, testDataMarkedAt: FieldValue.serverTimestamp() };
      // Withdraw open synthetic quotes to prevent further client acceptance.
      tx.update(ref, { ...marker, testOriginalStatus: quote.status,
        ...(['Draft', 'Sent'].includes(quote.status) ? { status: 'Withdrawn' } : {}) });
      if (linked && linked.get('isTestData') !== true) tx.update(linked.ref, marker);
      tx.create(db.collection('auditLog').doc(), { entityType: 'quote', action: 'testDataExcluded',
        actorEmail: request.auth.token.email, createdAt: FieldValue.serverTimestamp(),
        details: { recordId: id, quoteExcluded: true, linkedJobExcluded: Boolean(linked) } });
      return { excluded: true };
    });
  }
  const jobRef = db.collection('jobs').doc(id);
  const intakeRef = db.collection('websiteIntakes').doc(id);
  const statsRef = db.collection('websiteIntakeStats').doc('summary');
  const audit = db.collection('auditLog').doc();
  return db.runTransaction(async tx => {
    const [jobDoc, intakeDoc, stats] = await Promise.all([tx.get(jobRef), tx.get(intakeRef), tx.get(statsRef)]);
    const job = jobDoc.data();
    const intake = intakeDoc.data();
    if (job?.invoiceParentId || job?.invoiceChildIds?.length) throw new HttpsError('failed-precondition', 'Review project-linked work before classifying test data.');
    if (request.data.type === 'job' ? !job : !intake) throw new HttpsError('not-found', 'Record not found.');
    const linked = job?.source === 'website' && job.websiteIntakeVersion === 3 && intake?.jobId === id;
    // An approved intake whose exact same-ID job is absent can be classified
    // after a separate explicit confirmation, without fabricating a job or
    // modifying a different job. Firestore retries if the job appears mid-write.
    if (request.data.type === 'intake' && intake.isTestData === true && !linked) return { excluded: true };
    const decision = intakeExclusionDecision({
      type: request.data.type, id, intake, job, jobExists: jobDoc.exists,
      confirmedOrphan: request.data.confirmedOrphan,
    });
    if (decision === 'confirmOrphan') {
      throw new HttpsError('failed-precondition',
        'The exact linked job is missing. Confirm orphaned synthetic intake exclusion separately.',
        { missingLinkedJob: true });
    }
    if (decision === 'block') {
      throw new HttpsError('failed-precondition', 'Review the linked job before classifying this intake.');
    }
    const excludeOrphan = decision === 'excludeOrphan';
    const markJob = job && (request.data.type === 'job' || linked) && job.isTestData !== true;
    const markIntake = intake && (request.data.type === 'intake' || linked) && intake.isTestData !== true;
    if (!markJob && !markIntake) return { excluded: true };
    const marker = { isTestData: true, testDataMarkedBy: request.auth.token.email, testDataMarkedAt: FieldValue.serverTimestamp() };
    if (markIntake) {
      const keys = ['received', ...(intake.status === 'Approved' ? ['approved'] : intake.status === 'Declined' ? ['declined'] : [])];
      // Never underflow existing aggregate counters. An inconsistent historical
      // counter requires a dedicated reconciliation before changing it.
      if (keys.some(key => !Number.isInteger(stats.get(key)) || stats.get(key) < 1)) {
        throw new HttpsError('failed-precondition', 'Intake counters require reconciliation.');
      }
      tx.update(intakeRef, { ...marker, deliveryDueAt: null,
        ...(excludeOrphan ? { testOriginalStatus: intake.status, testLinkResolution: 'missingLinkedJob' } : {}),
        ...(intake.status === 'Pending review' ? { status: 'Excluded test', testOriginalStatus: intake.status } : {}) });
      tx.set(statsRef, Object.fromEntries(keys.map(key => [key, FieldValue.increment(-1)])), { merge: true });
    }
    if (markJob) tx.update(jobRef, marker);
    tx.create(audit, { entityType: markJob ? 'job' : 'intake', ...(markJob ? { jobId: id } : {}),
      action: 'testDataExcluded', actorEmail: request.auth.token.email, createdAt: FieldValue.serverTimestamp(),
      details: { recordId: id, jobExcluded: Boolean(markJob), intakeExcluded: Boolean(markIntake),
        ...(excludeOrphan ? { missingLinkedJobId: id, orphanConfirmed: true } : {}) } });
    return { excluded: true };
  });
});

// Private, approval-first lead workflow. The scheduler only prepares counts;
// neither approval nor logging a manual send invokes an outbound provider.
const { loadPipeline, scanPipeline, reviewFollowup } = require('./leadPipelineStore');
const { loadManagementOverview } = require('./managementOverview');
exports.getManagementOverview = onCall(async request => {
  requireVerifiedAdmin(request);
  // Fixed, read-only snapshot: no caller-defined query, writes or outbound sends.
  return loadManagementOverview(getFirestore(), loadPipeline);
});
exports.getLeadPipeline = onCall(async request => {
  requireVerifiedAdmin(request);
  const days = request.data?.days;
  if (![30, 90, 365].includes(days)) throw new HttpsError('invalid-argument', 'Choose a supported reporting period.');
  return loadPipeline(getFirestore(), days);
});
exports.reviewLeadFollowup = onCall(async request => {
  requireVerifiedAdmin(request);
  const { kind, id, action, revision, recipient, confirmed } = request.data || {};
  if (!['intake', 'quote'].includes(kind) || !['approve', 'sent', 'suppress'].includes(action) ||
      !Number.isSafeInteger(revision) || revision < 0 || confirmed !== true ||
      (action !== 'suppress' && typeof recipient !== 'string')) {
    throw new HttpsError('invalid-argument', 'Confirm the intended follow-up action.');
  }
  const ok = await reviewFollowup(getFirestore(), {
    kind, id: requiredDocumentId(id), action, revision, recipient, actor: request.auth.token.email,
  });
  if (!ok) throw new HttpsError('failed-precondition', 'This follow-up has changed. Refresh and review it again.');
  return { ok: true };
});
exports.prepareLeadFollowups = onSchedule({ schedule: '0 9 * * 1-5', timeZone: 'America/Los_Angeles' }, async () => {
  if (isLive()) await scanPipeline(getFirestore());
});

// Freeze the bill-to identity before the admin builds a new PDF. A failed upload
// can be retried using the same snapshot. Profile edits do not rewrite issued PDFs.
exports.prepareInvoiceBilling = onCall(async request => {
  requireVerifiedAdmin(request);
  const jobId = requiredDocumentId(request.data?.jobId);
  const db = getFirestore();
  const jobRef = db.collection('jobs').doc(jobId);
  const billingRef = db.collection('jobBilling').doc(jobId);
  return db.runTransaction(async tx => {
    const [jobDoc, billingDoc] = await Promise.all([tx.get(jobRef), tx.get(billingRef)]);
    if (!jobDoc.exists) throw new HttpsError('not-found', 'Job not found.');
    const job = jobDoc.data();
    const existing = billingDoc.get('billingSnapshot');
    let projectInvoiceAmounts;
    if (job.invoiceParentId) throw new HttpsError('failed-precondition', 'This work order is billed through its project invoice.');
    if (job.invoiceChildIds?.length) {
      const linked = await Promise.all(job.invoiceChildIds.map(id => tx.get(db.collection('jobs').doc(id))));
      const { issueProblem } = require('./projectInvoice');
      const problem = issueProblem(jobId, job, linked.map(doc => doc.data()), billingDoc.data());
      if (problem) throw new HttpsError('failed-precondition', problem);
      const items = await tx.get(jobRef.collection('consumables'));
      const billing = billingDoc.data();
      projectInvoiceAmounts = { serviceFee: billing.serviceFee, serviceFeeDescription: billing.serviceFeeDescription || '',
        consumables: items.docs.map(item => ({ description: item.get('description'), qty: item.get('qty'), unitPrice: billing.consumablePrices?.[item.id] ?? 0 })) };
    }
    if (job.invoicePdfPath) throw new HttpsError('failed-precondition', 'Invoice already issued. Use its saved PDF.');
    if (job.isTestData === true) throw new HttpsError('failed-precondition', 'Test data cannot be invoiced.');
    const context = effectiveBillingContext(await readContactContext(db, job, tx), billingDoc.data());
    if (existing) {
      if (!invoiceIdentityMatches(existing, context) || !notificationRecipients(context, 'billing', { allowLegacyCompany: !isLive() }).length) throw new HttpsError('failed-precondition', 'Job association changed. Review the billing snapshot.');
      return projectInvoiceAmounts ? { ...existing, projectInvoiceAmounts } : existing;
    }
    if (!context.companyId && !context.override && job.source === 'website' && job.websiteIntakeVersion === 3) {
      const suggestion = await tx.get(db.collection('websiteIntakeBilling').doc(jobId));
      if (suggestion.exists) throw new HttpsError('failed-precondition', 'Review the website billing suggestion and save a verified job billing contact before invoicing.');
    }
    const snapshot = snapshotForInvoice(context, job, { allowLegacyCompany: !isLive() });
    if (!snapshot) throw new HttpsError('failed-precondition', 'Verify billing details under Team & tools → Company contacts, or set a verified job billing override before issuing the invoice.');
    tx.set(billingRef, { billingSnapshot: snapshot, billingSnapshotAt: FieldValue.serverTimestamp() }, { merge: true });
    return projectInvoiceAmounts ? { ...snapshot, projectInvoiceAmounts } : snapshot;
  });
});

// The signed-in client's login and profile. Throws unless they are verified and allowed to approve
// and pay for their company (company team members are not).
async function requireClientApprover(request, message) {
  const token = request.auth?.token;
  if (token?.role !== 'client' || token.email_verified !== true) throw new HttpsError('permission-denied', message);
  const user = (await getFirestore().collection('users').doc(request.auth.uid).get()).data();
  if (!user) throw new HttpsError('permission-denied', message);
  if (!canApprove(user)) throw new HttpsError('permission-denied', 'Ask a manager at your company to do this.');
  return { uid: request.auth.uid, email: token.email, user };
}

// Returns the saved invoice PDF to the admin or the job's own client; clients never read invoiceBilling
exports.getInvoicePdf = onCall(async (request) => {
  const token = request.auth?.token;
  const jobId = request.data?.jobId;
  if (!jobId) throw new HttpsError('invalid-argument', 'Missing job.');
  const snap = await getFirestore().collection('jobs').doc(jobId).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Job not found.');
  const job = snap.data();
  if (token?.role !== 'admin') {
    const client = await requireClientApprover(request, 'You cannot access this invoice.');
    if (!ownsRecord(client.user, client.email, job)) throw new HttpsError('permission-denied', 'You cannot access this invoice.');
    const billing = await getFirestore().collection('jobBilling').doc(jobId).get();
    if (!invoiceIdentityMatches(billing.get('billingSnapshot'), { companyId: client.user.companyId || '', email: normalizeEmail(client.email) })) {
      throw new HttpsError('permission-denied', 'Invoice ownership requires administrative review.');
    }
  }
  if (!job.adminSignedOff || !job.invoicePdfPath) throw new HttpsError('failed-precondition', 'This invoice is not available yet.');
  const [pdfBytes] = await getStorage().bucket().file(job.invoicePdfPath).download();
  if (token.role === 'client') await addAuditEntry({ entityType: 'job', jobId, action: 'invoiceOpened' }, token.email);
  return { base64: pdfBytes.toString('base64') };
});

// Removes the login account and its staff records; admins only, never their own account
exports.deleteStaffAccount = onCall(async (request) => {
  if (request.auth?.token?.role !== 'admin') throw new HttpsError('permission-denied', 'Only admins can delete accounts.');
  const uid = request.data?.uid;
  if (!uid || typeof uid !== 'string') throw new HttpsError('invalid-argument', 'Missing user.');
  if (uid === request.auth.uid) throw new HttpsError('failed-precondition', 'You cannot delete your own account.');
  if (isDemo() && PERSONA_UIDS.includes(uid)) throw new HttpsError('failed-precondition', 'Demo sign-in accounts cannot be deleted.');
  await getAuth().deleteUser(uid).catch((err) => {
    if (err.code !== 'auth/user-not-found') throw err;
  });
  const db = getFirestore();
  await Promise.all([
    db.collection('users').doc(uid).delete(),
    db.collection('technicians').doc(uid).delete(),
    db.collection('badges').doc(uid).delete(),
  ]);
  return { deleted: true };
});

// Admins create every login here; profile, technician record, and verification email are written server-side
exports.createStaffAccount = onCall(
  { secrets: [emailjsServiceId, emailjsTemplateId, emailjsPublicKey, emailjsPrivateKey] },
  async (request) => {
    if (request.auth?.token?.role !== 'admin') throw new HttpsError('permission-denied', 'Only admins can create accounts.');
    const { account, error } = parseStaffAccount(request.data);
    if (error) throw new HttpsError('invalid-argument', error);

    const db = getFirestore();
    const user = await getAuth().createUser({
      email: account.email,
      password: account.password,
      displayName: account.name,
    }).catch((err) => {
      if (err.code === 'auth/email-already-exists') throw new HttpsError('already-exists', 'An account with that email already exists.');
      throw err;
    });

    try {
      const company = account.companyName ? await findOrCreateCompany(db, account.companyName, request.auth.token.email) : null;
      const batch = db.batch();
      batch.set(db.collection('users').doc(user.uid), {
        uid: user.uid,
        displayName: account.name,
        email: account.email,
        role: account.role,
        mustChangePassword: true,
        ...(company && { ...companyFields(company), companyAccess: account.companyAccess }),
      });
      if (FIELD_ROLES.includes(account.role)) {
        batch.set(db.collection('technicians').doc(user.uid), {
          uid: user.uid,
          name: account.name,
          email: account.email,
          phone: account.phone,
          location: account.location,
          rawLocation: account.rawLocation,
          lat: account.lat,
          lng: account.lng,
          status: 'available',
          createdAt: new Date(),
        });
      }
      await batch.commit();
      // Requests they already sent (for example from the website) join the company too
      if (company) await syncClientRecords(db, account.email, company);
    } catch (err) {
      await Promise.all([getAuth().deleteUser(user.uid).catch(() => {}), db.collection('users').doc(user.uid).delete().catch(() => {})]);
      throw err;
    }

    try {
      const link = await getAuth().generateEmailVerificationLink(account.email);
      const authTemplate = await configuredAuthTemplate();
      await sendEmailJs(emailjsServiceId.value().trim(), authTemplate || emailjsTemplateId.value().trim(),
        emailjsPublicKey.value().trim(), emailjsPrivateKey.value().trim(),
        authTemplate ? verificationParams(account.email, link) : {
          to_email: account.email, to_name: account.name, job_status: 'Verify your email',
          job_task: '', job_location: '', tech_name: '', job_id: '',
          status_message: `Confirm your email address to finish setting up your account: ${link}`,
        });
    } catch {
      // Provider errors could contain an action link: do not log them.
      console.error('Account verification email delivery failed.');
    }
    return { uid: user.uid };
  },
);

// The resend target is taken from Firebase Auth, never the callable body.
exports.resendAccountVerification = onCall(
  { secrets: [emailjsServiceId, emailjsPublicKey, emailjsPrivateKey] },
  async (request) => {
    if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Sign in first.');
    if (!isLive()) throw new HttpsError('failed-precondition', 'Verification resend is available in production only.');
    const account = await getAuth().getUser(request.auth.uid).catch(() => null);
    if (!canRequestVerification(request.auth, account)) throw new HttpsError('permission-denied', 'Unable to verify this account.');
    if (account.emailVerified) return { status: 'alreadyVerified' };
    const template = await configuredAuthTemplate();
    if (!template) return { status: 'native' };
    const db = getFirestore();
    const limit = db.collection('authEmailResendLimits').doc('uid-' + request.auth.uid);
    const global = db.collection('authEmailResendLimits').doc('global');
    const allowed = await db.runTransaction(async tx => {
      const [accountSnap, globalSnap] = await Promise.all([tx.get(limit), tx.get(global)]);
      const now = Date.now();
      const accountNext = nextVerificationWindow(accountSnap.data(), now);
      const globalNext = nextVerificationWindow(globalSnap.data(), now, true);
      if (!accountNext || !globalNext) return false;
      tx.set(limit, accountNext);
      tx.set(global, globalNext);
      return true;
    });
    if (!allowed) throw new HttpsError('resource-exhausted', 'Please wait before requesting another link.');
    try {
      const link = await getAuth().generateEmailVerificationLink(account.email);
      await sendEmailJs(emailjsServiceId.value().trim(), template, emailjsPublicKey.value().trim(),
        emailjsPrivateKey.value().trim(), verificationParams(account.email, link));
      return { status: 'sent' };
    } catch {
      console.error('Branded verification delivery could not be confirmed.');
      throw new HttpsError('unavailable', 'Unable to confirm verification email delivery.');
    }
  },
);

// Puts a client login in a company (created if the name is new), changes their access level, or takes
// them out of it. Records under their email move with them. Admins only.
exports.setClientCompany = onCall(async (request) => {
  if (request.auth?.token?.role !== 'admin') throw new HttpsError('permission-denied', 'Only admins can change client companies.');
  const uid = request.data?.uid;
  if (!uid || typeof uid !== 'string') throw new HttpsError('invalid-argument', 'Missing user.');
  const { companyName, companyAccess, error } = parseCompany(request.data);
  if (error) throw new HttpsError('invalid-argument', error);

  const db = getFirestore();
  const userRef = db.collection('users').doc(uid);
  const user = (await userRef.get()).data();
  if (!user) throw new HttpsError('not-found', 'User not found.');
  if (user.role !== 'client') throw new HttpsError('failed-precondition', 'Only client accounts can belong to a company.');

  const company = companyName ? await findOrCreateCompany(db, companyName, request.auth.token.email) : null;
  // The profile first: a record created meanwhile is then matched by stampClientJob or by the sync below.
  // Older profiles may have capitals in the email, which would hide their records from both.
  await userRef.update({ ...(user.email ? { email: normalizeEmail(user.email) } : {}), ...companyFields(company), companyAccess: company ? companyAccess : FieldValue.delete() });
  const { jobs, moved } = await syncClientRecords(db, user.email, company);
  await addAuditEntry({
    entityType: 'account',
    action: 'companyChanged',
    details: { user: user.email || uid, company: company?.companyName || '', access: companyAccess, previousCompany: user.companyName || '', previousAccess: user.companyId ? user.companyAccess || 'manager' : '' },
  }, request.auth.token.email);
  return { companyName: company?.companyName || '', created: Boolean(company?.created), jobs, recordsMoved: moved };
});

// Keeps a job under its client's company, and records which person signed it off. updatedBy is
// checked against the signed-in email by firestore.rules, so it is always the person who signed.
exports.updateActiveJobClient = onCall(async (request) => {
  if (request.auth?.token?.role !== 'admin') throw new HttpsError('permission-denied', 'Only admins can change job company access.');
  const { jobId, changes } = request.data || {};
  if (typeof jobId !== 'string' || !jobId || jobId.includes('/') || !changes || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new HttpsError('invalid-argument', 'Invalid job details.');
  }
  const allowed = ['client', 'clientPhone', 'clientEmail', 'clientCompany', 'companyName', 'location', 'rawLocation', 'task', 'serialNumber', 'details'];
  if (!Object.keys(changes).every((key) => allowed.includes(key) && typeof changes[key] === 'string' && changes[key].length <= 10000)) {
    throw new HttpsError('invalid-argument', 'Invalid job details.');
  }
  const db = getFirestore();
  const jobRef = db.collection('jobs').doc(jobId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(jobRef);
    const job = snap.data();
    if (!job || job.status === 'Completed' || job.invoiceSent) throw new HttpsError('failed-precondition', 'This job is no longer open for client changes.');
    if (job.invoiceParentId || job.invoiceChildIds?.length) throw new HttpsError('failed-precondition', 'Project-linked client association is locked.');
    const email = normalizeEmail(changes.clientEmail ?? job.clientEmail);
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpsError('invalid-argument', 'Enter a valid client email.');
    const matches = await tx.get(db.collection('users').where('email', '==', email).limit(2));
    if (matches.docs.length > 1) throw new HttpsError('failed-precondition', 'Multiple accounts match this email. Verify the client first.');
    const user = matches.docs[0]?.data();
    if (user && user.role !== 'client') throw new HttpsError('failed-precondition', 'Choose a client email, not a staff email.');
    let company = null;
    if (user?.companyId) {
      const companySnap = await tx.get(db.collection('companies').doc(user.companyId));
      if (!companySnap.exists) throw new HttpsError('failed-precondition', 'The client company could not be found.');
      company = { companyId: user.companyId, companyName: companySnap.get('name') };
    }
    if ('companyName' in changes && changes.companyName.trim().replace(/\s+/g, ' ').toLowerCase() !== (company?.companyName || '').toLowerCase()) {
      throw new HttpsError('failed-precondition', 'The company must match the registered client email. Choose a member of the intended company, or update the client account in Team & tools first.');
    }
    const updates = { ...changes };
    delete updates.companyName;
    tx.update(jobRef, { ...updates, clientEmail: email, ...companyFields(company), updatedBy: request.auth.token.email, updatedAt: FieldValue.serverTimestamp() });
  });
  return { saved: true };
});

exports.stampClientJob = onDocumentWritten('jobs/{jobId}', async (event) => {
  if (!event.data.after.exists || await skipDuringDemoReset(event)) return null;
  const before = event.data.before.data();
  const after = event.data.after.data();
  const db = getFirestore();
  if (before?.clientEmail !== after.clientEmail) await syncRecordCompany(db, event.data.after.ref, { created: !before });
  if (before && !before.clientSignedOff && after.clientSignedOff === true) {
    const { actorEmail, actorName } = await auditActor(after.updatedBy);
    await event.data.after.ref.update({ clientSignedOffBy: actorEmail, clientSignedOffName: actorName, clientSignedOffAt: new Date(event.time) });
  }
  return null;
});

exports.stampClientQuote = onDocumentWritten('quotes/{quoteId}', async (event) => {
  if (!event.data.after.exists || await skipDuringDemoReset(event)) return null;
  const before = event.data.before.data();
  if (before?.clientEmail === event.data.after.data().clientEmail) return null;
  await syncRecordCompany(getFirestore(), event.data.after.ref, { created: !before });
  return null;
});

const CONTRACT_LEAD_MS = 7 * 24 * 60 * 60 * 1000;
const CONTRACT_JOBS_PER_RUN = 12;

// Creates one visit only if the contract is still due at that time, so retries and overlapping runs cannot duplicate it
async function createContractJob(db, contractId, occurrenceMs) {
  const contractRef = db.collection('maintenanceContracts').doc(contractId);
  const jobRef = db.collection('jobs').doc(`${contractId}_${occurrenceMs}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(contractRef);
    if (!snap.exists) return false;
    const contract = snap.data();
    if (contract.active !== true || toMillisValue(contract.nextRunAt) !== occurrenceMs) return false;
    tx.set(jobRef, {
      client: contract.client || '',
      clientEmail: normalizeEmail(contract.clientEmail),
      clientPhone: contract.clientPhone || '',
      location: contract.location || '',
      rawLocation: contract.rawLocation || '',
      lat: contract.lat,
      lng: contract.lng,
      task: contract.task || '',
      details: contract.details || '',
      serialNumber: contract.serialNumber || '',
      scheduledFor: new Date(occurrenceMs),
      scheduledEnd: null,
      status: 'Pending',
      createdByRole: 'admin',
      maintenanceContractId: contractId,
      billingMigrated: true,
      invoiceSent: false,
      clientSignedOff: false,
      createdAt: FieldValue.serverTimestamp(),
      updatedBy: 'maintenance-contract',
    });
    tx.update(contractRef, { nextRunAt: new Date(advanceOccurrence(occurrenceMs, contract.frequency)) });
    return true;
  });
}

// Creates visits for active maintenance contracts that fall within the next week
exports.createMaintenanceJobs = onSchedule(
  { schedule: 'every day 06:00', timeZone: 'America/Los_Angeles' },
  async () => {
    const db = getFirestore();
    const contracts = await db.collection('maintenanceContracts').where('active', '==', true).get();
    const horizon = Date.now() + CONTRACT_LEAD_MS;
    for (const contract of contracts.docs) {
      const data = contract.data();
      const nextRunMs = toMillisValue(data.nextRunAt);
      if (!nextRunMs || !FREQUENCIES.includes(data.frequency)) continue;
      for (const occurrenceMs of dueOccurrences(nextRunMs, data.frequency, horizon, CONTRACT_JOBS_PER_RUN)) {
        if (!(await createContractJob(db, contract.id, occurrenceMs))) break;
      }
    }
  },
);

// Emails the client when staff send a quote; the client accepts it in the app
exports.sendQuoteEmailOnSend = onDocumentUpdated(
  {
    document: 'quotes/{quoteId}',
    secrets: [emailjsServiceId, emailjsTemplateId, emailjsPublicKey, emailjsPrivateKey],
  },
  async (event) => {
    const before = event.data.before.data();
    const after = event.data.after.data();
    if (after.status !== 'Sent' || before.status === 'Sent' || after.isTestData === true) return;

    const quoteId = event.params.quoteId;
    const total = quoteTotalCents(after.lines, after.serviceFee) / 100;
    const validUntil = after.validUntil.toDate().toLocaleDateString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles',
    });
    try {
      await sendRoutedEmail(after, 'commercial',
        emailjsServiceId.value().trim(),
        emailjsTemplateId.value().trim(),
        emailjsPublicKey.value().trim(),
        emailjsPrivateKey.value().trim(),
        {
          to_name:        after.client || 'Valued Customer',
          job_status:     'Quote ready',
          job_task:       after.task || '',
          job_location:   after.location || '',
          tech_name:      '',
          status_message: `Your quote is ready. Total: $${total.toFixed(2)}. Valid until ${validUntil}. Sign in to review and accept it.`,
          job_id:         quoteId,
        },
      );
    } catch (err) {
      console.error(`Quote email failed for quote ${quoteId}:`, err.message);
    }
  },
);

// Client accepts a sent quote; creates the pending job and its billing in one transaction
exports.acceptQuote = onCall(async (request) => {
  const client = await requireClientApprover(request, 'Only verified clients can accept quotes.');
  const quoteId = String(request.data?.quoteId || '').trim();
  if (!quoteId) throw new HttpsError('invalid-argument', 'Missing quote.');

  const db = getFirestore();
  const quoteRef = db.collection('quotes').doc(quoteId);
  const jobRef = db.collection('jobs').doc();
  const now = new Date();

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(quoteRef);
    if (!snap.exists) throw new HttpsError('not-found', 'Quote not found.');
    const quote = snap.data();
    if (!ownsRecord(client.user, client.email, quote)) {
      throw new HttpsError('permission-denied', 'This quote is not yours.');
    }
    if (quote.isTestData === true) throw new HttpsError('failed-precondition', 'Synthetic quotes cannot be accepted.');
    const termsProblem = termsAcceptanceProblem(request.data);
    if (termsProblem) throw new HttpsError('failed-precondition', termsProblem);
    const problem = quoteAcceptProblem(quote, now.getTime());
    if (problem) throw new HttpsError('failed-precondition', problem);

    const { job, billing, consumables } = buildQuoteJob(quote, { quoteId, acceptedBy: client.email, now });
    tx.set(jobRef, job);
    const consumablePrices = {};
    for (const item of consumables) {
      const itemRef = jobRef.collection('consumables').doc();
      tx.set(itemRef, { description: item.description, qty: item.qty, createdAt: now });
      consumablePrices[itemRef.id] = item.unitPrice;
    }
    tx.set(db.collection('jobBilling').doc(jobRef.id), { ...billing, consumablePrices });
    tx.update(quoteRef, {
      status: 'Accepted', acceptedAt: now, acceptedBy: client.email, acceptedByName: client.user.displayName || '', jobId: jobRef.id, updatedBy: client.email, updatedAt: now,
      termsAcceptance: quoteTermsReceipt(quote, { client, quoteId, now }),
    });
  });

  await addAuditEntry({ entityType: 'quote', jobId: jobRef.id, quoteId, action: 'quoteAccepted' }, client.email);
  return { jobId: jobRef.id };
});

// Staff hear when a client asks for a new time
exports.notifyAdminsOnRescheduleRequest = onDocumentCreated('rescheduleRequests/{requestId}', async (event) => {
  if (await skipDuringDemoReset(event)) return null;
  const request = event.data.data();
  await addAuditEntry({
    entityType: 'job', jobId: request.jobId, action: 'rescheduleRequested', details: { note: request.note || '', preferredFor: auditValue(request.preferredFor) },
  }, request.createdBy);
  await notifyAdmins(request.jobId, {
    title: 'Client asked to reschedule',
    body: String(request.note || '').slice(0, 120) || 'Open the app for details',
    tag: `reschedule-${event.params.requestId}`,
  });
  return null;
});

// Clients hear the outcome of their reschedule request by email
exports.emailClientOnRescheduleDecision = onDocumentUpdated(
  {
    document: 'rescheduleRequests/{requestId}',
    secrets: [emailjsServiceId, emailjsTemplateId, emailjsPublicKey, emailjsPrivateKey],
  },
  async (event) => {
    const before = event.data.before.data();
    const after = event.data.after.data();
    if (before.status !== 'Open' || after.status === 'Open' || !after.clientEmail) return;

    const jobSnap = await getFirestore().collection('jobs').doc(after.jobId).get();
    const job = jobSnap.data() || {};
    if (!jobSnap.exists || job.isTestData === true) return;
    const start = job.scheduledFor?.toDate ? job.scheduledFor.toDate() : null;
    const when = start
      ? start.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' })
      : '';
    const approved = after.status === 'Approved';
    try {
      await sendRoutedEmail(job, 'operational',
        emailjsServiceId.value().trim(),
        emailjsTemplateId.value().trim(),
        emailjsPublicKey.value().trim(),
        emailjsPrivateKey.value().trim(),
        {
          to_name:        job.client || 'Valued Customer',
          job_status:     approved ? 'Rescheduled' : 'Reschedule declined',
          job_task:       job.task || '',
          job_location:   job.location || '',
          tech_name:      job.assignedTechName || '',
          status_message: approved
            ? `Your reschedule request was approved. New time: ${when || 'to be confirmed'}.`
            : 'Your reschedule request could not be approved. Please contact us to discuss other times.',
          job_id:         after.jobId,
        },
      );
    } catch (err) {
      console.error(`Reschedule email failed for request ${event.params.requestId}:`, err.message);
    }
  },
);

// Clients pay the full open balance; Stripe Checkout collects the card and the webhook records it
exports.createPaymentCheckout = onCall({ secrets: [stripeSecretKey] }, async (request) => {
  const client = await requireClientApprover(request, 'Only verified clients can pay online.');
  const jobId = String(request.data?.jobId || '').trim();
  if (!jobId) throw new HttpsError('invalid-argument', 'Missing job.');
  const snap = await getFirestore().collection('jobs').doc(jobId).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Job not found.');
  const job = snap.data();
  if (!ownsRecord(client.user, client.email, job)) throw new HttpsError('permission-denied', 'This job is not yours.');

  const { billing, balance } = await getInvoiceBalance(jobId);
  if (job.isTestData === true) throw new HttpsError('failed-precondition', 'Test data cannot be paid.');
  if (!invoiceIdentityMatches(billing.billingSnapshot, { companyId: client.user.companyId || '', email: normalizeEmail(client.email) })) {
    throw new HttpsError('permission-denied', 'Invoice ownership requires administrative review.');
  }
  const balanceCents = Math.round(balance * 100);
  const problem = checkoutProblem({ job, balanceCents });
  if (problem) throw new HttpsError('failed-precondition', problem);

  // Outside production, Stripe is never contacted; the payment is simulated instead.
  if (!isLive()) return simulateCheckoutPayment({ payer: client, jobRef: snap.ref, jobId, balanceCents });

  const db = getFirestore();
  const billingRef = db.collection('jobBilling').doc(jobId);
  const stripe = new Stripe(stripeSecretKey.value());
  const openCheckout = await claimCheckout(billingRef);
  try {
    let previous = null;
    if (openCheckout.sessionId) {
      previous = await stripe.checkout.sessions.retrieve(openCheckout.sessionId);
      const paymentRecorded = (await snap.ref.collection('payments').doc(`stripe_${previous.id}`).get()).exists;
      const action = checkoutAction(previous, {
        amountCents: balanceCents,
        samePayer: previous.metadata?.paidByUid === client.uid,
        paymentRecorded,
        paymentFailed: openCheckout.paymentFailed === true || (await bankTransferFailed(stripe, previous)),
      });
      if (action === 'reuse') {
        await releaseCheckout(billingRef);
        return { url: previous.url };
      }
      if (action === 'block') {
        throw new HttpsError('failed-precondition', 'A payment for this invoice is already processing. Your balance will update once it posts.');
      }
      if (action === 'expire') await stripe.checkout.sessions.expire(previous.id);
    }

    const contactContext = effectiveDeliveryContext(await readContactContext(db, job), billing);
    // Existing sessions are reused above without modification. New sessions use
    // the verified billing mailbox when configured; payer metadata stays the login.
    if (contactContext.blocked || !invoiceIdentityMatches(billing.billingSnapshot, contactContext)) {
      throw new HttpsError('failed-precondition', 'Invoice ownership requires administrative review.');
    }
    const billingEmail = notificationRecipients(contactContext, 'billing')[0] || client.email;
    const session = await stripe.checkout.sessions.create(
      checkoutSessionParams({ jobId, job, amountCents: balanceCents, payer: client, billingEmail }),
      { idempotencyKey: `checkout-${jobId}-${client.uid}-${balanceCents}-${previous?.id || 'none'}-${Math.floor(Date.now() / (10 * 60 * 1000))}` },
    );
    // An idempotent replay can return a session that has already settled; the client should retry in a few minutes
    if (session.status !== 'open') throw new HttpsError('unavailable', 'Please try again in a few minutes.');
    await billingRef.update({ openCheckout: { sessionId: session.id } });
    return { url: session.url };
  } catch (err) {
    await releaseCheckout(billingRef);
    throw err;
  }
});

// Only one request at a time may decide and create a checkout session for an invoice
const CHECKOUT_LOCK_MS = 60 * 1000;

async function claimCheckout(billingRef) {
  return getFirestore().runTransaction(async (tx) => {
    const openCheckout = (await tx.get(billingRef)).data()?.openCheckout || {};
    if (Date.now() - (toMillisValue(openCheckout.lockedAt) ?? 0) < CHECKOUT_LOCK_MS) {
      throw new HttpsError('failed-precondition', 'Your payment is already being prepared. Please try again in a moment.');
    }
    tx.update(billingRef, { 'openCheckout.lockedAt': FieldValue.serverTimestamp() });
    return openCheckout;
  });
}

async function releaseCheckout(billingRef) {
  await billingRef.update({ 'openCheckout.lockedAt': FieldValue.delete() }).catch(() => {});
}

// Demo / emulator checkout: records the payment the Stripe webhook would have recorded,
// tagged demo: true, so the balance and paid state update immediately. No Stripe call.
async function simulateCheckoutPayment({ payer, jobRef, jobId, balanceCents }) {
  const billingRef = getFirestore().collection('jobBilling').doc(jobId);
  await claimCheckout(billingRef);
  try {
    await jobRef.collection('payments').add({
      ...demoPaymentRecord({ balanceCents }),
      recordedAt: FieldValue.serverTimestamp(),
      recordedBy: 'demo-simulation',
      paidBy: payer.email,
      paidByUid: payer.uid,
      voided: false,
    });
  } finally {
    await releaseCheckout(billingRef);
  }
  const amount = balanceCents / 100;
  await outbound.simulate('payment', {
    summary: `Payment of $${amount.toFixed(2)} simulated — no card charged`,
    recipientUids: [payer.uid],
  });
  await notifyAdmins(jobId, {
    title: 'Online payment received',
    body: `$${amount.toFixed(2)} paid by card (simulated)`,
    tag: `payment-demo-${jobId}`,
  });
  return { simulated: true, amount };
}

// A bank transfer that failed leaves the session complete and unpaid, and its payment intent needs a new method
async function bankTransferFailed(stripe, session) {
  if (session.status !== 'complete' || session.payment_status !== 'unpaid' || !session.payment_intent) return false;
  const intent = await stripe.paymentIntents.retrieve(session.payment_intent);
  return intent.status === 'requires_payment_method';
}

async function paymentMethodTypeOf(stripe, session) {
  const intent = await stripe.paymentIntents.retrieve(session.payment_intent, { expand: ['payment_method'] });
  return intent.payment_method?.type || 'card';
}

// Returns true only the first time a session is recorded, so Stripe retries never double-count
async function recordCheckoutPayment(session, paymentMethodType) {
  const jobId = session.metadata?.jobId || session.client_reference_id;
  if (!jobId) return false;
  const db = getFirestore();
  const jobRef = db.collection('jobs').doc(jobId);
  const paymentRef = jobRef.collection('payments').doc(`stripe_${session.id}`);
  return db.runTransaction(async (tx) => {
    const [jobSnap, existing] = await Promise.all([tx.get(jobRef), tx.get(paymentRef)]);
    if (!jobSnap.exists) throw new Error(`Paid job ${jobId} not found`);
    if (existing.exists) return false;
    tx.set(paymentRef, {
      ...paymentFromCheckoutSession(session, paymentMethodType),
      recordedAt: FieldValue.serverTimestamp(),
      recordedBy: 'stripe',
      voided: false,
    });
    return true;
  });
}

exports.stripeWebhook = onRequest({ invoker: 'public', secrets: [stripeSecretKey, stripeWebhookSecret] }, async (req, res) => {
  if (rejectUnlessLive(res)) return;
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  const stripe = new Stripe(stripeSecretKey.value());
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.rawBody, req.get('stripe-signature'), stripeWebhookSecret.value());
  } catch {
    res.status(400).send('Invalid signature');
    return;
  }
  const session = event.data.object;
  const jobId = session.metadata?.jobId || session.client_reference_id;
  if (event.type === 'checkout.session.async_payment_failed') {
    await getFirestore().collection('jobBilling').doc(jobId).update({ 'openCheckout.paymentFailed': true }).catch((err) => {
      if (err.code !== 5) throw err;
      console.warn('Bank payment failed for a job with no billing record', jobId);
    });
    await notifyAdmins(jobId, {
      title: 'Bank payment failed',
      body: 'A bank transfer for an invoice did not clear.',
      tag: `payment-failed-${session.id}`,
    });
  } else if (
    (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') &&
    session.payment_status === 'paid'
  ) {
    const methodType = await paymentMethodTypeOf(stripe, session);
    if (await recordCheckoutPayment(session, methodType)) {
      const { amount, method } = paymentFromCheckoutSession(session, methodType);
      await notifyAdmins(jobId, {
        title: 'Online payment received',
        body: `$${amount.toFixed(2)} paid by ${method === 'ach' ? 'bank transfer' : 'card'}`,
        tag: `payment-${session.id}`,
      });
    }
  }
  res.json({ received: true });
});

// Mirrors users/{uid}.role into the Auth token so security rules can read it without get() calls
exports.syncRoleClaim = onDocumentWritten('users/{uid}', async (event) => {
  const uid = event.params.uid;
  const role = event.data.after.exists ? event.data.after.data().role || null : null;

  const user = await getAuth().getUser(uid).catch((err) => {
    if (err.code === 'auth/user-not-found') return null;
    throw err;
  });
  if (!user || (user.customClaims?.role ?? null) === role) return null;

  const claims = { ...(user.customClaims || {}) };
  if (role) claims.role = role;
  else delete claims.role;
  await getAuth().setCustomUserClaims(uid, claims);
  return null;
});

// ── Website form → Firestore job ──────────────────────────────────────────────
// Called by your business website's contact/service form.
// Replace the cors origin with your website's actual domain for tighter security.
// ── Audit log: job changes and payment events, written server-side and readable by admins only ──
// The company ID goes with companyName; the sign-off stamp repeats the entry for the sign-off itself
const AUDIT_IGNORED_JOB_FIELDS = ['companyId', 'clientSignedOffBy', 'clientSignedOffName', 'clientSignedOffAt', 'updatedAt', 'updatedBy', 'photoCounts', 'lastMessageAt', 'lastMessageBy', 'lastClientMessageAt', 'lastClientMessageBy', 'responseTimer'];
const AUDIT_DETAIL_FIELDS = ['client', 'task', 'status', 'scheduledFor'];

function auditValue(value) {
  if (value === undefined) return null;
  if (value && typeof value.toDate === 'function') return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (value === null || typeof value !== 'object') return value;
  return '(object)';
}

// Who acted: their verified email, plus their name as it was at the time (it outlives the account)
async function auditActor(email) {
  if (!email) return { actorEmail: null, actorName: null };
  const snap = await getFirestore().collection('users').where('email', '==', email).limit(1).get();
  return { actorEmail: email, actorName: snap.docs[0]?.get('displayName') || null };
}

async function addAuditEntry(entry, actorEmail) {
  await getFirestore().collection('auditLog').add({ ...entry, ...(await auditActor(actorEmail)), createdAt: FieldValue.serverTimestamp() });
}

function auditDetails(data) {
  return Object.fromEntries(AUDIT_DETAIL_FIELDS.map((field) => [field, auditValue(data[field])]));
}

exports.auditJobWrites = onDocumentWritten('jobs/{jobId}', async (event) => {
  if (await skipDuringDemoReset(event)) return null;
  const before = event.data.before.exists ? event.data.before.data() : null;
  const after = event.data.after.exists ? event.data.after.data() : null;
  const base = { entityType: 'job', jobId: event.params.jobId };

  if (!before && after) {
    await addAuditEntry({ ...base, action: 'created', details: auditDetails(after) }, after.updatedBy);
    return null;
  }
  if (before && !after) {
    // Deletes are preceded by a client stamp of updatedBy, so the last editor is recorded
    await addAuditEntry({ ...base, action: 'deleted', details: auditDetails(before) }, before.updatedBy);
    return null;
  }

  const changes = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    if (AUDIT_IGNORED_JOB_FIELDS.includes(key)) continue;
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
    changes[key] = { from: auditValue(before[key]), to: auditValue(after[key]) };
  }
  if (Object.keys(changes).length === 0) return null;

  // Client writes always bump updatedAt together with updatedBy; server writes leave both alone
  const clientWrite = auditValue(before.updatedAt) !== auditValue(after.updatedAt);
  await addAuditEntry({ ...base, action: 'updated', changes }, clientWrite ? after.updatedBy : null);
  return null;
});

exports.auditPaymentWrites = onDocumentWritten('jobs/{jobId}/payments/{paymentId}', async (event) => {
  if (await skipDuringDemoReset(event)) return null;
  const before = event.data.before.exists ? event.data.before.data() : null;
  const after = event.data.after.exists ? event.data.after.data() : null;
  if (!after) return null;

  const base = { entityType: 'payment', jobId: event.params.jobId, paymentId: event.params.paymentId };
  if (!before) {
    // Online payments name the person who paid; the rest, the admin who recorded them
    await addAuditEntry({
      ...base,
      action: after.paidBy ? 'paid' : 'recorded',
      details: { amount: after.amount, method: after.method, reference: after.reference || '' },
    }, after.paidBy || after.recordedBy);
  } else if (!before.voided && after.voided) {
    await addAuditEntry({
      ...base,
      action: 'voided',
      details: { amount: after.amount, method: after.method, reason: after.voidReason || '' },
    }, after.voidedBy);
  }
  return null;
});

// Staff-only serial number lookup; returns just the fields asset history needs, including completed visits
exports.lookupAssetHistory = onCall(async (request) => {
  const role = request.auth?.token?.role;
  if (!['admin', 'adminAssistant'].includes(role)) {
    throw new HttpsError('permission-denied', 'Staff only.');
  }
  const serialNumber = String(request.data?.serialNumber || '').trim();
  if (!serialNumber || serialNumber.length > 64) {
    throw new HttpsError('invalid-argument', 'Enter a serial number.');
  }

  const snapshot = await getFirestore().collection('jobs').where('serialNumber', '==', serialNumber).get();
  const toIso = (value) => (value?.toDate ? value.toDate().toISOString() : null);
  const visits = snapshot.docs.map((doc) => {
    const job = doc.data();
    return {
      id: doc.id,
      client: job.client || '',
      location: job.location || '',
      task: job.task || '',
      details: job.details || '',
      status: job.status || '',
      assignedTechName: job.assignedTechName || '',
      createdAt: toIso(job.createdAt),
      scheduledFor: toIso(job.scheduledFor),
      completedAt: toIso(job.completedAt),
    };
  }).sort((a, b) => (b.scheduledFor || b.createdAt || '').localeCompare(a.scheduledFor || a.createdAt || ''));

  return { serialNumber, visits };
});

exports.pruneWebsiteIntakeLimits = onSchedule(
  { schedule: 'every day 03:17', timeZone: 'America/Los_Angeles' },
  async () => {
    const db = getFirestore();
    const cutoff = Date.now() - WEBSITE_INTAKE_WINDOW_MS;
    let snap;
    do {
      snap = await db.collection('websiteIntakeLimits').where('windowStartMs', '<', cutoff).limit(500).get();
      if (snap.empty) break;
      const batch = db.batch();
      snap.docs.forEach((doc) => batch.delete(doc.ref));
      await batch.commit();
    } while (snap.size === 500);
  },
);

const { validateReview, toPublicReview } = require('./reviews');
const { googleReviewsFromPlace, fetchGooglePlace } = require('./googleReviews');
const WEBSITE_ORIGINS = ['https://www.siliconvalleysmarthands.com', 'https://sv-smart-hands-website-dbc85.web.app'];

exports.submitWebsiteReview = onRequest({ invoker: 'public', cors: WEBSITE_ORIGINS, secrets: [turnstileSecretKey] }, async (req, res) => {
  if (rejectUnlessLive(res)) return;
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const db = getFirestore();
  if (!(await websiteIntakeAllowed(db, req))) {
    return res.status(429).json({ error: 'Too many requests. Please try again later.' });
  }
  const body = req.body || {};
  if (!(await turnstileVerified(body.turnstileToken, req))) {
    return res.status(403).json({ error: 'Verification failed. Please try again.' });
  }
  const { review, error } = validateReview(body);
  if (error) {
    return res.status(400).json({ error });
  }
  await db.collection('reviews').add({ ...review, status: 'pending', createdAt: FieldValue.serverTimestamp() });
  return res.status(200).json({ ok: true });
});

async function loadGoogleReviews() {
  const placeId = googlePlaceId.value().trim();
  if (!placeId) return { reviews: [], summary: null };
  if (googleReviewsCache.data && Date.now() - googleReviewsCache.at < GOOGLE_CACHE_MS) return googleReviewsCache.data;
  try {
    const { simulated, result: place } = await outbound.send(
      'external_fetch',
      { summary: 'Google Places reviews lookup' },
      () => fetchGooglePlace(googlePlacesApiKey.value().trim(), placeId),
    );
    if (simulated) return { reviews: [], summary: null };
    const data = googleReviewsFromPlace(place);
    googleReviewsCache = { at: Date.now(), data };
    return data;
  } catch (err) {
    console.error('Google reviews unavailable:', err.message);
    return { reviews: [], summary: null };
  }
}

exports.listApprovedReviews = onRequest({ invoker: 'public', cors: WEBSITE_ORIGINS, secrets: [googlePlacesApiKey, googlePlaceId] }, async (req, res) => {
  if (rejectUnlessLive(res)) return;
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const snap = await getFirestore().collection('reviews').where('status', '==', 'approved').limit(50).get();
  const website = snap.docs
    .map((doc) => toPublicReview(doc.id, doc.data()))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 12);
  const google = await loadGoogleReviews();
  res.set('Cache-Control', 'public, max-age=300');
  return res.status(200).json({ reviews: [...website, ...google.reviews], google: google.summary });
});

exports.createJobFromWebsite = onRequest({ invoker: 'public', cors: ['https://www.siliconvalleysmarthands.com'], secrets: [turnstileSecretKey] }, async (req, res) => {
  if (rejectUnlessLive(res)) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!req.is('application/json')) return res.status(415).json({ error: 'JSON required' });

  const db = getFirestore();
  const body = req.body || {};
  const validationError = validateWebsiteIntake(body);
  if (validationError) return res.status(400).json({ error: validationError });
  const version2 = Boolean(body.submissionId);
  try {
    if (!(await websiteIntakeAllowed(db, req))) {
      return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }
    if (!(await turnstileVerified(body.turnstileToken, req, version2 ? 'service_request' : undefined))) {
      return res.status(403).json({ error: 'Verification failed. Please try again.' });
    }

    const data = canonicalIntake(body);
    const { operational, suggestion } = splitIntakeBilling(data);
    // Never create a customer-visible job directly from unauthenticated input.
    const intakeRef = db.collection('websiteIntakes').doc();
    const receiptRef = version2 ? db.collection('websiteIntakeReceipts').doc(body.submissionId.toLowerCase()) : null;
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
    const consent = consentRecord(data, FieldValue.serverTimestamp());
    const now = Date.now();
    const delivery = initialDelivery(now);
    const stats = db.collection('websiteIntakeStats').doc('summary');
    const result = await db.runTransaction(async (tx) => {
      if (receiptRef) {
        const receipt = await tx.get(receiptRef);
        if (receipt.exists) {
          if (receipt.get('fingerprint') !== fingerprint) return { conflict: true };
          return { jobId: receipt.get('jobId') };
        }
      }
      tx.create(intakeRef, { ...operational, status: 'Pending review', createdAt: FieldValue.serverTimestamp(),
        delivery, deliveryDueAt: deliveryDueAt(delivery) });
      if (suggestion) tx.create(db.collection('websiteIntakeBilling').doc(intakeRef.id), {
        ...suggestion, verified: false, createdAt: FieldValue.serverTimestamp(),
      });
      if (consent) tx.create(db.collection('smsConsents').doc(intakeRef.id), consent);
      if (receiptRef) tx.create(receiptRef, { jobId: intakeRef.id, fingerprint, createdAt: FieldValue.serverTimestamp() });
      tx.set(stats, { received: FieldValue.increment(1) }, { merge: true });
      // Keep the v2 response contract for cached and deployed website builds.
      return { jobId: intakeRef.id };
    });
    if (result.conflict) return res.status(409).json({ error: 'Request reference already used for different details' });
    return res.status(200).json({ success: true, jobId: result.jobId, intakeVersion: version2 ? 2 : 1 });
  } catch (err) {
    console.error('createJobFromWebsite failed:', err.message);
    return res.status(500).json({ error: 'Failed to record request. Please try again.' });
  }
});

// The v2 website no longer sends email from the browser. Only send minimal
// acknowledgment/alert text; never echo unverified scope to a supplied email.
exports.emailWebsiteIntake = onDocumentCreated({
  document: 'jobs/{jobId}',
  secrets: [emailjsServiceId, emailjsTemplateId, emailjsPublicKey, emailjsPrivateKey],
}, async (event) => {
  if (!isLive() || !event.data) return;
  const job = event.data.data();
  if (job.source !== 'website' || job.websiteIntakeVersion !== 2) return;
  const jobId = event.params.jobId;
  const db = getFirestore();
  const marker = db.collection('websiteIntakeEmailClaims').doc(jobId);
  const reserved = await db.runTransaction(async (tx) => {
    if ((await tx.get(marker)).exists) return false;
    tx.create(marker, { createdAt: FieldValue.serverTimestamp() });
    return true;
  });
  if (!reserved) return;
  const templates = await configuredOperationalTemplates(db, emailjsTemplateId.value().trim());
  const send = (channel, email, name, status, message) => sendEmailJs(
    emailjsServiceId.value().trim(), templates[channel],
    emailjsPublicKey.value().trim(), emailjsPrivateKey.value().trim(),
    { to_email: email, to_name: name, job_status: status, job_task: 'Website service request',
      job_location: 'Pending review', tech_name: 'Not assigned', status_message: message, job_id: jobId }
  );
  const outcomes = await Promise.allSettled([
    send('customer', job.clientEmail, 'Customer', 'Request received', 'We received your request. Availability, pricing and dispatch are subject to review and confirmation.'),
    send('management', 'info@siliconvalleysmarthands.com', 'SVSH management', 'New website request', 'A new public request is pending review in SV Smart Aide. Open the app to review the details.'),
  ]);
  await marker.update({ customerEmail: outcomes[0].status, ownerEmail: outcomes[1].status, completedAt: FieldValue.serverTimestamp() });
  if (outcomes.some((outcome) => outcome.status === 'rejected')) console.error('Website intake email delivery failed', jobId);
});

// Staff-only disposition. Association is explicit, transactional, and admin-only.
exports.resolveWebsiteIntake = onCall(async (request) => {
  if (request.auth?.token?.role !== 'admin' || request.auth.token.email_verified !== true) {
    throw new HttpsError('permission-denied', 'Verified administrators only.');
  }
  const { intakeId, action, verifiedClientEmail, confirmed } = request.data || {};
  if (typeof intakeId !== 'string' || !/^[A-Za-z0-9]{20}$/.test(intakeId) || !['approve', 'decline'].includes(action)) {
    throw new HttpsError('invalid-argument', 'Invalid intake decision.');
  }
  const email = normalizeEmail(verifiedClientEmail);
  if (action === 'approve' && (confirmed !== true || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)) {
    throw new HttpsError('invalid-argument', 'Verify and confirm the intended client email first.');
  }
  const db = getFirestore();
  const intakeRef = db.collection('websiteIntakes').doc(intakeId);
  const jobRef = db.collection('jobs').doc(intakeId);
  const stats = db.collection('websiteIntakeStats').doc('summary');
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(intakeRef);
    if (!snap.exists) throw new HttpsError('not-found', 'Request not found.');
    const data = snap.data();
    if (data.isTestData === true) throw new HttpsError('failed-precondition', 'Synthetic requests cannot be approved.');
    if (data.status !== 'Pending review') {
      if (data.status === 'Approved' && action === 'approve') return { jobId: data.jobId, status: data.status };
      if (data.status === 'Declined' && action === 'decline') return { status: data.status };
      throw new HttpsError('failed-precondition', 'Request already resolved.');
    }
    const audit = { resolvedBy: request.auth.token.email, resolvedAt: FieldValue.serverTimestamp() };
    if (action === 'decline') {
      tx.update(intakeRef, { ...audit, status: 'Declined' });
      tx.set(stats, { declined: FieldValue.increment(1) }, { merge: true });
      return { status: 'Declined' };
    }
    const matches = await tx.get(db.collection('users').where('email', '==', email).limit(2));
    if (matches.size > 1 || (matches.size === 1 && matches.docs[0].get('role') !== 'client')) {
      throw new HttpsError('failed-precondition', 'Choose a verified client contact, not a staff account.');
    }
    const account = matches.docs[0]?.data();
    let company = {};
    if (account?.companyId) {
      const companySnap = await tx.get(db.collection('companies').doc(account.companyId));
      if (!companySnap.exists) throw new HttpsError('failed-precondition', 'Client company not found.');
      company = { companyId: account.companyId, companyName: companySnap.get('name') };
    }
    const window = requestedWindow(data);
    // The requested window is a preference only, never an automatically booked appointment.
    tx.create(jobRef, {
      client: data.fullName, clientCompany: data.companyName, clientEmail: email,
      clientPhone: data.phone, location: data.location, rawLocation: data.location,
      lat: null, lng: null, task: data.serviceType,
      details: [data.scopeOfWork, window && 'Requested service window: ' + window].filter(Boolean).join('\n'),
      urgency: data.urgencyLevel, serialNumber: '', scheduledFor: null,
      status: 'Pending', assignedTechName: '', assignedTechEmail: '',
      assignedTechDistanceMiles: null, assignedTechDistanceKm: null, billingMigrated: true,
      invoiceSent: false, clientSignedOff: false, source: 'website', websiteIntakeVersion: 3,
      createdAt: FieldValue.serverTimestamp(), updatedBy: request.auth.token.email, ...company,
    });
    tx.update(intakeRef, { ...audit, status: 'Approved', jobId: jobRef.id, verifiedClientEmail: email });
    tx.set(stats, { approved: FieldValue.increment(1) }, { merge: true });
    return { jobId: jobRef.id, status: 'Approved' };
  });
});

// Durable per-recipient queue; a retry never resends a successful recipient.
// Only confirmed provider rate limits retry automatically; ambiguous results
// are exposed for management review rather than risking duplicate messages.
async function processWebsiteIntakeDelivery(ref, channels = DELIVERY_CHANNELS) {
  if (!isLive() && !isDemo()) return;
  const db = getFirestore();
  const templates = isLive() ? await configuredOperationalTemplates(db, emailjsTemplateId.value().trim()) : null;
  await Promise.allSettled(channels.map(async (channel) => {
    const token = crypto.randomUUID();
    const claimed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const data = snap.data();
      if (data.isTestData === true) return null;
      const delivery = { ...data.delivery };
      const next = claimIntakeDelivery(data, channel, Date.now(), token);
      if (!next) return null;
      delivery[channel] = next;
      tx.update(ref, { delivery, deliveryDueAt: deliveryDueAt(delivery) });
      return next.state === 'sending' ? data : null;
    });
    if (!claimed) return;
    const customer = channel === 'customer';
    let outcome = 'sent';
    try {
      if (!isLive()) {
        // Demo recovery uses the outbound guard; never access real provider credentials.
        await outbound.simulate('email', { summary: 'Website intake recovery (simulated)',
          recipientEmails: [websiteDeliveryRecipient(claimed, channel)] });
        outcome = 'simulated';
      } else await sendEmailJs(
        emailjsServiceId.value().trim(), templates[customer ? 'customer' : 'management'],
        emailjsPublicKey.value().trim(), emailjsPrivateKey.value().trim(), {
          to_email: websiteDeliveryRecipient(claimed, channel),
          to_name: customer ? 'Customer' : 'SVSH management',
          job_status: customer ? 'Request received' : 'New website request',
          // No unverified location, scope or client identity in outgoing email.
          job_task: 'Website service request', job_location: 'Pending review', tech_name: 'Not assigned',
          status_message: customer
            ? 'We received your request. Availability, pricing and dispatch are subject to review and confirmation.'
            : 'A new public request is pending review in SV Smart Aide. Open the app to review the details.',
          job_id: ref.id,
        });
    } catch (err) {
      outcome = websiteDeliveryOutcome(err);
      console.error('Website intake notification failed', ref.id, channel, outcome);
    }
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists || snap.get('isTestData') === true) return;
      const delivery = { ...snap.get('delivery') };
      const next = completeDelivery(delivery[channel], token, outcome, Date.now());
      if (!next) return;
      delivery[channel] = next;
      tx.update(ref, { delivery, deliveryDueAt: deliveryDueAt(delivery) });
    });
  }));
}

// Recovery decisions are transactional and audited, with no caller-supplied
// destination or content. The live scheduler, not the callable, sends queued retries.
exports.reviewWebsiteIntakeDelivery = onCall(async request => {
  requireVerifiedAdmin(request);
  if (!isLive() && !isDemo()) throw new HttpsError('failed-precondition', 'Unsupported project.');
  const { channel, action, revision, recipient, confirmed } = request.data || {};
  const intakeId = requiredDocumentId(request.data?.intakeId);
  if (!DELIVERY_CHANNELS.includes(channel) || !['retry', 'close'].includes(action) ||
      !Number.isSafeInteger(revision) || revision < 0 || confirmed !== true ||
      (action === 'retry' && (typeof recipient !== 'string' || recipient.length > 254))) {
    throw new HttpsError('invalid-argument', 'Confirm the delivery recovery decision.');
  }
  const db = getFirestore();
  const ref = db.collection('websiteIntakes').doc(intakeId);
  const audit = db.collection('auditLog').doc();
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'Website request not found.');
    const intake = snap.data();
    const next = reviewIntakeDelivery(intake, { channel, action, revision, recipient }, Date.now());
    if (!next) throw new HttpsError('failed-precondition', 'Delivery changed or is ineligible. Refresh and review again.');
    const delivery = { ...intake.delivery, [channel]: next };
    tx.update(ref, { delivery, deliveryDueAt: deliveryDueAt(delivery) });
    tx.create(audit, { entityType: 'intake', action: action === 'retry' ? 'notificationRetryQueued' : 'notificationReviewClosed',
      actorEmail: request.auth.token.email, createdAt: FieldValue.serverTimestamp(),
      details: { recordId: intakeId, channel, previousState: intake.delivery[channel].state,
        attemptCount: Number.isSafeInteger(next.attempts) ? next.attempts : null, revision: next.revision } });
  });
  // Demo has no live intake scheduler: exercise the single claimed recipient
  // using the existing simulated-send outbox. Never run this branch in production.
  if (isDemo() && action === 'retry') await processWebsiteIntakeDelivery(ref, [channel]);
  return { ok: true };
});

exports.notifyWebsiteIntake = onDocumentCreated({
  document: 'websiteIntakes/{intakeId}',
  secrets: [emailjsServiceId, emailjsTemplateId, emailjsPublicKey, emailjsPrivateKey],
}, async (event) => {
  if (!isLive() || !event.data) return;
  await Promise.allSettled([
    processWebsiteIntakeDelivery(event.data.ref),
    notifyAdmins('', { title: 'New website request', body: 'Open the Incoming requests tab to review.', tag: 'intake-' + event.params.intakeId }),
  ]);
});

exports.retryWebsiteIntakeEmails = onSchedule({
  schedule: 'every 5 minutes',
  secrets: [emailjsServiceId, emailjsTemplateId, emailjsPublicKey, emailjsPrivateKey],
}, async () => {
  if (!isLive()) return;
  const due = await getFirestore().collection('websiteIntakes')
    .where('deliveryDueAt', '>', 0).where('deliveryDueAt', '<=', Date.now()).limit(20).get();
  await Promise.allSettled(due.docs.map(doc => processWebsiteIntakeDelivery(doc.ref)));
});

// ── Demo project only: gated persona sign-in and data reset ─────────────────────
// Exported only when deploying to the demo project (the Firebase CLI passes GCLOUD_PROJECT to
// function discovery), and every handler re-checks isDemo() at runtime. Production never has them.

const runDemoReset = (reason) => resetDemoData({
  db: getFirestore(),
  auth: getAuth(),
  bucket: getStorage().bucket(),
  projectId: currentProjectId(),
  reason,
});

// The first successful access code on a fresh demo project seeds it.
async function ensureDemoSeeded() {
  const lock = (await getFirestore().doc(RESET_DOC).get()).data();
  if (lock?.lastResetAt) return;
  try {
    await runDemoReset('bootstrap');
  } catch (err) {
    if (/already running/.test(err.message)) throw new HttpsError('unavailable', 'Demo data is being prepared. Try again in a minute.');
    throw err;
  }
}

if (isDemo()) {
  // Declared here, not at the top level: firebase-functions registers every declared secret when the
  // file loads, and the Firebase CLI then requires it in Secret Manager. Production has no such secret.
  const demoAccessCode = defineSecret('DEMO_ACCESS_CODE');

  // Shared access code -> persona list (no persona) or a custom sign-in token (persona key).
  exports.demoSignIn = onCall({ secrets: [demoAccessCode], timeoutSeconds: 300, maxInstances: 5 }, async (request) => {
    if (!isDemo()) throw new HttpsError('not-found', 'Not found.');
    const parsed = parseDemoSignInRequest(request.data);
    if (parsed.error) throw new HttpsError('invalid-argument', parsed.error);

    const db = getFirestore();
    const limitRef = db.collection('demoAccessLimits').doc(clientIpKey(websiteClientIp(request.rawRequest)));
    const status = lockoutStatus((await limitRef.get()).data(), Date.now());
    if (status.blocked) {
      throw new HttpsError('resource-exhausted', `Too many incorrect codes. Try again in ${Math.ceil(status.retryAfterMs / 60000)} minutes.`);
    }
    if (!codesMatch(parsed.accessCode, demoAccessCode.value())) {
      await db.runTransaction(async (tx) => {
        tx.set(limitRef, stateAfterFailure((await tx.get(limitRef)).data(), Date.now()));
      });
      throw new HttpsError('permission-denied', 'Incorrect demo access code.');
    }
    await limitRef.delete().catch(() => {});
    await ensureDemoSeeded();

    if (!parsed.persona) return { personas: publicPersonaList() };
    const persona = PERSONAS[parsed.persona];
    // Covers personas added after the last reset (the next reset recreates them anyway).
    await ensurePersonaReady({ db, auth: getAuth(), persona });
    // demoPersona lets the banner tell personas that share a role (the clients) apart.
    return { token: await getAuth().createCustomToken(persona.uid, { demoPersona: parsed.persona }) };
  });

  // Admin-only "Reset demo data" button.
  exports.resetDemoData = onCall({ timeoutSeconds: 540 }, async (request) => {
    if (!isDemo()) throw new HttpsError('not-found', 'Not found.');
    if (request.auth?.token?.role !== 'admin') throw new HttpsError('permission-denied', 'Only admins can reset demo data.');
    try {
      const counts = await runDemoReset('manual');
      return { ...counts, resetAt: new Date().toISOString() };
    } catch (err) {
      if (/already running/.test(err.message)) throw new HttpsError('failed-precondition', err.message);
      console.error('Demo reset failed:', err.message);
      throw new HttpsError('internal', 'Demo reset failed. Try again.');
    }
  });

  exports.nightlyDemoReset = onSchedule(
    { schedule: '0 2 * * *', timeZone: 'America/Los_Angeles', timeoutSeconds: 540 },
    async () => {
      if (!isDemo()) return;
      await runDemoReset('nightly');
    },
  );
}
