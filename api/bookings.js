const nodemailer = require('nodemailer');
const { v4: uuidv4 } = require('uuid');
const { isBookable } = require('../lib/hours');
const { claim, release } = require('../lib/store');

// Customer text goes into an HTML email, so it is escaped first.
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
}

function createTransporter() {
  return nodemailer.createTransport({
    host: process.env.EMAIL_HOST || 'smtp.gmail.com',
    port: parseInt(process.env.EMAIL_PORT || '587', 10),
    secure: false,
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASS
    }
  });
}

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
  return { ok: missing.length === 0, missing };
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

  const {
    service, businessPark, customBusinessPark, firstName, lastName, email, phone,
    vehicleMake, vehicleModel, vehicleYear, vehicleColor, preferredDate, preferredTime, notes, agreedToTerms
  } = data;

  const park = (businessPark || '').toLowerCase();
  const location = park === 'other' || park === 'private' ? (customBusinessPark || 'Custom Location') : businessPark;

  // Opening hours: Saturday 9-6, Sunday 10-6, one-hour slots, from tomorrow on.
  if (!isBookable(preferredDate, preferredTime)) {
    return res.status(409).json({
      error: 'Outside opening hours',
      message: 'We are not open at that time. Please choose a Saturday or Sunday slot.',
      date: preferredDate,
      time: preferredTime
    });
  }

  const fullName = [firstName, lastName].filter(Boolean).join(' ').trim();
  const bookingId = uuidv4();

  // One car at a time: claim the date and time first. With Redis this is SET NX, so two
  // people pressing Book at the same moment cannot both get it.
  const claimed = await claim(preferredDate, preferredTime, { bookingId, location, reservedAt: new Date().toISOString() });
  if (!claimed) {
    return res.status(409).json({
      error: 'Time slot is already booked',
      message: 'Someone has just booked that time. Please choose another.',
      date: preferredDate,
      time: preferredTime
    });
  }

  const html = `
    <h2>New Booking Request</h2>
    <p><strong>Name:</strong> ${esc(fullName)}</p>
    <p><strong>Email:</strong> ${esc(email)}</p>
    <p><strong>Phone:</strong> ${esc(phone)}</p>
    <p><strong>Service:</strong> ${esc(service)}</p>
    <p><strong>Location:</strong> ${esc(location)}</p>
    <p><strong>Booking ID:</strong> ${bookingId}</p>
    <p><strong>Date:</strong> ${esc(preferredDate)}</p>
    <p><strong>Time:</strong> ${esc(preferredTime)}</p>
    <hr />
    <p><strong>Vehicle:</strong> ${esc(vehicleMake)}</p>
    ${vehicleModel ? `<p><strong>Vehicle Model:</strong> ${esc(vehicleModel)}</p>` : ''}
    ${vehicleYear ? `<p><strong>Vehicle Year:</strong> ${esc(vehicleYear)}</p>` : ''}
    ${vehicleColor ? `<p><strong>Vehicle Color:</strong> ${esc(vehicleColor)}</p>` : ''}
    ${notes ? `<p><strong>Notes:</strong> ${esc(notes)}</p>` : ''}
    <p><strong>Agreed To Terms:</strong> ${agreedToTerms ? 'Yes' : 'No'}</p>
  `;

  try {
    const transporter = createTransporter();
    await transporter.sendMail({
      from: `"The Car Bath Website" <${process.env.EMAIL_USER}>`,
      to: process.env.NOTIFY_TO || process.env.EMAIL_USER,
      replyTo: email,
      subject: `New Booking – ${String(service).replace(/[\r\n]/g, ' ')} – ${fullName.replace(/[\r\n]/g, ' ')} – ${preferredDate} ${preferredTime}`,
      html
    });
    return res.status(200).json({ ok: true, message: 'Booking email sent', bookingId, date: preferredDate, time: preferredTime, location });
  } catch (err) {
    console.error('Email error:', err);
    // The email did not go, so the owner never heard of this booking: free the slot again.
    await release(preferredDate, preferredTime).catch(() => {});
    return res.status(500).json({ ok: false, error: 'Failed to send email' });
  }
};
