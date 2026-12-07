// POST /api/seen
// The website's own counters: one more "this happened today" (see lib/numbers.js for the list).
// The body is a small piece of JSON sent as plain text, { e: 'qr', s: 'pamphlet' }. Nothing about
// the visitor is kept. Anything that is not a counter we know is ignored, and the answer is always
// empty, so the website never waits on it.
const { todayInCapeTown } = require('../lib/hours');
const { bump } = require('../lib/store');
const { counterField } = require('../lib/numbers');

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let data = {};
  try {
    data = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  } catch (err) {
    return res.status(204).end();
  }
  const field = counterField(data.e, data.s, req.headers && req.headers['user-agent']);
  if (field) {
    try {
      await bump(todayInCapeTown(), field);
    } catch (err) {
      console.error('counter failed:', err);
    }
  }
  return res.status(204).end();
};
