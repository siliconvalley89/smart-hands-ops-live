const test = require('node:test');
const assert = require('node:assert/strict');
const { linkProblem, issueProblem, completionEvidencePresent } = require('./projectInvoice');
const open = { companyId:'acme', status:'Assigned', billingMigrated:true, invoiceSent:false };
test('only same-company open genuine zero-charge jobs can link', () => {
  assert.equal(linkProblem(open,open,{}, {},false,false), null);
  for (const child of [{...open,companyId:'other'}, {...open,invoiceSent:true}, {...open,isTestData:true}, {...open,invoiceParentId:'x'}, {...open,invoiceChildIds:['y']}])
    assert.ok(linkProblem(open,child,{}, {},false,false));
  assert.ok(linkProblem(open,open,{}, {serviceFee:1},false,false));
  assert.ok(linkProblem(open,open,{}, {},true,false));
  assert.ok(linkProblem(open,open,{}, {},false,true));
  assert.ok(linkProblem({...open,invoiceChildIds:['1','2','3']},open,{}, {},false,false));
});
test('only closed linked work can produce one invoice', () => {
  const anchor = {...open,status:'Completed',adminSignedOff:true,invoiceChildIds:['child']};
  const child = {...open,status:'Completed',adminSignedOff:true,invoiceParentId:'anchor'};
  assert.equal(issueProblem('anchor',anchor,[child],{serviceFee:1962}), null);
  assert.ok(issueProblem('anchor',anchor,[open],{serviceFee:1962}));
  assert.ok(issueProblem('anchor',anchor,[{...child,invoiceSent:true}],{serviceFee:1962}));
  assert.ok(issueProblem('anchor',anchor,[{...child,companyId:'other'}],{serviceFee:1962}));
  assert.ok(issueProblem('anchor',anchor,[child],{serviceFee:0}));
  assert.ok(issueProblem('anchor',{...anchor,invoiceSent:true},[child],{serviceFee:1962}));
});

test('linked closeout preserves photo controls including current assignment', () => {
  const job = { assignedTechEmail: 'assigned@example.test' };
  assert.equal(completionEvidencePresent(job), false);
  assert.equal(completionEvidencePresent({ ...job, photoCounts: { before: 1, after: 1 } }), true);
  assert.equal(completionEvidencePresent({ ...job, photoException: { status: 'pending', technicianEmail: job.assignedTechEmail } }), false);
  assert.equal(completionEvidencePresent({ ...job, photoException: { status: 'approved', technicianEmail: job.assignedTechEmail } }), true);
  assert.equal(completionEvidencePresent({ ...job, photoException: { status: 'approved', technicianEmail: 'previous@example.test' } }), false);
});
