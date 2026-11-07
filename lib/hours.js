// Opening hours, from The Car Bath's Google Business Profile (read 8 Nov 2026):
//   Saturday 09:00-18:00, Sunday 10:00-18:00, Monday to Friday closed.
// Bookings are one-hour slots, one car at a time, so the last start is an hour before closing.
// Keep this in step with src/data/hours.js on the website.

const OPEN = {
  6: { open: 9, close: 18 }, // Saturday
  0: { open: 10, close: 18 }, // Sunday
};

const pad = (n) => String(n).padStart(2, '0');

/** Start times ('HH:00') for a 'YYYY-MM-DD' date, or [] when closed. */
function slotsFor(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return [];
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  const h = OPEN[day];
  if (!h) return [];
  const out = [];
  for (let t = h.open; t < h.close; t++) out.push(`${pad(t)}:00`);
  return out;
}

/** Today's date in Cape Town, 'YYYY-MM-DD'. */
function todayInCapeTown() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg' }).format(new Date());
}

/** True when the slot is a real opening-hours slot, and not today or earlier. */
function isBookable(date, time) {
  return date > todayInCapeTown() && slotsFor(date).includes(time);
}

module.exports = { OPEN, slotsFor, isBookable, todayInCapeTown };
