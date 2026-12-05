// The services the website offers, so emails can show a name and price instead of an ID.
// A wash or a valet costs more on an SUV or bakkie (suvPrice); the Executive Detail is one
// price for any car. Keep in step with src/data/site.js on the website (priceLabel, suvLabel).

const SERVICES = {
  'essential-wash': { name: 'Essential Wash', price: 'R160', suvPrice: 'R200' },
  'signature-valet': { name: 'Signature Valet', price: 'R450', suvPrice: 'R650' },
  'executive-detail': { name: 'Executive Detail', price: 'R1500' },
};

const SIZES = ['car', 'suv'];

/** 'car' or 'suv' as the booking form sends it; '' when it sent neither (an older copy of the page). */
function sizeOf(value) {
  const v = String(value || '').trim().toLowerCase();
  return SIZES.includes(v) ? v : '';
}

/**
 * { name, price, size, priceNote } for a service ID and the size of the vehicle.
 * With no size, price is the car price and priceNote says what an SUV or bakkie pays, so
 * nobody is told the lower price as if it were certain. An unknown service is shown as sent.
 */
function serviceInfo(id, vehicleSize) {
  const size = sizeOf(vehicleSize);
  const service = SERVICES[id];
  if (!service) return { name: String(id || 'Service'), price: '', size, priceNote: '' };
  const bySize = Boolean(service.suvPrice);
  return {
    name: service.name,
    price: size === 'suv' && bySize ? service.suvPrice : service.price,
    size,
    priceNote: !size && bySize ? `${service.suvPrice} for an SUV or bakkie` : '',
  };
}

module.exports = { SERVICES, serviceInfo, sizeOf };
