// GET /api/slots?date=YYYY-MM-DD
// The bookable start times on a date (opening hours) and which of them are taken.
const { slotsFor, todayInCapeTown } = require('../lib/hours');
const { takenOn, persistent } = require('../lib/store');

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const date = String(req.query?.date || '');
  const times = date > todayInCapeTown() ? slotsFor(date) : [];
  try {
    const taken = await takenOn(date, times);
    return res.status(200).json({ date, open: times.length > 0, times, taken, persistent });
  } catch (err) {
    console.error('slots error:', err);
    // Better to show every time than none: the owner still confirms each booking.
    return res.status(200).json({ date, open: times.length > 0, times, taken: [], persistent, degraded: true });
  }
};
