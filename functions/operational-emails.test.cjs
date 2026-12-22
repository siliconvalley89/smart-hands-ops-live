const test = require('node:test');
const assert = require('node:assert/strict');
const { operationalTemplates } = require('./operationalEmails');
const fallback = 'template_status';
const legacy = { customer: fallback, management: fallback, billing: fallback };
test('missing configuration retains all current routes', () => {
  for (const config of [undefined, null, {}, 42]) assert.deepEqual(operationalTemplates(config, fallback), legacy);
});
test('routes each channel independently to its dedicated template', () => {
  assert.deepEqual(operationalTemplates({
    customerTemplateId: ' template_customer ',
    managementTemplateId: 'template_management',
    billingTemplateId: 'template_billing',
  }, fallback), { customer: 'template_customer', management: 'template_management', billing: 'template_billing' });
});
test('partial rollout and removal preserve legacy delivery for unconfigured channels', () => {
  assert.deepEqual(operationalTemplates({ customerTemplateId: 'template_customer' }, fallback),
    { ...legacy, customer: 'template_customer' });
});
test('invalid IDs are ignored, including URL, interpolation, wrong type and overlength', () => {
  for (const invalid of ['https://example.test', '{{id}}', 12, {}, 'a'.repeat(101), fallback]) {
    assert.deepEqual(operationalTemplates({ billingTemplateId: invalid }, fallback), legacy);
  }
});
test('duplicate IDs cannot route two channels through the same dedicated template', () => {
  assert.deepEqual(operationalTemplates({ customerTemplateId: 'template_duplicate', managementTemplateId: 'template_duplicate', billingTemplateId: 'template_bill' }, fallback),
    { ...legacy, billing: 'template_bill' });
});
