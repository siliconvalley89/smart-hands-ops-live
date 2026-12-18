import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { buildDemoData, SHARED_SERIAL, MEDIA } = require('../../functions/demo/seedData.js');
const { validateReview } = require('../../functions/reviews.js');
const { PERSONAS } = require('../../functions/demo/personas.js');
const { assertDemoProject, withinReset, writtenDuringReset, DELETE_GRACE_MS } = require('../../functions/demo/resetWindow.js');

const NOW = Date.UTC(2026, 11, 1, 18, 0, 0);
const data = buildDemoData(NOW);
const DAY = 24 * 60 * 60 * 1000;
// Whether a client email belongs to a job's client: anyone at its company, or the contact itself
const companyOfEmail = (email) => Object.values(PERSONAS).find((persona) => persona.email === email)?.companyId;
const sameClient = (email, job) => (job.companyId ? companyOfEmail(email) === job.companyId : email === job.clientEmail);

const allStrings = (value) => {
  if (typeof value === 'string') return [value];
  if (value instanceof Date || value == null || typeof value !== 'object') return [];
  return Object.values(value).flatMap(allStrings);
};
const everyString = allStrings(data);

describe('demo seed data hygiene', () => {
  it('uses only reserved .example email domains', () => {
    const emails = everyString.flatMap((text) => text.match(/[\w.+-]+@[\w.-]+/g) || []);
    expect(emails.length).toBeGreaterThan(0);
    for (const email of emails) expect(email).toMatch(/\.example$/);
  });

  it('uses only fictional 555-01xx phone numbers', () => {
    const phones = everyString.flatMap((text) => text.match(/\(?\d{3}\)?[ -]?\d{3}-\d{4}/g) || []);
    expect(phones.length).toBeGreaterThan(0);
    for (const phone of phones) expect(phone).toMatch(/555-01\d\d$/);
  });

  it('marks every client company and person as a demo', () => {
    const clients = new Set(data.jobs.map((job) => job.data.client));
    for (const client of clients) expect(client).toMatch(/\(Demo\)$/);
    for (const tech of data.technicians) expect(tech.data.name).toMatch(/\(Demo\)$/);
  });

  it('has only all-zero bank details', () => {
    const { routing_number: routing, account_number: account, swift_code: swift } = data.invoiceBilling;
    expect(routing).toMatch(/^0+$/);
    expect(account).toMatch(/^0+$/);
    expect(swift).toMatch(/^DEMO/);
  });
});

describe('demo seed data shape', () => {
  it('covers every job status', () => {
    const statuses = new Set(data.jobs.map((job) => job.data.status));
    for (const status of ['Pending', 'Assigned', 'Dispatched', 'En Route', 'On Site', 'Ready for Signoff', 'Completed']) {
      expect(statuses).toContain(status);
    }
  });

  it('keeps billing out of job documents, as the security rules require', () => {
    for (const job of data.jobs) {
      expect(job.data.billingMigrated).toBe(true);
      expect(Object.keys(job.data)).not.toEqual(expect.arrayContaining(['serviceFee']));
      expect(job.data).not.toHaveProperty('serviceFeeDescription');
      expect(job.data).not.toHaveProperty('consumables');
    }
  });

  it('leaves pending jobs unassigned so dispatch and auto-assign can be demonstrated', () => {
    for (const job of data.jobs.filter((j) => j.data.status === 'Pending')) {
      expect(job.data.assignedTechEmail).toBe('');
    }
  });

  it('dates everything relative to now', () => {
    const later = buildDemoData(NOW + 7 * DAY);
    data.jobs.forEach((job, index) => {
      expect(later.jobs[index].data.scheduledFor.getTime() - job.data.scheduledFor.getTime()).toBe(7 * DAY);
    });
    expect(data.jobs.some((job) => Math.abs(job.data.scheduledFor.getTime() - NOW) < 4 * 60 * 60 * 1000)).toBe(true);
  });

  it('includes an unpaid invoice for the client persona, an overdue partly paid one, and paid ones', () => {
    const balance = (job) => {
      const prices = job.billing?.consumablePrices || {};
      const total = (job.billing?.serviceFee || 0) + job.consumables.reduce((sum, item) => sum + item.data.qty * (prices[item.id] || 0), 0);
      return total - job.payments.reduce((sum, p) => sum + p.data.amount, 0);
    };
    const invoiced = data.jobs.filter((job) => job.data.invoiceSent);
    expect(invoiced.some((job) => job.data.clientEmail === PERSONAS.client.email && balance(job) > 0 && job.payments.length === 0)).toBe(true);
    expect(invoiced.some((job) => job.payments.length && balance(job) > 0 && NOW - job.data.adminSignedOffAt.getTime() > 30 * DAY)).toBe(true);
    expect(invoiced.filter((job) => balance(job) === 0).length).toBeGreaterThanOrEqual(2);
  });

  it('gives a serial number two visits for asset history', () => {
    expect(data.jobs.filter((job) => job.data.serialNumber === SHARED_SERIAL)).toHaveLength(2);
  });

  it('marks technicians busy exactly when en route or on site', () => {
    const busy = data.technicians.filter((t) => t.data.status === 'busy').map((t) => t.data.email).sort();
    const active = [...new Set(data.jobs.filter((j) => ['En Route', 'On Site'].includes(j.data.status)).map((j) => j.data.assignedTechEmail))].sort();
    expect(busy).toEqual(active);
  });

  it('includes low-stock parts and one profile per persona', () => {
    expect(data.parts.some((part) => part.data.onHand < part.data.reorderPoint)).toBe(true);
    expect(data.users.map((user) => user.data.role).sort()).toEqual(['admin', 'adminAssistant', 'client', 'client', 'client', 'client', 'seniorConsultant', 'tech']);
  });

  it('puts three people in one client company, sharing open jobs they asked for themselves', () => {
    const company = PERSONAS.client.companyId;
    const people = data.users.filter((user) => user.data.companyId === company).map((user) => user.data);
    expect(people).toHaveLength(3);
    expect(people.map((person) => person.companyAccess).sort()).toEqual(['manager', 'manager', 'member']);
    expect(data.companies.filter((entry) => entry.id === company)).toHaveLength(1);
    const open = data.jobs.filter((job) => job.data.companyId === company && job.data.status !== 'Completed');
    const requesters = new Set(open.map((job) => job.data.clientEmail));
    for (const key of ['client', 'clientTeamManager', 'clientTeamMember']) expect(requesters.has(PERSONAS[key].email)).toBe(true);
    expect(new Set(open.map((job) => job.data.client)).size).toBe(1);
    const chatAuthors = data.jobs.flatMap((job) => job.clientMessages.map((message) => message.data.authorEmail));
    expect(chatAuthors).toContain(PERSONAS.clientTeamMember.email);
    expect(chatAuthors).toContain(PERSONAS.clientTeamManager.email);
  });

  it('gives each client persona its own jobs and an open invoice', () => {
    for (const persona of [PERSONAS.client, PERSONAS.clientSample]) {
      const own = data.jobs.filter((job) => job.data.clientEmail === persona.email);
      expect(own.length).toBeGreaterThanOrEqual(3);
      expect(own.some((job) => job.data.invoiceSent)).toBe(true);
      expect(new Set(own.map((job) => job.data.client)).size).toBe(1);
    }
  });
});

describe('expanded demo dataset (B2)', () => {
  const jobsById = new Map(data.jobs.map((job) => [job.id, job]));

  it('leaves at least one technician free right now, so a live request can be auto-assigned', () => {
    const underway = new Set(data.jobs
      .filter((job) => ['En Route', 'On Site'].includes(job.data.status) || Math.abs(job.data.scheduledFor.getTime() - NOW) < 2 * 60 * 60 * 1000)
      .filter((job) => !['Completed', 'Ready for Signoff'].includes(job.data.status))
      .map((job) => job.data.assignedTechEmail));
    expect(data.technicians.some((tech) => !underway.has(tech.data.email))).toBe(true);
  });

  it('has 25 to 30 jobs with unique ids', () => {
    expect(data.jobs.length).toBeGreaterThanOrEqual(25);
    expect(data.jobs.length).toBeLessThanOrEqual(30);
    expect(jobsById.size).toBe(data.jobs.length);
  });

  it('has a draft, a sent quote the Example Compute client can accept, and an accepted quote linked to its job', () => {
    const byStatus = Object.fromEntries(data.quotes.map((quote) => [quote.data.status, quote.data]));
    expect(Object.keys(byStatus).sort()).toEqual(['Accepted', 'Draft', 'Sent']);
    expect(byStatus.Sent.clientEmail).toBe(PERSONAS.client.email);
    expect(byStatus.Sent.validUntil.getTime()).toBeGreaterThan(NOW);
    expect(jobsById.get(byStatus.Accepted.jobId)?.data.clientEmail).toBe(byStatus.Accepted.clientEmail);
    for (const quote of data.quotes) {
      expect(quote.data.lines.length).toBeGreaterThan(0);
      for (const line of quote.data.lines) expect(line).toEqual({ description: expect.any(String), qty: expect.any(Number), unitPrice: expect.any(Number) });
    }
  });

  it('keeps maintenance contracts valid and outside the 7-day lead window, so nightly runs add no visits', () => {
    for (const contract of data.maintenanceContracts) {
      expect(['weekly', 'monthly']).toContain(contract.data.frequency);
      expect(typeof contract.data.lat).toBe('number');
      expect(contract.data.nextRunAt.getTime() - NOW).toBeGreaterThan(7 * DAY);
    }
    expect(data.maintenanceContracts.map((c) => c.data.active).sort()).toEqual([false, true]);
  });

  it('has open, approved and declined reschedule requests, each from someone at the job\'s client', () => {
    expect(data.rescheduleRequests.map((r) => r.data.status).sort()).toEqual(['Approved', 'Declined', 'Open']);
    for (const request of data.rescheduleRequests) {
      const job = jobsById.get(request.data.jobId)?.data;
      expect(sameClient(request.data.clientEmail, job)).toBe(true);
      expect(request.data.companyId || '').toBe(job.companyId || '');
    }
    const open = data.rescheduleRequests.find((r) => r.data.status === 'Open');
    expect(['Pending', 'Assigned', 'Dispatched']).toContain(jobsById.get(open.data.jobId).data.status);
  });

  it('has pending and approved website reviews that pass the review validator', () => {
    expect(data.reviews.map((r) => r.data.status).sort()).toEqual(['approved', 'approved', 'pending']);
    for (const review of data.reviews) expect(validateReview(review.data).error).toBeUndefined();
  });

  it('writes chat threads only between people who can read them', () => {
    const staff = ['admin', 'adminAssistant'];
    for (const job of data.jobs) {
      for (const message of job.messages) {
        const fromAssignedTech = ['tech', 'seniorConsultant'].includes(message.data.authorRole) && message.data.authorEmail === job.data.assignedTechEmail;
        expect(staff.includes(message.data.authorRole) || fromAssignedTech).toBe(true);
      }
      for (const message of job.clientMessages) {
        const fromOwnClient = message.data.authorRole === 'client' && sameClient(message.data.authorEmail, job.data);
        expect(staff.includes(message.data.authorRole) || fromOwnClient).toBe(true);
      }
      if (job.messages.length) expect(job.data.lastMessageAt).toEqual(job.messages.at(-1).data.createdAt);
      if (job.clientMessages.length) expect(job.data.lastClientMessageAt).toEqual(job.clientMessages.at(-1).data.createdAt);
    }
    expect(data.jobs.some((job) => job.messages.length)).toBe(true);
    expect(data.jobs.some((job) => job.clientMessages.length)).toBe(true);
  });
});

describe('seeded before/after photos and attachments', () => {
  const photosOf = (id) => data.jobs.find((job) => job.id === id).photos.map((p) => p.data.type).sort();

  it('puts before and after photos on the Ready for Signoff job and three completed jobs', () => {
    const withPairs = data.jobs.filter((job) => photosOf(job.id).join() === 'after,before');
    expect(withPairs.map((job) => job.data.status).sort()).toEqual(['Completed', 'Completed', 'Completed', 'Ready for Signoff']);
  });

  it('puts only a before photo on the On Site job, so checkout is blocked until an after photo is added', () => {
    const onSite = data.jobs.filter((job) => job.data.status === 'On Site');
    expect(onSite).toHaveLength(1);
    expect(photosOf(onSite[0].id)).toEqual(['before']);
    expect(onSite[0].data.photoCounts).toMatchObject({ before: 1, after: 0 });
    expect(onSite[0].data.assignedTechEmail).toBe(PERSONAS.tech.email);
  });

  it('stores media under the job\'s own folder with counts that match', () => {
    for (const job of data.jobs) {
      for (const item of [...job.photos, ...job.files]) expect(item.data.path).toMatch(new RegExp(`^jobs/${job.id}/[\\w.-]+$`));
      if (job.photos.length || job.files.length) {
        expect(job.data.photoCounts).toEqual({
          before: job.photos.filter((p) => p.data.type === 'before').length,
          after: job.photos.filter((p) => p.data.type === 'after').length,
          files: job.files.length,
        });
      }
    }
  });

  it('uses the six lightweight generated JPEGs and small sample PDFs from functions/demo/media', () => {
    const jpgs = Object.values(MEDIA).filter((name) => name.endsWith('.jpg'));
    expect(jpgs).toHaveLength(6);
    for (const name of jpgs) {
      const bytes = readFileSync(new URL(`../../functions/demo/media/${name}`, import.meta.url));
      expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xff, 0xd8, 0xff]);
      expect(bytes.length).toBeLessThanOrEqual(80 * 1024);
    }
    for (const name of Object.values(MEDIA).filter((n) => n.endsWith('.pdf'))) {
      const bytes = readFileSync(new URL(`../../functions/demo/media/${name}`, import.meta.url));
      expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
      expect(bytes.length).toBeLessThan(20 * 1024);
    }
    const used = new Set(data.jobs.flatMap((job) => [...job.photos, ...job.files].map((item) => item.source)));
    for (const name of used) expect(Object.values(MEDIA)).toContain(name);
  });
});

describe('demo reset guards', () => {
  it('refuses any project other than the demo project', () => {
    expect(() => assertDemoProject('sv-smart-aide-demo')).not.toThrow();
    for (const id of ['smart-hands-live', 'demo-smart-hands-ops', '', undefined]) {
      expect(() => assertDemoProject(id)).toThrow(/refused/);
    }
  });

  it('flags events inside a running or finished reset window only', () => {
    const lock = { startedAt: new Date(1000), finishedAt: new Date(2000), inProgress: false };
    expect(withinReset(lock, 1500)).toBe(true);
    expect(withinReset(lock, 999)).toBe(false);
    expect(withinReset(lock, 2001)).toBe(false);
    expect(withinReset({ startedAt: { toMillis: () => 1000 }, inProgress: true }, 99999)).toBe(true);
    expect(withinReset(undefined, 1500)).toBe(false);
    expect(withinReset(lock, Number.NaN)).toBe(false);
  });

  it('uses the document commit time for writes and the event time plus grace for deletes', () => {
    const lock = { startedAt: new Date(1000), finishedAt: new Date(2000), inProgress: false };
    const snap = (ms) => ({ exists: true, updateTime: { toMillis: () => ms } });
    const gone = { exists: false };
    // onDocumentCreated: event.data is the snapshot; delivery time (event.time) is ignored.
    expect(writtenDuringReset(lock, { data: snap(1500), time: new Date(9999).toISOString() })).toBe(true);
    expect(writtenDuringReset(lock, { data: snap(2500), time: new Date(1500).toISOString() })).toBe(false);
    // onDocumentWritten: event.data is a Change.
    expect(writtenDuringReset(lock, { data: { before: gone, after: snap(1200) } })).toBe(true);
    // Deletes fall back to the event time, with a grace window after the reset...
    const later = 10_000_000;
    expect(writtenDuringReset(lock, { data: { before: snap(500), after: gone }, time: new Date(2000 + DELETE_GRACE_MS).toISOString() }, later)).toBe(true);
    expect(writtenDuringReset(lock, { data: { before: snap(500), after: gone }, time: new Date(2001 + DELETE_GRACE_MS).toISOString() }, later)).toBe(false);
    // ...or are skipped when handled during the reset or its grace period, whatever the event time says.
    const badTime = { data: { before: snap(500), after: gone }, time: new Date(10).toISOString() };
    expect(writtenDuringReset(lock, badTime, 1500)).toBe(true);
    expect(writtenDuringReset(lock, badTime, 2000 + DELETE_GRACE_MS)).toBe(true);
    expect(writtenDuringReset(lock, badTime, 2001 + DELETE_GRACE_MS)).toBe(false);
    expect(writtenDuringReset({ startedAt: new Date(1000), inProgress: true }, { data: { before: snap(1), after: gone } }, 5000)).toBe(true);
    // Creates and updates never use the handling time.
    expect(writtenDuringReset(lock, { data: snap(500) }, 1500)).toBe(false);
  });
});
