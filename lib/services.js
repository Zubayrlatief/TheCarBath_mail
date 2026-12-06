// The services the website offers, so emails can show a name and price instead of an ID.
// A price depends on two things:
//   size:  a wash or a valet costs more on an SUV or bakkie (suvPrice);
//   place: `price` and `suvPrice` are for a car dropped at our bay. When we come to the client
//          (a mobile or on-site booking) the prices in `home` apply.
// The Executive Detail is one price for any car, anywhere.
// Keep in step with src/data/site.js on the website (priceLabel, suvLabel and home).

const SERVICES = {
  'essential-wash': { name: 'Essential Wash', price: 'R160', suvPrice: 'R200', home: { price: 'R180', suvPrice: 'R220' } },
  'signature-valet': { name: 'Signature Valet', price: 'R450', suvPrice: 'R650', home: { price: 'R550', suvPrice: 'R750' } },
  'executive-detail': { name: 'Executive Detail', price: 'R1500' },
};

const SIZES = ['car', 'suv'];

/** 'car' or 'suv' as the booking form sends it; '' when it sent neither (an older copy of the page). */
function sizeOf(value) {
  const v = String(value || '').trim().toLowerCase();
  return SIZES.includes(v) ? v : '';
}

/**
 * { name, price, size, priceNote } for a service ID, the size of the vehicle and the kind of booking
 * ('mobile', 'onsite' or 'dropoff'). Only a drop-off gets the bay prices.
 * With no size, price is the car price and priceNote says what an SUV or bakkie pays, so
 * nobody is told the lower price as if it were certain. An unknown service is shown as sent.
 */
function serviceInfo(id, vehicleSize, mode) {
  const size = sizeOf(vehicleSize);
  const service = SERVICES[id];
  if (!service) return { name: String(id || 'Service'), price: '', size, priceNote: '' };
  const prices = mode !== 'dropoff' && service.home ? service.home : service;
  const bySize = Boolean(prices.suvPrice);
  return {
    name: service.name,
    price: size === 'suv' && bySize ? prices.suvPrice : prices.price,
    size,
    priceNote: !size && bySize ? `${prices.suvPrice} for an SUV or bakkie` : '',
  };
}

module.exports = { SERVICES, serviceInfo, sizeOf };
