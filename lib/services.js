// The services the website offers, so emails can show a name and price instead of an ID.
// Keep in step with src/data/site.js on the website (services: id, name, price).

const SERVICES = {
  'essential-wash': { name: 'Essential Wash', price: 'R160' },
  'signature-valet': { name: 'Signature Valet', price: 'R450' },
  'executive-detail': { name: 'Executive Detail', price: 'R1500' },
};

/** { name, price } for a service ID; an unknown value is shown as sent, with no price. */
function serviceInfo(id) {
  return SERVICES[id] || { name: String(id || 'Service'), price: '' };
}

module.exports = { SERVICES, serviceInfo };
