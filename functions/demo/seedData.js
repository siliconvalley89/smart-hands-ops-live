// Canonical fictional demo dataset, built relative to "now" so the scheduling board, SLA badges,
// today's jobs and payment reminders always look current. Pure: no Firestore or Storage access.
// Everything is invented: .example email domains, 555-01xx phone numbers, "(Demo)" company
// names, all-zero bank details, generated illustrations instead of photos.
const { PERSONAS, personaProfile } = require('./personas');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const companyOf = ({ companyId, companyName }) => ({ companyId, companyName });

const CLIENTS = Object.freeze({
  example: {
    client: 'Example Compute Co. (Demo)',
    clientEmail: PERSONAS.client.email,
    ...companyOf(PERSONAS.client),
    clientPhone: '(408) 555-0142',
    location: '2100 Example Pkwy, Santa Clara, CA (fictional)',
    lat: 37.3876,
    lng: -121.9636,
  },
  sample: {
    client: 'Sample Ridge Labs (Demo)',
    clientEmail: PERSONAS.clientSample.email,
    ...companyOf(PERSONAS.clientSample),
    clientPhone: '(669) 555-0117',
    location: '450 Sample Ridge Dr, San Jose, CA (fictional)',
    lat: 37.3702,
    lng: -121.9189,
  },
  placeholder: {
    client: 'Placeholder Colo Group (Demo)',
    clientEmail: 'noc@placeholder-colo.example',
    clientPhone: '(510) 555-0163',
    location: '88 Placeholder Ct, Fremont, CA (fictional)',
    lat: 37.4921,
    lng: -121.9442,
  },
});

const TECHS = Object.freeze({
  riley: { uid: PERSONAS.tech.uid, name: PERSONAS.tech.displayName, email: PERSONAS.tech.email, role: 'tech', phone: '(408) 555-0101', location: 'San Jose, CA', lat: 37.3382, lng: -121.8863 },
  morgan: { uid: PERSONAS.seniorConsultant.uid, name: PERSONAS.seniorConsultant.displayName, email: PERSONAS.seniorConsultant.email, role: 'seniorConsultant', phone: '(408) 555-0102', location: 'Sunnyvale, CA', lat: 37.3688, lng: -122.0363 },
  drew: { uid: 'demo-tech-2', name: 'Drew Field (Demo)', email: 'drew@sv-demo.example', role: 'tech', phone: '(408) 555-0103', location: 'Milpitas, CA', lat: 37.4323, lng: -121.8996 },
});

const PARTS = Object.freeze([
  { id: 'demo-part-sfp10g', name: 'SFP+ 10G SR optic', sku: 'DEMO-OPT-10GSR', onHand: 24, reorderPoint: 10 },
  { id: 'demo-part-cat6a', name: 'Cat6A patch cord, 3 ft', sku: 'DEMO-CBL-C6A3', onHand: 6, reorderPoint: 20 },
  { id: 'demo-part-cagenut', name: 'M6 cage nuts (bag of 50)', sku: 'DEMO-HW-M6CN', onHand: 40, reorderPoint: 10 },
  { id: 'demo-part-velcro', name: 'Hook-and-loop cable tie roll', sku: 'DEMO-CBL-VLCR', onHand: 3, reorderPoint: 5 },
  { id: 'demo-part-blank1u', name: '1U blanking panel', sku: 'DEMO-RCK-BLK1U', onHand: 15, reorderPoint: 8 },
  { id: 'demo-part-c13c14', name: 'C13 to C14 power cord, 2 m', sku: 'DEMO-PWR-C1314', onHand: 12, reorderPoint: 6 },
]);

// Generated files in functions/demo/media (see make-demo-photos.ps1 and make-demo-files.mjs).
const MEDIA = Object.freeze({
  cablingBefore: 'rack-cabling-before.jpg',
  cablingAfter: 'rack-cabling-after.jpg',
  installBefore: 'server-install-before.jpg',
  installAfter: 'server-install-after.jpg',
  panelBefore: 'patch-panel-before.jpg',
  panelAfter: 'patch-panel-after.jpg',
  rackElevation: 'rack-elevation-sample.pdf',
  accessChecklist: 'site-access-checklist-sample.pdf',
});

const SHARED_SERIAL = 'DEMO-SN-48213';
const SECOND_SERIAL = 'DEMO-SN-77310';
const HOURLY_RATE = 150;

const at = (nowMs, offsetMs) => new Date(nowMs + offsetMs);

// requestedBy names the client persona who asked for the work, when it isn't the company's main contact
function job({ id, nowMs, clientKey, requestedBy, status, techKey, task, details = '', serialNumber = '', createdOffset, scheduledOffset, durationHours = 2, extra = {} }) {
  const client = requestedBy ? { ...CLIENTS[clientKey], clientEmail: PERSONAS[requestedBy].email } : CLIENTS[clientKey];
  const tech = techKey ? TECHS[techKey] : null;
  const scheduledFor = at(nowMs, scheduledOffset);
  return {
    id,
    data: {
      ...client,
      rawLocation: client.location,
      task,
      details,
      serialNumber,
      status,
      assignedTechName: tech ? tech.name : '',
      assignedTechEmail: tech ? tech.email : '',
      assignedTechDistanceMiles: null,
      assignedTechDistanceKm: null,
      scheduledFor,
      scheduledEnd: new Date(scheduledFor.getTime() + durationHours * HOUR),
      createdByRole: 'admin',
      statusUpdatedByRole: 'admin',
      billingMigrated: true,
      invoiceSent: false,
      clientSignedOff: false,
      createdAt: at(nowMs, createdOffset),
      updatedBy: PERSONAS.admin.email,
      ...extra,
    },
  };
}

const checkedIn = (nowMs, inOffset, outOffset, client) => ({
  checkInAt: at(nowMs, inOffset),
  checkInLat: client.lat + 0.0003,
  checkInLng: client.lng - 0.0002,
  ...(outOffset === undefined ? {} : {
    checkOutAt: at(nowMs, outOffset),
    checkOutLat: client.lat + 0.0002,
    checkOutLng: client.lng - 0.0003,
  }),
});

const signedOff = (nowMs, offset) => ({
  status: 'Completed',
  clientSignedOff: true,
  adminSignedOff: true,
  adminSignedOffAt: at(nowMs, offset),
  completedAt: at(nowMs, offset),
  invoiceSent: true,
});

// A completed visit: checked in/out on the scheduled day, signed off and invoiced a day later.
const completed = (nowMs, dayOffset, hours, clientKey) => ({
  ...checkedIn(nowMs, dayOffset, dayOffset + hours * HOUR, CLIENTS[clientKey]),
  ...signedOff(nowMs, dayOffset + DAY),
});

function buildJobs(nowMs) {
  return [
    // Pending: awaiting dispatch (seeded jobs are never auto-assigned).
    job({ id: 'demo-job-01', nowMs, clientKey: 'sample', status: 'Pending', task: 'Install 2x 1U switches in cage 14', details: 'Customer-supplied hardware is at the loading dock.', createdOffset: -3 * HOUR, scheduledOffset: 2 * DAY, extra: { createdByRole: 'client', updatedBy: CLIENTS.sample.clientEmail, urgency: 'Standard' } }),
    job({ id: 'demo-job-02', nowMs, clientKey: 'placeholder', status: 'Pending', task: 'Trace and label 48 fiber runs', details: 'Submitted from the public website request form.', createdOffset: -50 * MIN, scheduledOffset: 3 * DAY, durationHours: 4, extra: { createdByRole: 'client', updatedBy: CLIENTS.placeholder.clientEmail, source: 'website', urgency: 'High' } }),
    job({ id: 'demo-job-12', nowMs, clientKey: 'example', status: 'Pending', task: 'Monthly preventive maintenance walk-through', details: 'Created from maintenance contract demo-contract-01.', createdOffset: -6 * HOUR, scheduledOffset: 4 * DAY, extra: { maintenanceContractId: 'demo-contract-01', updatedBy: 'maintenance-contract' } }),
    job({ id: 'demo-job-13', nowMs, clientKey: 'placeholder', status: 'Pending', task: 'Urgent: replace failed fan tray on core router', details: 'Router is running hot; spare fan tray is in the cage locker.', createdOffset: -25 * MIN, scheduledOffset: 1 * DAY, extra: { createdByRole: 'client', updatedBy: CLIENTS.placeholder.clientEmail, urgency: 'Urgent' } }),

    // Assigned / dispatched / en route / on site.
    job({ id: 'demo-job-03', nowMs, clientKey: 'example', requestedBy: 'clientTeamMember', status: 'Assigned', techKey: 'riley', task: 'Replace failed PSU on storage array', serialNumber: SHARED_SERIAL, createdOffset: -1 * DAY, scheduledOffset: 1 * DAY }),
    job({ id: 'demo-job-14', nowMs, clientKey: 'sample', status: 'Assigned', techKey: 'drew', task: 'Install structured cabling for new cage row D', details: 'From accepted quote demo-quote-03.', createdOffset: -3 * DAY, scheduledOffset: 2 * DAY + 3 * HOUR, durationHours: 6, extra: { source: 'quote', quoteId: 'demo-quote-03' } }),
    job({ id: 'demo-job-15', nowMs, clientKey: 'placeholder', status: 'Assigned', techKey: 'morgan', task: 'Firmware audit on 12 switches', serialNumber: SECOND_SERIAL, createdOffset: -2 * DAY, scheduledOffset: 5 * DAY, durationHours: 3 }),
    job({ id: 'demo-job-04', nowMs, clientKey: 'placeholder', status: 'Dispatched', techKey: 'morgan', task: 'Rack and stack 4 GPU servers', details: 'Two-person lift required. Rails in box 3.', createdOffset: -2 * DAY, scheduledOffset: 3 * HOUR, durationHours: 4 }),
    job({ id: 'demo-job-16', nowMs, clientKey: 'sample', status: 'Dispatched', techKey: 'drew', task: 'Swap failed drive in backup appliance', createdOffset: -1 * DAY, scheduledOffset: 6 * HOUR }),
    job({ id: 'demo-job-05', nowMs, clientKey: 'example', requestedBy: 'clientTeamManager', status: 'En Route', techKey: 'morgan', task: 'Swap 10G optics on core switch', createdOffset: -1 * DAY, scheduledOffset: 30 * MIN }),
    // Drew stays free for the next couple of hours, so a request created live gets auto-assigned.
    job({ id: 'demo-job-17', nowMs, clientKey: 'placeholder', status: 'Assigned', techKey: 'drew', task: 'Reseat PDU and verify A/B power', createdOffset: -20 * HOUR, scheduledOffset: 2 * DAY + 2 * HOUR }),
    // On site with only a "before" photo: the Technician role must add an "after" photo to check out.
    job({ id: 'demo-job-06', nowMs, clientKey: 'sample', status: 'On Site', techKey: 'riley', task: 'Cable re-dress and patch panel cleanup, row C', createdOffset: -2 * DAY, scheduledOffset: -2 * HOUR, durationHours: 3, extra: checkedIn(nowMs, -90 * MIN, undefined, CLIENTS.sample) }),

    // Ready for sign-off.
    job({ id: 'demo-job-07', nowMs, clientKey: 'example', status: 'Ready for Signoff', techKey: 'riley', task: 'Decommission 6 legacy 1U servers', details: 'Drives left with customer for destruction.', createdOffset: -3 * DAY, scheduledOffset: -6 * HOUR, durationHours: 3, extra: checkedIn(nowMs, -5 * HOUR, -2 * HOUR, CLIENTS.example) }),
    job({ id: 'demo-job-18', nowMs, clientKey: 'placeholder', status: 'Ready for Signoff', techKey: 'drew', task: 'Install blanking panels across cage 3', createdOffset: -4 * DAY, scheduledOffset: -27 * HOUR, extra: checkedIn(nowMs, -26 * HOUR, -23 * HOUR, CLIENTS.placeholder) }),
    job({ id: 'demo-job-19', nowMs, clientKey: 'sample', status: 'Ready for Signoff', techKey: 'morgan', task: 'Label and document 96 patch ports', createdOffset: -5 * DAY, scheduledOffset: -2 * DAY, durationHours: 4, extra: checkedIn(nowMs, -2 * DAY, -2 * DAY + 4 * HOUR, CLIENTS.sample) }),

    // Completed and invoiced: unpaid, overdue, partly paid and paid, spread over two months.
    job({ id: 'demo-job-08', nowMs, clientKey: 'example', status: 'Completed', techKey: 'morgan', task: 'Install top-of-rack switch and uplinks', createdOffset: -9 * DAY, scheduledOffset: -6 * DAY, extra: completed(nowMs, -6 * DAY, 3, 'example') }),
    job({ id: 'demo-job-20', nowMs, clientKey: 'placeholder', status: 'Completed', techKey: 'morgan', task: 'Replace two failed UPS batteries', createdOffset: -7 * DAY, scheduledOffset: -4 * DAY, extra: completed(nowMs, -4 * DAY, 2, 'placeholder') }),
    job({ id: 'demo-job-09', nowMs, clientKey: 'sample', status: 'Completed', techKey: 'riley', task: 'Emergency remote hands: reseat line card', createdOffset: -44 * DAY, scheduledOffset: -42 * DAY, extra: { ...checkedIn(nowMs, -42 * DAY, -42 * DAY + 2 * HOUR, CLIENTS.sample), ...signedOff(nowMs, -40 * DAY) } }),
    job({ id: 'demo-job-21', nowMs, clientKey: 'placeholder', status: 'Completed', techKey: 'drew', task: 'Move 3 servers between racks R4 and R9', createdOffset: -39 * DAY, scheduledOffset: -36 * DAY, extra: completed(nowMs, -36 * DAY, 3, 'placeholder') }),
    job({ id: 'demo-job-10', nowMs, clientKey: 'placeholder', status: 'Completed', techKey: 'drew', task: 'Quarterly PDU inspection, cages 1 to 4', createdOffset: -24 * DAY, scheduledOffset: -21 * DAY, extra: { ...checkedIn(nowMs, -21 * DAY, -21 * DAY + 3 * HOUR, CLIENTS.placeholder), ...signedOff(nowMs, -20 * DAY) } }),
    job({ id: 'demo-job-11', nowMs, clientKey: 'example', status: 'Completed', techKey: 'riley', task: 'Initial install: storage array rails and power', serialNumber: SHARED_SERIAL, createdOffset: -16 * DAY, scheduledOffset: -13 * DAY, extra: { ...checkedIn(nowMs, -13 * DAY, -13 * DAY + 2 * HOUR, CLIENTS.example), ...signedOff(nowMs, -12 * DAY) } }),
    job({ id: 'demo-job-22', nowMs, clientKey: 'sample', status: 'Completed', techKey: 'morgan', task: 'Install 40G uplinks between cages', createdOffset: -31 * DAY, scheduledOffset: -28 * DAY, durationHours: 4, extra: completed(nowMs, -28 * DAY, 4, 'sample') }),
    job({ id: 'demo-job-23', nowMs, clientKey: 'example', status: 'Completed', techKey: 'drew', task: 'Out-of-band console server setup', createdOffset: -53 * DAY, scheduledOffset: -50 * DAY, extra: completed(nowMs, -50 * DAY, 2, 'example') }),
    job({ id: 'demo-job-24', nowMs, clientKey: 'placeholder', status: 'Completed', techKey: 'riley', task: 'Annual cage audit and asset inventory', createdOffset: -61 * DAY, scheduledOffset: -58 * DAY, durationHours: 5, extra: completed(nowMs, -58 * DAY, 5, 'placeholder') }),
    job({ id: 'demo-job-25', nowMs, clientKey: 'sample', status: 'Completed', techKey: 'drew', task: 'Switch firmware rollback after failed upgrade', serialNumber: SECOND_SERIAL, createdOffset: -20 * DAY, scheduledOffset: -18 * DAY, extra: completed(nowMs, -18 * DAY, 2, 'sample') }),
    job({ id: 'demo-job-26', nowMs, clientKey: 'example', status: 'Completed', techKey: 'morgan', task: 'Hot-aisle containment panel install', createdOffset: -26 * DAY, scheduledOffset: -23 * DAY, durationHours: 3, extra: completed(nowMs, -23 * DAY, 3, 'example') }),
  ];
}

const flat = (amount, description) => ({ serviceFee: amount, serviceFeeDescription: description, billingMode: 'flat', flatRateAmount: amount });
const hourly = (hours, description) => ({ serviceFee: hours * HOURLY_RATE, serviceFeeDescription: `${description} (${hours.toFixed(1)} h @ $${HOURLY_RATE}/h)`, billingMode: 'hourly', hourlyRate: HOURLY_RATE, hours });
const item = (id, description, qty, unitPrice) => ({ id, description, qty, unitPrice });
const paid = (id, amount, method, reference, offset) => ({ id, amount, method, reference, offset });

// jobId -> { billing, consumables: [item], payments: [paid] }
const MONEY = {
  'demo-job-03': { billing: flat(450, 'Smart hands: PSU replacement (flat)') },
  'demo-job-14': { billing: flat(1800, 'Structured cabling, row D (from quote)'), consumables: [item('c1', 'Cat6A patch cord, 3 ft', 48, 6)] },
  'demo-job-15': { billing: hourly(3, 'Firmware audit') },
  'demo-job-04': { billing: hourly(4, 'Rack and stack'), consumables: [item('c1', 'C13 to C14 power cord, 2 m', 8, 12)] },
  'demo-job-16': { billing: flat(250, 'Drive swap (flat)') },
  'demo-job-05': { billing: flat(300, 'Optic swap (flat)'), consumables: [item('c1', 'SFP+ 10G SR optic', 4, 45)] },
  'demo-job-17': { billing: hourly(1, 'PDU reseat') },
  'demo-job-06': { billing: hourly(3, 'Cable re-dress'), consumables: [item('c1', 'Hook-and-loop cable tie roll', 2, 9), item('c2', 'Cat6A patch cord, 3 ft', 24, 6)] },
  'demo-job-07': { billing: hourly(3, 'Decommission'), consumables: [item('c1', '1U blanking panel', 6, 7)] },
  'demo-job-18': { billing: hourly(3, 'Blanking panel install'), consumables: [item('c1', '1U blanking panel', 12, 7)] },
  'demo-job-19': { billing: hourly(4, 'Port labeling') },
  'demo-job-08': { billing: flat(650, 'ToR switch install (flat)'), consumables: [item('c1', 'SFP+ 10G SR optic', 4, 45), item('c2', 'M6 cage nuts (bag of 50)', 1, 14)] },
  'demo-job-20': { billing: flat(380, 'UPS battery replacement (flat)') },
  'demo-job-09': { billing: hourly(2, 'Emergency remote hands'), payments: [paid('p1', 150, 'check', 'DEMO-CHK-1001', -30 * DAY)] },
  'demo-job-21': { billing: hourly(3, 'Server move') },
  'demo-job-10': { billing: hourly(3, 'PDU inspection'), payments: [paid('p1', 450, 'ach', 'DEMO-ACH-2201', -10 * DAY)] },
  'demo-job-11': { billing: flat(400, 'Storage rail install (flat)'), consumables: [item('c1', 'C13 to C14 power cord, 2 m', 4, 12)], payments: [paid('p1', 448, 'card', 'DEMO-CARD-3307', -9 * DAY)] },
  'demo-job-22': { billing: hourly(4, '40G uplink install'), consumables: [item('c1', 'SFP+ 10G SR optic', 8, 45)], payments: [paid('p1', 960, 'ach', 'DEMO-ACH-2245', -14 * DAY)] },
  'demo-job-23': { billing: flat(520, 'Console server setup (flat)'), payments: [paid('p1', 520, 'check', 'DEMO-CHK-1017', -35 * DAY)] },
  'demo-job-24': { billing: hourly(5, 'Cage audit'), payments: [paid('p1', 750, 'ach', 'DEMO-ACH-2190', -40 * DAY)] },
  'demo-job-25': { billing: hourly(2, 'Firmware rollback'), payments: [paid('p1', 300, 'card', 'DEMO-CARD-3352', -12 * DAY)] },
  'demo-job-26': { billing: flat(690, 'Containment panel install (flat)'), consumables: [item('c1', 'M6 cage nuts (bag of 50)', 2, 14)], payments: [paid('p1', 718, 'card', 'DEMO-CARD-3318', -16 * DAY)] },
};

// Before/after photos and attachments. Each job gets its own copy of the file under
// jobs/{jobId}/, the same layout app uploads use, so the production Storage rules apply.
const JOB_MEDIA = {
  'demo-job-06': { photos: [['before', MEDIA.cablingBefore]], files: [['Site access checklist (sample).pdf', MEDIA.accessChecklist]] },
  'demo-job-04': { files: [['Rack elevation (sample).pdf', MEDIA.rackElevation]] },
  'demo-job-07': { photos: [['before', MEDIA.installAfter], ['after', MEDIA.installBefore]] }, // decommission: servers out
  'demo-job-08': { photos: [['before', MEDIA.panelBefore], ['after', MEDIA.panelAfter]] },
  'demo-job-10': { photos: [['before', MEDIA.cablingBefore], ['after', MEDIA.cablingAfter]] },
  'demo-job-11': { photos: [['before', MEDIA.installBefore], ['after', MEDIA.installAfter]] },
};

// Job threads (staff <-> assigned technician) and client threads (client <-> staff).
const STAFF_MESSAGES = {
  'demo-job-06': [
    ['admin', 'Badge for cage 14 is at the front desk. Please add after photos before you check out.', -100 * MIN],
    ['tech', 'On site now. Before photos are up, starting the re-dress on row C.', -80 * MIN],
  ],
  'demo-job-04': [
    ['adminAssistant', 'Rails are in box 3 and the client asked for the left side of the rack first.', -5 * HOUR],
    ['seniorConsultant', 'Got it. Bringing a second pair of hands for the lift.', -4 * HOUR],
  ],
};

const CLIENT_MESSAGES = {
  'demo-job-03': [
    ['client', 'Can the technician arrive after 10am? Our NOC handover runs until then.', -20 * HOUR],
    ['admin', 'No problem. Riley is scheduled for after 10am and will call on arrival.', -19 * HOUR],
    ['clientTeamMember', "I'll meet Riley at the loading dock and walk them to the cage.", -18 * HOUR],
  ],
  'demo-job-05': [
    ['clientTeamManager', 'Please check in at the security desk first; badges are waiting under Example Compute.', -2 * HOUR],
    ['admin', 'Will do. Morgan is on the way and has been told to check in at security.', -90 * MIN],
  ],
  'demo-job-09': [
    ['admin', 'Friendly reminder: this invoice is past due. Remaining balance is $150.00.', -5 * DAY],
    ['clientSample', 'Thanks. The second payment is scheduled for later this week.', -4 * DAY],
  ],
};

function authorFor(key) {
  if (key === 'tech') return { authorEmail: TECHS.riley.email, authorName: TECHS.riley.name, authorRole: 'tech' };
  const persona = PERSONAS[key];
  return { authorEmail: persona.email, authorName: persona.displayName, authorRole: persona.role };
}

function buildThread(nowMs, entries) {
  return entries.map(([author, text, offset], index) => ({
    id: `m${index + 1}`,
    data: { text, ...authorFor(author), createdAt: at(nowMs, offset) },
  }));
}

function buildQuotes(nowMs) {
  const base = (clientKey, extra) => {
    const { client, clientEmail, clientPhone, location, lat, lng, companyId, companyName } = CLIENTS[clientKey];
    return { client, clientEmail, clientPhone, location, lat, lng, ...(companyId ? { companyId, companyName } : {}), createdBy: PERSONAS.adminAssistant.email, updatedBy: PERSONAS.adminAssistant.email, ...extra };
  };
  return [
    { id: 'demo-quote-01', data: base('placeholder', {
      task: 'Replace 24 legacy patch panels', details: 'Draft for review before sending.', status: 'Draft',
      lines: [{ description: '24-port Cat6A patch panel', qty: 24, unitPrice: 85 }, { description: 'Cat6A patch cord, 3 ft', qty: 96, unitPrice: 6 }],
      serviceFee: 1600, serviceFeeDescription: 'Labor, two technicians, one day',
      validUntil: at(nowMs, 30 * DAY), createdAt: at(nowMs, -1 * DAY), updatedAt: at(nowMs, -1 * DAY),
    }) },
    // Sent to the Example Compute client persona, so accepting a quote can be shown live.
    { id: 'demo-quote-02', data: base('example', {
      task: 'Add a second top-of-rack switch for redundancy', details: 'Includes cabling and failover test.', status: 'Sent',
      lines: [{ description: 'SFP+ 10G SR optic', qty: 8, unitPrice: 45 }, { description: 'C13 to C14 power cord, 2 m', qty: 2, unitPrice: 12 }],
      serviceFee: 700, serviceFeeDescription: 'Install and failover test (flat)',
      validUntil: at(nowMs, 20 * DAY), createdAt: at(nowMs, -5 * DAY), sentAt: at(nowMs, -4 * DAY), updatedAt: at(nowMs, -4 * DAY),
      createdBy: PERSONAS.admin.email, updatedBy: PERSONAS.admin.email,
    }) },
    { id: 'demo-quote-03', data: base('sample', {
      task: 'Install structured cabling for new cage row D', details: 'Accepted; became job demo-job-14.', status: 'Accepted',
      lines: [{ description: 'Cat6A patch cord, 3 ft', qty: 48, unitPrice: 6 }],
      serviceFee: 1800, serviceFeeDescription: 'Structured cabling, row D',
      validUntil: at(nowMs, 10 * DAY), createdAt: at(nowMs, -6 * DAY), sentAt: at(nowMs, -5 * DAY),
      acceptedAt: at(nowMs, -3 * DAY), jobId: 'demo-job-14', updatedAt: at(nowMs, -3 * DAY), updatedBy: CLIENTS.sample.clientEmail,
    }) },
  ];
}

function buildContracts(nowMs) {
  const base = (clientKey) => {
    const { client, clientEmail, clientPhone, location, lat, lng } = CLIENTS[clientKey];
    return { client, clientEmail, clientPhone, location, rawLocation: location, lat, lng };
  };
  // nextRunAt stays beyond the 7-day lead window, so the daily contract job never adds visits to
  // the canonical data between nightly resets.
  return [
    { id: 'demo-contract-01', data: { ...base('example'), task: 'Monthly preventive maintenance walk-through', details: 'Visual inspection, temperature check, cable audit.', serialNumber: '', frequency: 'monthly', active: true, nextRunAt: at(nowMs, 12 * DAY), createdAt: at(nowMs, -90 * DAY) } },
    { id: 'demo-contract-02', data: { ...base('placeholder'), task: 'Weekly battery and UPS check', details: 'Paused by the client during a cage move.', serialNumber: '', frequency: 'weekly', active: false, nextRunAt: at(nowMs, 9 * DAY), createdAt: at(nowMs, -120 * DAY) } },
  ];
}

function buildRescheduleRequests(nowMs) {
  return [
    // Open: an admin can approve or decline it live.
    // Asked by Taylor, the team member: anyone at the company can ask for a new time
    { id: 'demo-reschedule-01', data: { jobId: 'demo-job-03', ...companyOf(CLIENTS.example), clientEmail: PERSONAS.clientTeamMember.email, note: 'Could we move this to Thursday morning? Our change window moved.', preferredFor: at(nowMs, 3 * DAY), status: 'Open', createdAt: at(nowMs, -2 * HOUR), createdBy: PERSONAS.clientTeamMember.email } },
    { id: 'demo-reschedule-02', data: { jobId: 'demo-job-14', ...companyOf(CLIENTS.sample), clientEmail: CLIENTS.sample.clientEmail, note: 'Please start one hour later so our escort is available.', preferredFor: at(nowMs, 2 * DAY + 3 * HOUR), status: 'Approved', createdAt: at(nowMs, -2 * DAY), createdBy: CLIENTS.sample.clientEmail, resolvedAt: at(nowMs, -2 * DAY + 2 * HOUR), resolvedBy: PERSONAS.adminAssistant.email } },
    { id: 'demo-reschedule-03', data: { jobId: 'demo-job-01', ...companyOf(CLIENTS.sample), clientEmail: CLIENTS.sample.clientEmail, note: 'Can this happen over the weekend instead?', status: 'Declined', createdAt: at(nowMs, -2 * HOUR - 30 * MIN), createdBy: CLIENTS.sample.clientEmail, resolvedAt: at(nowMs, -2 * HOUR), resolvedBy: PERSONAS.admin.email } },
  ];
}

function buildReviews(nowMs) {
  const approved = (offset) => ({ status: 'approved', moderatedAt: at(nowMs, offset), moderatedBy: PERSONAS.admin.email });
  return [
    { id: 'demo-review-01', data: { name: 'Jamie Example (Demo)', company: 'Example Compute Co. (Demo)', rating: 5, text: 'Fast response and very tidy cable work. The before and after photos made sign-off easy.', createdAt: at(nowMs, -20 * DAY), ...approved(-19 * DAY) } },
    { id: 'demo-review-02', data: { name: 'Pat Placeholder (Demo)', company: 'Placeholder Colo Group (Demo)', rating: 4, text: 'Reliable remote hands. Scheduling around our change windows was simple.', createdAt: at(nowMs, -11 * DAY), ...approved(-10 * DAY) } },
    { id: 'demo-review-03', data: { name: 'Sam Ridge (Demo)', company: 'Sample Ridge Labs (Demo)', rating: 5, text: 'Great job on the patch panel cleanup in row C. Waiting for moderation in the demo.', createdAt: at(nowMs, -1 * DAY), status: 'pending' } },
  ];
}

// Field jobs a technician still has to check in to or out of. The fictional sites are not where a
// presenter is, so "Allow check-in from anywhere" starts ticked; untick it live to show the
// 1,000 ft geofence block.
const GEOFENCE_FREE_STATUSES = Object.freeze(['Assigned', 'Dispatched', 'En Route', 'On Site']);

const invoicePath = (jobId) => `invoices/${jobId}.pdf`; // same as invoiceStoragePath in src/lib/invoice.js

function buildDemoData(nowMs = Date.now()) {
  const jobs = buildJobs(nowMs);

  for (const entry of jobs) {
    if (GEOFENCE_FREE_STATUSES.includes(entry.data.status)) entry.data.geofenceOverride = true;
    // Signed-off, invoiced jobs get the saved invoice PDF the reset renders (functions/demo/invoices.js).
    entry.invoice = entry.data.adminSignedOff && entry.data.invoiceSent ? { path: invoicePath(entry.id) } : null;
    if (entry.invoice) entry.data.invoicePdfPath = entry.invoice.path;

    const money = MONEY[entry.id] || {};
    const consumables = money.consumables || [];
    entry.billing = money.billing ? {
      ...money.billing,
      consumablePrices: Object.fromEntries(consumables.map((c) => [c.id, c.unitPrice])),
    } : null;
    entry.consumables = consumables.map(({ id, description, qty }) => ({ id, data: { description, qty, createdAt: entry.data.createdAt } }));
    entry.payments = (money.payments || []).map(({ id, amount, method, reference, offset }) => ({
      id,
      data: { amount, method, reference, receivedAt: at(nowMs, offset), recordedAt: at(nowMs, offset), recordedBy: PERSONAS.admin.email, voided: false },
    }));

    // Media: storage paths and doc fields; the reset uploads the file and adds url.
    const media = JOB_MEDIA[entry.id] || {};
    const uploadedAt = entry.data.checkInAt || entry.data.createdAt;
    const techEmail = entry.data.assignedTechEmail || PERSONAS.admin.email;
    entry.photos = (media.photos || []).map(([type, source], index) => ({
      id: `${type}-seed-${index + 1}`,
      source,
      contentType: 'image/jpeg',
      data: { type, path: `jobs/${entry.id}/${type}-seed-${index + 1}.jpg`, uploadedAt: new Date(uploadedAt.getTime() + (type === 'after' ? 2 * HOUR : 10 * MIN)), uploadedBy: techEmail },
    }));
    entry.files = (media.files || []).map(([name, source], index) => ({
      id: `file-seed-${index + 1}`,
      source,
      contentType: 'application/pdf',
      data: { name, path: `jobs/${entry.id}/file-seed-${index + 1}.pdf`, type: 'application/pdf', uploadedAt: entry.data.createdAt, uploadedBy: PERSONAS.admin.email },
    }));
    if (entry.photos.length || entry.files.length) {
      entry.data.photoCounts = {
        before: entry.photos.filter((p) => p.data.type === 'before').length,
        after: entry.photos.filter((p) => p.data.type === 'after').length,
        files: entry.files.length,
      };
    }

    entry.messages = buildThread(nowMs, STAFF_MESSAGES[entry.id] || []);
    entry.clientMessages = buildThread(nowMs, CLIENT_MESSAGES[entry.id] || []);
    const last = (thread) => thread[thread.length - 1]?.data;
    if (entry.messages.length) Object.assign(entry.data, { lastMessageAt: last(entry.messages).createdAt, lastMessageBy: last(entry.messages).authorEmail });
    if (entry.clientMessages.length) Object.assign(entry.data, { lastClientMessageAt: last(entry.clientMessages).createdAt, lastClientMessageBy: last(entry.clientMessages).authorEmail });
  }

  const users = Object.values(PERSONAS).map((persona) => ({ uid: persona.uid, data: personaProfile(persona) }));
  const companyPersonas = Object.values(PERSONAS).filter((persona, index, all) => persona.companyId && all.findIndex((other) => other.companyId === persona.companyId) === index);
  const companies = companyPersonas.map(({ companyId, companyName }) => ({
    id: companyId,
    data: { name: companyName, nameKey: companyName.toLowerCase(), createdBy: PERSONAS.admin.email, createdAt: at(nowMs, -90 * DAY) },
  }));

  // Same rule as syncTechAvailability: busy while en route or on site without a check-out.
  const busyEmails = new Set(jobs
    .filter(({ data }) => ['En Route', 'On Site'].includes(data.status) && !data.checkOutAt)
    .map(({ data }) => data.assignedTechEmail));

  const technicians = Object.values(TECHS).map((tech) => ({
    uid: tech.uid,
    data: {
      uid: tech.uid,
      name: tech.name,
      email: tech.email,
      phone: tech.phone,
      location: tech.location,
      rawLocation: tech.location,
      lat: tech.lat,
      lng: tech.lng,
      status: busyEmails.has(tech.email) ? 'busy' : 'available',
      profilePhotoUrl: '',
      createdAt: at(nowMs, -60 * DAY),
    },
  }));

  const parts = PARTS.map(({ id, ...part }) => ({ id, data: { ...part, createdAt: at(nowMs, -60 * DAY) } }));

  const invoiceBilling = {
    companyName: 'SV Smart Aide (Demo)',
    beneficiary_name: 'SV Smart Aide Demo Co. (fictional)',
    bank_name: 'Fictional Demo Bank',
    bank_address: '000 Example Street, Demo City, CA 00000',
    routing_number: '000000000',
    account_number: '0000000000',
    swift_code: 'DEMOUS00XXX',
    currency: 'USD',
    payment_terms: 'Net 30 (sample terms for demonstration only)',
  };

  return {
    users,
    companies,
    technicians,
    jobs,
    parts,
    invoiceBilling,
    quotes: buildQuotes(nowMs),
    maintenanceContracts: buildContracts(nowMs),
    rescheduleRequests: buildRescheduleRequests(nowMs),
    reviews: buildReviews(nowMs),
  };
}

module.exports = { buildDemoData, CLIENTS, TECHS, PARTS, MEDIA, SHARED_SERIAL, SECOND_SERIAL, GEOFENCE_FREE_STATUSES };
