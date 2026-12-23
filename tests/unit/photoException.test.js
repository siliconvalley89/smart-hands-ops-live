import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const { photoExceptionDecision } = createRequire(import.meta.url)('../../functions/photoException');
const tech = { role: 'tech', email: 'tech@example.test', email_verified: true };
const admin = { role: 'admin', email: 'admin@example.test', email_verified: true };
const job = { status: 'On Site', checkInAt: new Date(), assignedTechEmail: tech.email };
const request = { action: 'request', reason: 'facility-restricted', evidence: 'Inventory reconciled, all rack positions and connections verified; no exceptions.', confirmation: 'Client confirmation reference' };
describe('photography exception', () => {
  it('requires detailed evidence from the assigned verified checked-in technician', () => {
    expect(photoExceptionDecision(job, tech, request).receipt.status).toBe('pending');
    expect(photoExceptionDecision(job, {...tech,email:'other@test.dev'}, request).error).toBeTruthy();
    expect(photoExceptionDecision(job, {...tech,email_verified:false}, request).error).toBeTruthy();
    expect(photoExceptionDecision(job, tech, {...request,evidence:''}).error).toBeTruthy();
    expect(photoExceptionDecision({...job,checkInAt:null}, tech, request).error).toBeTruthy();
  });
  it('only verified admin can approve a current pending request with a review note', () => {
    const pending = {...job,photoException:photoExceptionDecision(job,tech,request).receipt};
    const approval = {action:'approve',reviewNote:'Confirmed with client'};
    expect(photoExceptionDecision(pending, tech, approval).error).toBeTruthy();
    expect(photoExceptionDecision(pending, admin, approval).receipt.status).toBe('approved');
    expect(photoExceptionDecision({...pending,assignedTechEmail:'other@test.dev'}, admin, approval).error).toBeTruthy();
    expect(photoExceptionDecision(pending, admin, {...approval,reviewNote:''}).error).toBeTruthy();
  });
});
