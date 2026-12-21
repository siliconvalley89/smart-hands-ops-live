export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const TYPES = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain', csv: 'text/csv', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
};
export const ATTACHMENT_ACCEPT = Object.keys(TYPES).map((ext) => '.' + ext).join(',');

// Browser MIME values vary (especially for CSV/Office documents). Normalize common empty,
// generic or platform-specific types, but reject an explicit mismatch.
export function attachmentType(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  const type = TYPES[ext];
  const reported = file.type?.toLowerCase();
  if (!type || !file.name.includes('.') || file.name.length > 255 ||
      file.size <= 0 || file.size >= MAX_ATTACHMENT_BYTES) return null;
  if (!reported || reported === 'application/octet-stream' || reported === type ||
      (ext === 'csv' && ['application/vnd.ms-excel', 'text/plain'].includes(reported))) return type;
  return null;
}
export function canUploadJobAttachment(job, profile, email) {
  if (profile.role === 'admin') return true;
  if (job.status === 'Completed' || job.invoiceSent) return false;
  if (profile.role === 'client') return true; // verified and ownership enforced by both rule sets
  if (profile.role === 'adminAssistant') return job.billingMigrated === true;
  return ['tech', 'seniorConsultant'].includes(profile.role) && job.billingMigrated === true && job.assignedTechEmail === email;
}
