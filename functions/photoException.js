const FIELD_ROLES = ['tech', 'seniorConsultant'];
const fail = (code, error) => ({ code, error });
const text = (value, min, max) => typeof value === 'string' && value.trim().length >= min && value.trim().length <= max;
function photoExceptionDecision(job, token, data) {
  const previous = job.photoException;
  if (token?.email_verified !== true || !token.email) return fail('permission-denied', 'Verified account required.');
  if (data?.action === 'request') {
    if (!FIELD_ROLES.includes(token.role) || job.assignedTechEmail !== token.email) return fail('permission-denied', 'Assigned technician only.');
    if (!job.checkInAt || job.status !== 'On Site') return fail('failed-precondition', 'Check in before submitting evidence.');
    if (previous?.technicianEmail === token.email && ['pending', 'approved'].includes(previous.status)) return fail('failed-precondition', 'An active exception already exists.');
    if (!['facility-restricted', 'facility-provided'].includes(data.reason) || !text(data.evidence, 60, 4000) || !text(data.confirmation, 5, 500)) {
      return fail('invalid-argument', 'Provide a detailed completion report and facility/client confirmation reference.');
    }
    return { receipt: { status: 'pending', reason: data.reason, evidence: data.evidence.trim(), confirmation: data.confirmation.trim(), technicianEmail: token.email } };
  }
  if (!['approve', 'reject'].includes(data?.action) || token.role !== 'admin') return fail('permission-denied', 'Verified administrator only.');
  if (!previous || previous.status !== 'pending' || previous.technicianEmail !== job.assignedTechEmail || previous.technicianEmail === token.email) return fail('failed-precondition', 'No current request to review.');
  if (!text(data.reviewNote, 5, 500)) return fail('invalid-argument', 'Record your review decision.');
  return { receipt: { ...previous, status: data.action === 'approve' ? 'approved' : 'rejected', reviewedBy: token.email, reviewNote: data.reviewNote.trim() } };
}
module.exports = { photoExceptionDecision };
