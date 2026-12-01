// Canonical fictional demo dataset, built relative to "now" so the scheduling board, SLA badges,
// today's jobs and payment reminders always look current. Pure: no Firestore access here.
// Everything is invented: .example email domains, 555-01xx phone numbers, "(Demo)" company
// names, all-zero bank details.
const { PERSONAS } = require('./personas');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const CLIENTS = Object.freeze({
  example: {
    client: 'Example Compute Co. (Demo)',
    clientEmail: PERSONAS.client.email,
    clientPhone: '(408) 555-0142',
    location: '2100 Example Pkwy, Santa Clara, CA (fictional)',
    lat: 37.3876,
    lng: -121.9636,
  },
  sample: {
    client: 'Sample Ridge Labs (Demo)',
    clientEmail: PERSONAS.clientSample.email,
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
  riley: { uid: PERSONAS.tech.uid, name: PERSONAS.tech.displayName, email: PERSONAS.tech.email, phone: '(408) 555-0101', location: 'San Jose, CA', lat: 37.3382, lng: -121.8863 },
  morgan: { uid: PERSONAS.seniorConsultant.uid, name: PERSONAS.seniorConsultant.displayName, email: PERSONAS.seniorConsultant.email, phone: '(408) 555-0102', location: 'Sunnyvale, CA', lat: 37.3688, lng: -122.0363 },
  drew: { uid: 'demo-tech-2', name: 'Drew Field (Demo)', email: 'drew@sv-demo.example', phone: '(408) 555-0103', location: 'Milpitas, CA', lat: 37.4323, lng: -121.8996 },
});

const PARTS = Object.freeze([
  { id: 'demo-part-sfp10g', name: 'SFP+ 10G SR optic', sku: 'DEMO-OPT-10GSR', onHand: 24, reorderPoint: 10 },
  { id: 'demo-part-cat6a', name: 'Cat6A patch cord, 3 ft', sku: 'DEMO-CBL-C6A3', onHand: 6, reorderPoint: 20 },
  { id: 'demo-part-cagenut', name: 'M6 cage nuts (bag of 50)', sku: 'DEMO-HW-M6CN', onHand: 40, reorderPoint: 10 },
  { id: 'demo-part-velcro', name: 'Hook-and-loop cable tie roll', sku: 'DEMO-CBL-VLCR', onHand: 3, reorderPoint: 5 },
  { id: 'demo-part-blank1u', name: '1U blanking panel', sku: 'DEMO-RCK-BLK1U', onHand: 15, reorderPoint: 8 },
  { id: 'demo-part-c13c14', name: 'C13 to C14 power cord, 2 m', sku: 'DEMO-PWR-C1314', onHand: 12, reorderPoint: 6 },
]);

const SHARED_SERIAL = 'DEMO-SN-48213';
const HOURLY_RATE = 150;

const at = (nowMs, offsetMs) => new Date(nowMs + offsetMs);

function job({ id, nowMs, clientKey, status, techKey, task, details = '', serialNumber = '', createdOffset, scheduledOffset, durationHours = 2, extra = {} }) {
  const client = CLIENTS[clientKey];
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

function buildDemoData(nowMs = Date.now()) {
  const jobs = [
    job({ id: 'demo-job-01', nowMs, clientKey: 'sample', status: 'Pending', task: 'Install 2x 1U switches in cage 14', details: 'Customer-supplied hardware is at the loading dock.', createdOffset: -3 * HOUR, scheduledOffset: 2 * DAY, extra: { createdByRole: 'client', updatedBy: CLIENTS.sample.clientEmail, urgency: 'Standard' } }),
    job({ id: 'demo-job-02', nowMs, clientKey: 'placeholder', status: 'Pending', task: 'Trace and label 48 fiber runs', details: 'Submitted from the public website request form.', createdOffset: -50 * MIN, scheduledOffset: 3 * DAY, durationHours: 4, extra: { createdByRole: 'client', updatedBy: CLIENTS.placeholder.clientEmail, source: 'website', urgency: 'High' } }),
    job({ id: 'demo-job-03', nowMs, clientKey: 'example', status: 'Assigned', techKey: 'riley', task: 'Replace failed PSU on storage array', serialNumber: SHARED_SERIAL, createdOffset: -1 * DAY, scheduledOffset: 1 * DAY }),
    job({ id: 'demo-job-04', nowMs, clientKey: 'placeholder', status: 'Dispatched', techKey: 'morgan', task: 'Rack and stack 4 GPU servers', details: 'Two-person lift required. Rails in box 3.', createdOffset: -2 * DAY, scheduledOffset: 3 * HOUR, durationHours: 4 }),
    job({ id: 'demo-job-05', nowMs, clientKey: 'example', status: 'En Route', techKey: 'riley', task: 'Swap 10G optics on core switch', createdOffset: -1 * DAY, scheduledOffset: 30 * MIN }),
    job({ id: 'demo-job-06', nowMs, clientKey: 'sample', status: 'On Site', techKey: 'morgan', task: 'Cable re-dress and patch panel cleanup, row C', createdOffset: -2 * DAY, scheduledOffset: -2 * HOUR, durationHours: 3, extra: checkedIn(nowMs, -90 * MIN, undefined, CLIENTS.sample) }),
    job({ id: 'demo-job-07', nowMs, clientKey: 'example', status: 'Ready for Signoff', techKey: 'riley', task: 'Decommission 6 legacy 1U servers', details: 'Drives left with customer for destruction.', createdOffset: -3 * DAY, scheduledOffset: -6 * HOUR, durationHours: 3, extra: checkedIn(nowMs, -5 * HOUR, -2 * HOUR, CLIENTS.example) }),
    job({ id: 'demo-job-08', nowMs, clientKey: 'example', status: 'Completed', techKey: 'morgan', task: 'Install top-of-rack switch and uplinks', createdOffset: -9 * DAY, scheduledOffset: -6 * DAY, extra: { ...checkedIn(nowMs, -6 * DAY, -6 * DAY + 3 * HOUR, CLIENTS.example), ...signedOff(nowMs, -5 * DAY) } }),
    job({ id: 'demo-job-09', nowMs, clientKey: 'sample', status: 'Completed', techKey: 'riley', task: 'Emergency remote hands: reseat line card', createdOffset: -44 * DAY, scheduledOffset: -42 * DAY, extra: { ...checkedIn(nowMs, -42 * DAY, -42 * DAY + 2 * HOUR, CLIENTS.sample), ...signedOff(nowMs, -40 * DAY) } }),
    job({ id: 'demo-job-10', nowMs, clientKey: 'placeholder', status: 'Completed', techKey: 'drew', task: 'Quarterly PDU inspection, cages 1 to 4', createdOffset: -24 * DAY, scheduledOffset: -21 * DAY, extra: { ...checkedIn(nowMs, -21 * DAY, -21 * DAY + 3 * HOUR, CLIENTS.placeholder), ...signedOff(nowMs, -20 * DAY) } }),
    job({ id: 'demo-job-11', nowMs, clientKey: 'example', status: 'Completed', techKey: 'riley', task: 'Initial install: storage array rails and power', serialNumber: SHARED_SERIAL, createdOffset: -16 * DAY, scheduledOffset: -13 * DAY, extra: { ...checkedIn(nowMs, -13 * DAY, -13 * DAY + 2 * HOUR, CLIENTS.example), ...signedOff(nowMs, -12 * DAY) } }),
  ];

  const flat = (amount, description) => ({ serviceFee: amount, serviceFeeDescription: description, billingMode: 'flat', flatRateAmount: amount });
  const hourly = (hours, description) => ({ serviceFee: hours * HOURLY_RATE, serviceFeeDescription: `${description} (${hours.toFixed(1)} h @ $${HOURLY_RATE}/h)`, billingMode: 'hourly', hourlyRate: HOURLY_RATE, hours });

  // jobId -> { billing, consumables: [{ id, description, qty, unitPrice }], payments: [...] }
  const money = {
    'demo-job-03': { billing: flat(450, 'Smart hands: PSU replacement (flat)'), consumables: [] },
    'demo-job-04': { billing: hourly(4, 'Rack and stack'), consumables: [{ id: 'c1', description: 'C13 to C14 power cord, 2 m', qty: 8, unitPrice: 12 }] },
    'demo-job-05': { billing: flat(300, 'Optic swap (flat)'), consumables: [{ id: 'c1', description: 'SFP+ 10G SR optic', qty: 4, unitPrice: 45 }] },
    'demo-job-06': { billing: hourly(3, 'Cable re-dress'), consumables: [{ id: 'c1', description: 'Hook-and-loop cable tie roll', qty: 2, unitPrice: 9 }, { id: 'c2', description: 'Cat6A patch cord, 3 ft', qty: 24, unitPrice: 6 }] },
    'demo-job-07': { billing: hourly(3, 'Decommission'), consumables: [{ id: 'c1', description: '1U blanking panel', qty: 6, unitPrice: 7 }] },
    'demo-job-08': { billing: flat(650, 'ToR switch install (flat)'), consumables: [{ id: 'c1', description: 'SFP+ 10G SR optic', qty: 4, unitPrice: 45 }, { id: 'c2', description: 'M6 cage nuts (bag of 50)', qty: 1, unitPrice: 14 }] },
    'demo-job-09': { billing: hourly(2, 'Emergency remote hands'), consumables: [], payments: [{ id: 'p1', amount: 150, method: 'check', reference: 'DEMO-CHK-1001', offset: -30 * DAY }] },
    'demo-job-10': { billing: hourly(3, 'PDU inspection'), consumables: [], payments: [{ id: 'p1', amount: 450, method: 'ach', reference: 'DEMO-ACH-2201', offset: -10 * DAY }] },
    'demo-job-11': { billing: flat(400, 'Storage rail install (flat)'), consumables: [{ id: 'c1', description: 'C13 to C14 power cord, 2 m', qty: 4, unitPrice: 12 }], payments: [{ id: 'p1', amount: 448, method: 'card', reference: 'DEMO-CARD-3307', offset: -9 * DAY }] },
  };

  for (const entry of jobs) {
    const extra = money[entry.id] || { billing: null, consumables: [] };
    entry.billing = extra.billing && {
      ...extra.billing,
      consumablePrices: Object.fromEntries(extra.consumables.map((item) => [item.id, item.unitPrice])),
    };
    entry.consumables = extra.consumables.map(({ id, description, qty }) => ({ id, data: { description, qty, createdAt: entry.data.createdAt } }));
    entry.payments = (extra.payments || []).map(({ id, amount, method, reference, offset }) => ({
      id,
      data: { amount, method, reference, receivedAt: at(nowMs, offset), recordedAt: at(nowMs, offset), recordedBy: PERSONAS.admin.email, voided: false },
    }));
  }

  const users = Object.values(PERSONAS).map(({ uid, email, displayName, role }) => ({
    uid,
    data: { uid, email, displayName, role, mustChangePassword: false, demoPersona: true },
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

  return { users, technicians, jobs, parts, invoiceBilling };
}

module.exports = { buildDemoData, CLIENTS, TECHS, PARTS, SHARED_SERIAL };
