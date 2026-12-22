// Optional non-secret template IDs. Invalid, missing or duplicate selections keep the
// established status template for the affected channel. Never retry a provider send
// with another template: an ambiguous failure could have delivered the first message.
const FIELDS = {
  customer: 'customerTemplateId',
  management: 'managementTemplateId',
  billing: 'billingTemplateId',
};

function operationalTemplates(config, fallback) {
  const entries = Object.entries(FIELDS).map(([channel, field]) => {
    const id = typeof config?.[field] === 'string' ? config[field].trim() : '';
    return [channel, /^[A-Za-z0-9_-]{1,100}$/.test(id) && id !== fallback ? id : ''];
  });
  return Object.fromEntries(entries.map(([channel, id]) => [
    channel,
    id && entries.filter(([, other]) => other === id).length === 1 ? id : fallback,
  ]));
}

module.exports = { operationalTemplates };
