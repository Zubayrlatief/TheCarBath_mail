// POST /api/bookings
// Books a slot and confirms it straight away: the time is locked for everyone else, the client
// gets a confirmation email with a calendar invite, and the team gets the booking.
const { randomUUID } = require('crypto');
const { clock, whyNotBookable, todayInCapeTown } = require('../lib/hours');
const { claim, release, saveBooking, deleteBooking, markOnce, bump } = require('../lib/store');
const { cleanLabel, sourceKey } = require('../lib/numbers');
const { serviceInfo } = require('../lib/services');
const mail = require('../lib/mail');

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
}

const clean = (v, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function validate(body) {
  const required = [
    'service', 'businessPark', 'firstName', 'lastName',
    'email', 'phone', 'vehicleMake', 'preferredDate', 'preferredTime'
  ];
  const missing = required.filter(k => !body || !String(body[k] || '').trim());
  const park = (body?.businessPark || '').trim().toLowerCase();
  // 'other' (a named park or block) and 'private' (an address or the drop-off bay) carry the place in customBusinessPark.
  if ((park === 'other' || park === 'private') && !String(body?.customBusinessPark || '').trim()) {
    missing.push('customBusinessPark');
  }
  if (body?.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(body.email).trim())) missing.push('email');
  return { ok: missing.length === 0, missing: [...new Set(missing)] };
}

/** Mobile, on site or drop-off. Newer forms send it; older ones are told apart by the place. */
function modeOf(data, location) {
  const m = String(data.mode || '').toLowerCase();
  if (['mobile', 'onsite', 'dropoff'].includes(m)) return m;
  if (/^drop-?off at our bay/i.test(location)) return 'dropoff';
  if (String(data.businessPark).toLowerCase() === 'other') return 'onsite';
  return 'mobile';
}

module.exports = async (req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let data = {};
  try {
    data = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  } catch (err) {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }

  const v = validate(data);
  if (!v.ok) {
    return res.status(400).json({ error: 'Missing required fields', missing: v.missing });
  }

  const park = clean(data.businessPark).toLowerCase();
  const location = park === 'other' || park === 'private' ? clean(data.customBusinessPark) : clean(data.businessPark);
  const date = clean(data.preferredDate, 10);
  const time = clean(data.preferredTime, 5);

  // Opening hours: every day, 8am to 7pm, in one-hour slots, booked at least two hours ahead.
  const why = whyNotBookable(date, time);
  if (why) {
    return res.status(409).json({
      error: why === 'notice' ? 'Too little notice' : 'Outside opening hours',
      reason: why,
      message: why === 'notice'
        ? 'That time is less than two hours away, and we need two hours’ notice. Please choose a later time.'
        : 'We are not open at that time. Please choose a time between 8am and 6pm.',
      date,
      time
    });
  }

  // The price depends on the size of the vehicle (an SUV or bakkie pays more) and on the place:
  // a visit to the client costs more than a car dropped at our bay.
  const mode = modeOf(data, location);
  const { name: serviceName, price, size, priceNote } = serviceInfo(clean(data.service, 60), data.vehicleSize, mode);
  const firstName = clean(data.firstName, 60);
  const lastName = clean(data.lastName, 60);
  const booking = {
    id: randomUUID(),
    createdAt: clock.now().toISOString(),
    service: clean(data.service, 60),
    serviceName,
    price,
    size,
    priceNote,
    mode,
    location,
    date,
    time,
    firstName,
    lastName,
    name: [firstName, lastName].filter(Boolean).join(' '),
    email: clean(data.email, 200),
    phone: clean(data.phone, 40),
    vehicle: [data.vehicleMake, data.vehicleModel, data.vehicleYear, data.vehicleColor].map((x) => clean(x, 80)).filter(Boolean).join(', '),
    notes: String(data.notes ?? '').trim().slice(0, 1000),
    agreedToTerms: Boolean(data.agreedToTerms),
    // Where the client came from, as the website worked it out: "pamphlet / qr", "google.com / search", "direct".
    // `source` is their first visit in the last 60 days, `sourceVisit` is this one.
    source: cleanLabel(data.source),
    sourceVisit: cleanLabel(data.sourceVisit),
  };

  // One car at a time: claim the date and time first. With Redis this is SET NX, so two
  // people pressing Book at the same moment cannot both get it.
  const claimed = await claim(date, time, { bookingId: booking.id, location, reservedAt: booking.createdAt });
  if (!claimed) {
    return res.status(409).json({
      error: 'Time slot is already booked',
      message: 'Someone has just booked that time. Please choose another.',
      date,
      time
    });
  }

  try {
    await saveBooking(booking);
    // The team must hear about it, or nobody turns up: if this email fails, undo the booking.
    await mail.send(mail.teamNewBooking(booking));
  } catch (err) {
    console.error('Booking failed, slot released:', err);
    await deleteBooking(booking).catch(() => {});
    await release(date, time).catch(() => {});
    return res.status(500).json({ ok: false, error: 'We could not complete your booking. Please try again, or WhatsApp us on 068 507 0088.' });
  }

  // One more booking in today's numbers, under where the client came from. Never worth failing a booking over.
  try {
    await bump(todayInCapeTown(), `booking|${sourceKey(booking.source)}`);
  } catch (err) {
    console.error('Booking counter failed:', err);
  }

  // The client's confirmation. If it fails the booking still stands: the team has it and can WhatsApp them.
  let clientEmailed = false;
  try {
    if (await markOnce('confirm', booking.id)) {
      await mail.send(mail.clientConfirmation(booking));
      clientEmailed = true;
    }
  } catch (err) {
    console.error('Client confirmation email failed:', err);
  }

  return res.status(200).json({
    ok: true,
    confirmed: true,
    bookingId: booking.id,
    ref: mail.shortRef(booking.id),
    date,
    time,
    location,
    clientEmailed,
    // The website shows this under the heading "You're booked."
    message: clientEmailed
      ? `See you ${mail.when(booking)}. We've emailed your confirmation to ${booking.email}.`
      : `See you ${mail.when(booking)}. We'll WhatsApp you to confirm the details.`,
  });
};
