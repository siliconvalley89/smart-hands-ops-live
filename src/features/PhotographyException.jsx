import { useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';
import { isFieldRole } from '../lib/roles';

export default function PhotographyException({ job, profile }) {
  const [reason, setReason] = useState('facility-restricted');
  const [evidence, setEvidence] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = job.photoException;
  const active = current?.technicianEmail === job.assignedTechEmail;
  const canRequest = isFieldRole(profile.role) && job.status === 'On Site' && job.checkInAt &&
    (!active || !['pending', 'approved'].includes(current?.status));
  const canReview = profile.role === 'admin' && active && current?.status === 'pending' && job.status !== 'Completed';
  if (!current && !canRequest) return null;
  const submit = async (action) => {
    setBusy(true); setError('');
    try { await httpsCallable(functions, 'reviewPhotoException')({ jobId: job.id, action, reason, evidence, confirmation, reviewNote }); }
    catch (err) { setError(err.message || 'Unable to save photography exception.'); }
    finally { setBusy(false); }
  };
  return <section className="mb-4 rounded-xl border border-slate-700 p-3 space-y-2 text-sm text-slate-200">
    <h3 className="font-semibold">Photography exception</h3>
    {current && <div className="space-y-1 break-words">
      <p>Status: {active ? current.status : 'Reassignment — new approval required'}</p>
      <p>Reason: {current.reason}</p><p className="whitespace-pre-wrap">{current.evidence}</p>
      <p>Confirmation: {current.confirmation}</p>
      {current.reviewedBy && <p>Reviewed by {current.reviewedBy}: {current.reviewNote}</p>}
    </div>}
    {canRequest && <>
      <p>Do not capture prohibited photos. Record actual completion evidence, inventory and discrepancies, and any client/facility confirmation. Do not include credentials or access codes.</p>
      <select aria-label="Photography restriction" value={reason} onChange={e => setReason(e.target.value)} className="w-full bg-slate-900 rounded-lg p-2">
        <option value="facility-restricted">Photography restricted by facility</option><option value="facility-provided">Evidence supplied by facility personnel</option>
      </select>
      <textarea aria-label="Written completion evidence" value={evidence} onChange={e => setEvidence(e.target.value)} maxLength={4000} placeholder="Detailed work performed, equipment, results and exceptions (60+ characters)" className="w-full bg-slate-900 rounded-lg p-2"/>
      <input aria-label="Client or facility confirmation reference" value={confirmation} onChange={e => setConfirmation(e.target.value)} maxLength={500} placeholder="Client/facility confirmation reference" className="w-full bg-slate-900 rounded-lg p-2"/>
      <button disabled={busy || evidence.trim().length < 60 || confirmation.trim().length < 5} onClick={() => submit('request')} className="rounded-lg bg-teal-700 p-2 disabled:opacity-50">Request evidence exception</button>
    </>}
    {canReview && <>
      <p>Review written evidence and independently confirm site restrictions and client acceptance before approving.</p>
      <input aria-label="Administrator review note" value={reviewNote} onChange={e => setReviewNote(e.target.value)} maxLength={500} placeholder="Review decision and verification reference" className="w-full bg-slate-900 rounded-lg p-2"/>
      <div className="flex gap-2"><button disabled={busy || reviewNote.trim().length < 5} onClick={() => submit('approve')} className="rounded-lg bg-teal-700 p-2 disabled:opacity-50">Approve exception</button><button disabled={busy || reviewNote.trim().length < 5} onClick={() => submit('reject')} className="rounded-lg bg-rose-700 p-2 disabled:opacity-50">Reject</button></div>
    </>}
    {error && <p role="alert" className="text-rose-300">{error}</p>}
  </section>;
}
