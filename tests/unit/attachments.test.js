import { describe, expect, it } from 'vitest';
import { attachmentType, canUploadJobAttachment, MAX_ATTACHMENT_BYTES } from '../../src/lib/attachments';

describe('attachment types and limits', () => {
  const pdf = { name: 'Migration.PDF', type: 'application/pdf', size: 2048 };
  it('accepts allowed documents under 25 MB and normalizes platform MIME values', () => {
    expect(attachmentType({ ...pdf, size: MAX_ATTACHMENT_BYTES - 1 })).toBe('application/pdf');
    expect(attachmentType({ name: 'ports.csv', type: 'application/vnd.ms-excel', size: 12 })).toBe('text/csv');
    expect(attachmentType({ ...pdf, type: '' })).toBe('application/pdf');
  });
  it('rejects dangerous names/types, empty and oversized files', () => {
    for (const file of [
      { ...pdf, name: 'bad.exe' }, { ...pdf, name: 'bad.svg' },
      { ...pdf, name: 'bad.xlsm' }, { ...pdf, type: 'text/html' },
      { ...pdf, size: MAX_ATTACHMENT_BYTES }, { ...pdf, size: 0 },
    ]) expect(attachmentType(file)).toBe(null);
  });
});

describe('attachment role UI', () => {
  const job = { status: 'Assigned', billingMigrated: true, assignedTechEmail: 'tech@example.com' };
  it('allows manager, member, assistant and assigned field staff on open jobs', () => {
    for (const role of ['admin', 'adminAssistant', 'client', 'tech', 'seniorConsultant']) {
      expect(canUploadJobAttachment(job, { role }, 'tech@example.com')).toBe(true);
    }
    expect(canUploadJobAttachment(job, { role: 'tech' }, 'other@example.com')).toBe(false);
  });
  it('non-admins cannot upload to completed or invoiced jobs', () => {
    for (const role of ['adminAssistant', 'client', 'tech']) {
      expect(canUploadJobAttachment({ ...job, status: 'Completed' }, { role }, 'tech@example.com')).toBe(false);
      expect(canUploadJobAttachment({ ...job, invoiceSent: true }, { role }, 'tech@example.com')).toBe(false);
    }
  });
});
