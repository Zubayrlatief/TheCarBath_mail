// POST /api/cancel { date, time, bookingId }
// Frees a booked slot so someone else can take it. Needs the booking ID from the booking
// email, so only the owner (or the customer who booked) can do it.
const { releaseIfOwner } = require('../lib/store');

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  let data = {};
  try { data = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); } catch { return res.status(400).json({ error: 'Invalid JSON body' }); }
  const { date, time, bookingId } = data;
  if (!date || !time || !bookingId) return res.status(400).json({ error: 'date, time and bookingId are required' });
  try {
    const freed = await releaseIfOwner(date, time, bookingId);
    return res.status(freed ? 200 : 404).json({ ok: freed, message: freed ? 'Slot freed' : 'No booking with that ID at that time' });
  } catch (err) {
    console.error('cancel error:', err);
    return res.status(500).json({ error: 'Could not cancel' });
  }
};
