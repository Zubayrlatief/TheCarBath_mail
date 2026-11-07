// POST /api/check-availability { date, time }
// One car at a time, so a slot is free when nobody holds that date and time anywhere,
// and it is inside the opening hours.
const { isBookable } = require('../lib/hours');
const { takenOn } = require('../lib/store');

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let data = {};
  try {
    data = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  } catch {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }
  const { date, time } = data;
  if (!date || !time) return res.status(400).json({ error: 'Missing required fields', missing: ['date', 'time'].filter((f) => !data[f]) });

  if (!isBookable(date, time)) {
    return res.status(200).json({ available: false, date, time, reason: 'closed', message: 'We are not open at that time' });
  }
  try {
    const taken = await takenOn(date, [time]);
    const available = taken.length === 0;
    return res.status(200).json({ available, date, time, message: available ? 'Time slot is available' : 'Time slot is already booked' });
  } catch (err) {
    console.error('Availability check error:', err);
    // The booking itself re-checks atomically, so a failed read here can safely say yes.
    return res.status(200).json({ available: true, date, time, degraded: true });
  }
};
