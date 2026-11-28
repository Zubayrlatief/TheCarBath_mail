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

/** 'YYYY-MM-DD' plus n days. */
function addDays(date, n) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Tomorrow's date in Cape Town, 'YYYY-MM-DD'. */
function tomorrowInCapeTown() {
  return addDays(todayInCapeTown(), 1);
}

// Cape Town is UTC+2 all year (no daylight saving), so a local slot maps to UTC by taking 2 hours off.
const SAST_OFFSET_HOURS = 2;

/** The UTC instant a local 'YYYY-MM-DD' + 'HH:MM' starts at. */
function slotStartUtc(date, time) {
  const [h, m] = String(time).split(':').map(Number);
  return new Date(Date.UTC(...date.split('-').map((v, i) => (i === 1 ? Number(v) - 1 : Number(v))), h - SAST_OFFSET_HOURS, m || 0));
}

/** 'Saturday 29 November' */
function prettyDate(date) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-ZA', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).replace(',', '');
}

/** '10:00' -> '10am', '13:00' -> '1pm', '13:30' -> '1:30pm' */
function prettyTime(time) {
  const [h, m] = String(time).split(':').map(Number);
  const suffix = h >= 12 ? 'pm' : 'am';
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${suffix}`;
}

module.exports = { OPEN, slotsFor, isBookable, todayInCapeTown, tomorrowInCapeTown, addDays, slotStartUtc, prettyDate, prettyTime };
