// Cancelling a booking. Needs the booking ID, which only the team's emails carry.
//
//   GET  /api/cancel?id=...                 a page showing the booking with a Cancel button
//   POST /api/cancel  (form: id)            cancels it, frees the time, emails the client and team
//   POST /api/cancel  { bookingId, date?, time? }   the same, as JSON
//
// The link in the email only opens the page; cancelling needs the button. Mail scanners open
// links on their own, and they must never cancel a booking by doing so.
const { getBooking, cancelBooking } = require('../lib/store');
const mail = require('../lib/mail');

const { esc, layout, p, h1, facts } = mail;

function page(res, status, title, body) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  return res.status(status).send(layout({ preheader: title, body, footer: 'The Car Bath · team page' }).replace('<title>The Car Bath</title>', `<title>${esc(title)} · The Car Bath</title>`));
}

function summary(b) {
  return facts([
    ['When', esc(mail.when(b))],
    ['Service', esc(mail.serviceLine(b))],
    ['Client', esc(b.name)],
    ['Phone', esc(b.phone)],
    ['Where', esc(mail.whereLine(b))],
    ['Booking ref', esc(mail.shortRef(b.id))],
  ]);
}

async function tellEveryone(b) {
  const out = { client: false, team: false };
  if (b.email) {
    try { await mail.send(mail.clientCancelled(b)); out.client = true; } catch (err) { console.error('cancel: client email failed', err); }
  }
  try { await mail.send(mail.teamCancelled(b)); out.team = true; } catch (err) { console.error('cancel: team email failed', err); }
  return out;
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  if (req.method === 'GET') {
    const id = String(req.query?.id || '');
    const b = id ? await getBooking(id).catch(() => null) : null;
    if (!b) {
      return page(res, 404, 'Booking not found', h1('Booking not found') + p('It may already have been cancelled. Nothing else needs doing.'));
    }
    return page(res, 200, 'Cancel this booking?', [
      h1('Cancel this booking?'),
      summary(b),
      p('Cancelling frees the time on the website and emails the client to say so.', 'font-size:14px'),
      `<form method="post" action="/api/cancel" style="margin:8px 0 16px"><input type="hidden" name="id" value="${esc(b.id)}"><button type="submit" style="background:#B3261E;color:#FFFFFF;border:0;padding:12px 18px;font-size:15px;font-weight:700;border-radius:2px;cursor:pointer">Cancel this booking</button></form>`,
      p('Changed your mind? Just close this page.', 'font-size:13px;color:#5B6266'),
    ].join(''));
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let data = {};
  try { data = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); } catch { data = {}; }
  const isForm = String(req.headers['content-type'] || '').includes('application/x-www-form-urlencoded');
  const bookingId = String(data.id || data.bookingId || '');
  if (!bookingId) {
    return isForm ? page(res, 400, 'Missing booking', h1('Missing booking') + p('Open the cancel link from the booking email again.'))
      : res.status(400).json({ error: 'bookingId is required' });
  }

  let cancelled = null;
  try {
    cancelled = await cancelBooking(bookingId, data.date, data.time);
  } catch (err) {
    console.error('cancel error:', err);
    return isForm ? page(res, 500, 'Could not cancel', h1('Could not cancel') + p('Something went wrong. Try again in a minute.'))
      : res.status(500).json({ error: 'Could not cancel' });
  }

  if (!cancelled) {
    return isForm ? page(res, 404, 'Booking not found', h1('Booking not found') + p('It may already have been cancelled. Nothing else needs doing.'))
      : res.status(404).json({ ok: false, message: 'No booking with that ID' });
  }

  const told = cancelled.name ? await tellEveryone(cancelled) : { client: false, team: false };
  if (isForm) {
    return page(res, 200, 'Booking cancelled', [
      h1('Booking cancelled'),
      summary(cancelled),
      p(`The time is free on the website again.${told.client ? ` ${esc(cancelled.firstName)} has been emailed.` : ' The client could not be emailed: please WhatsApp them.'}`),
    ].join(''));
  }
  return res.status(200).json({ ok: true, message: 'Booking cancelled', clientEmailed: told.client });
};
