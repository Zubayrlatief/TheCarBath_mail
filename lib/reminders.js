// The daily reminder runs, called by Vercel Cron (see vercel.json; times are UTC, Cape Town is UTC+2).
//
//   evening (about 18:00): each client booked for tomorrow gets a reminder, and the team gets
//                          tomorrow's run sheet.
//   morning (about 06:00, before the first job at 08:00): the team gets today's run sheet,
//                          and on a Monday last week's numbers (QR scans, taps, bookings).
//
// On the Hobby plan a cron may fire anywhere within its hour, and occasionally twice, so every
// email is marked as sent (markOnce) and a repeat run sends nothing new.
const { todayInCapeTown, tomorrowInCapeTown } = require('./hours');
const { bookingsOn, markOnce, unmark } = require('./store');
const { weekNumbers } = require('./numbers');
const mail = require('./mail');

/** Vercel sends `Authorization: Bearer $CRON_SECRET`. Without the secret configured, nothing runs. */
function authorised(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.authorization === `Bearer ${secret}`;
}

async function sendOnce(kind, id, message) {
  if (!(await markOnce(kind, id))) return 'already-sent';
  try {
    await mail.send(message);
    return 'sent';
  } catch (err) {
    await unmark(kind, id).catch(() => {});
    console.error(`reminder ${kind} ${id} failed:`, err);
    return 'failed';
  }
}

async function evening() {
  const date = tomorrowInCapeTown();
  const bookings = await bookingsOn(date);
  const clients = {};
  for (const b of bookings) {
    clients[mail.shortRef(b.id)] = b.email ? await sendOnce('remind', b.id, mail.clientReminder(b)) : 'no-email';
  }
  const team = bookings.length ? await sendOnce('sheet-evening', date, mail.teamRunSheet(date, bookings, 'tomorrow')) : 'no-bookings';
  return { run: 'evening', date, bookings: bookings.length, clients, team };
}

async function morning() {
  const date = todayInCapeTown();
  const bookings = await bookingsOn(date);
  const team = bookings.length ? await sendOnce('sheet-morning', date, mail.teamRunSheet(date, bookings, 'today')) : 'no-bookings';
  // On a Monday the team also gets last week's numbers, even when they are all nought:
  // "nobody scanned the pamphlet" is worth knowing too.
  let numbers = 'not-monday';
  if (new Date(`${date}T12:00:00Z`).getUTCDay() === 1) numbers = await sendOnce('numbers', date, mail.teamWeekNumbers(await weekNumbers(date)));
  return { run: 'morning', date, bookings: bookings.length, team, numbers };
}

function handler(run) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!authorised(req)) return res.status(401).json({ error: 'Unauthorised' });
    try {
      const result = await run();
      console.log('reminders', JSON.stringify(result));
      return res.status(200).json({ ok: true, ...result });
    } catch (err) {
      console.error('reminder run failed:', err);
      return res.status(500).json({ ok: false, error: 'Reminder run failed' });
    }
  };
}

module.exports = { evening, morning, handler, authorised };
