// Where bookings live. One car at a time, so a slot is just the date and the time.
//
// With Upstash Redis configured (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN, or the
// KV_REST_API_URL + KV_REST_API_TOKEN names the Vercel integration uses), everything survives
// cold starts and is shared by every function. Without it we fall back to process memory, which
// forgets on every cold start: fine for local testing, not for the live site. `persistent`
// reports which one is in use.
//
// Keys:
//   carbath:slot:{date}:{time}   who holds a slot ({ bookingId, location, reservedAt })
//   carbath:booking:{id}         the whole booking, for confirmations, reminders and cancelling
//   carbath:day:{date}           a set of the booking IDs on that date, for the reminder run
//   carbath:sent:{kind}:{id}     marks an email as sent, so a repeated cron run cannot send it twice
//   carbath:stats:{date}         that day's counters (see lib/numbers.js): no personal information

const URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const persistent = Boolean(URL && TOKEN);
const KEEP_SECONDS = 60 * 60 * 24 * 120; // a record outlives its date by plenty

const STATS_KEEP_SECONDS = 60 * 60 * 24 * 400; // a year of numbers, and a little over

const memory = new Map(); // key -> value
const memorySets = new Map(); // key -> Set
const memoryCounts = new Map(); // key -> { field: number }

const slotKey = (date, time) => `carbath:slot:${date}:${time}`;
const bookingKey = (id) => `carbath:booking:${id}`;
const dayKey = (date) => `carbath:day:${date}`;
const sentKey = (kind, id) => `carbath:sent:${kind}:${id}`;
const statsKey = (date) => `carbath:stats:${date}`;

async function redis(command) {
  const res = await fetch(URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  if (!res.ok) throw new Error(`redis ${res.status}`);
  return (await res.json()).result;
}

const parse = (raw) => {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
};

/** Times already taken on a date, from the given candidate list. */
async function takenOn(date, times) {
  if (!times.length) return [];
  if (!persistent) return times.filter((t) => memory.has(slotKey(date, t)));
  const values = await redis(['MGET', ...times.map((t) => slotKey(date, t))]);
  return times.filter((_, i) => values[i] !== null);
}

/** Claims a slot. Resolves true if it was free and is now ours, false if someone has it. */
async function claim(date, time, record) {
  if (!persistent) {
    if (memory.has(slotKey(date, time))) return false;
    memory.set(slotKey(date, time), JSON.stringify(record));
    return true;
  }
  // SET NX is atomic, so two people pressing Book at the same moment cannot both win.
  const ok = await redis(['SET', slotKey(date, time), JSON.stringify(record), 'NX', 'EX', KEEP_SECONDS]);
  return ok === 'OK';
}

/** Gives a slot back, for when the booking could not be completed. */
async function release(date, time) {
  if (!persistent) return memory.delete(slotKey(date, time));
  return redis(['DEL', slotKey(date, time)]);
}

/** Stores the whole booking and files it under its date. */
async function saveBooking(booking) {
  const raw = JSON.stringify(booking);
  if (!persistent) {
    memory.set(bookingKey(booking.id), raw);
    if (!memorySets.has(dayKey(booking.date))) memorySets.set(dayKey(booking.date), new Set());
    memorySets.get(dayKey(booking.date)).add(booking.id);
    return;
  }
  await redis(['SET', bookingKey(booking.id), raw, 'EX', KEEP_SECONDS]);
  await redis(['SADD', dayKey(booking.date), booking.id]);
  await redis(['EXPIRE', dayKey(booking.date), KEEP_SECONDS]);
}

async function getBooking(id) {
  if (!id) return null;
  if (!persistent) return parse(memory.get(bookingKey(id)));
  return parse(await redis(['GET', bookingKey(id)]));
}

/** Every booking on a date, earliest first. */
async function bookingsOn(date) {
  let ids = [];
  if (!persistent) ids = [...(memorySets.get(dayKey(date)) || [])];
  else ids = (await redis(['SMEMBERS', dayKey(date)])) || [];
  if (!ids.length) return [];
  const raws = persistent ? await redis(['MGET', ...ids.map(bookingKey)]) : ids.map((id) => memory.get(bookingKey(id)));
  return raws.map(parse).filter(Boolean).sort((a, b) => a.time.localeCompare(b.time));
}

/** Removes a booking record and its entry under the date (the slot is freed separately). */
async function deleteBooking(booking) {
  if (!persistent) {
    memory.delete(bookingKey(booking.id));
    memorySets.get(dayKey(booking.date))?.delete(booking.id);
    return;
  }
  await redis(['DEL', bookingKey(booking.id)]);
  await redis(['SREM', dayKey(booking.date), booking.id]);
}

/** True the first time it is called for this kind and booking, false after that. */
async function markOnce(kind, id) {
  if (!persistent) {
    if (memory.has(sentKey(kind, id))) return false;
    memory.set(sentKey(kind, id), '1');
    return true;
  }
  return (await redis(['SET', sentKey(kind, id), '1', 'NX', 'EX', KEEP_SECONDS])) === 'OK';
}

/** Undoes markOnce, for when the email it guarded failed to send and should be retried. */
async function unmark(kind, id) {
  if (!persistent) return memory.delete(sentKey(kind, id));
  return redis(['DEL', sentKey(kind, id)]);
}

/**
 * Cancels a booking, but only for a caller who knows its booking ID (it is in the team's emails).
 * Frees the slot and removes the record. Resolves the cancelled booking, or null if there was none.
 * Bookings made before full records were kept can still be freed with their date and time.
 */
async function cancelBooking(bookingId, date, time) {
  if (!bookingId) return null;
  const booking = await getBooking(bookingId);
  const d = booking?.date || date;
  const t = booking?.time || time;
  if (!d || !t) return null;

  const raw = persistent ? await redis(['GET', slotKey(d, t)]) : memory.get(slotKey(d, t));
  const slot = parse(raw);
  if (slot && slot.bookingId !== bookingId) return null; // someone else holds that time now
  if (!slot && !booking) return null;

  if (slot) await release(d, t);
  if (booking) await deleteBooking(booking);
  return booking || { id: bookingId, date: d, time: t };
}

/** Adds one to a counter for a day: bump('2026-12-08', 'qr|pamphlet'). */
async function bump(date, field) {
  if (!persistent) {
    const counts = memoryCounts.get(statsKey(date)) || {};
    counts[field] = (counts[field] || 0) + 1;
    memoryCounts.set(statsKey(date), counts);
    return;
  }
  await redis(['HINCRBY', statsKey(date), field, 1]);
  await redis(['EXPIRE', statsKey(date), STATS_KEEP_SECONDS]);
}

/** A day's counters, as { field: number }. */
async function statsOn(date) {
  if (!persistent) return { ...(memoryCounts.get(statsKey(date)) || {}) };
  const raw = (await redis(['HGETALL', statsKey(date)])) || [];
  const out = {};
  // Redis answers with a flat list: field, value, field, value.
  if (Array.isArray(raw)) for (let i = 0; i + 1 < raw.length; i += 2) out[raw[i]] = Number(raw[i + 1]) || 0;
  else for (const [field, n] of Object.entries(raw)) out[field] = Number(n) || 0;
  return out;
}

module.exports = {
  persistent, takenOn, claim, release,
  saveBooking, getBooking, bookingsOn, deleteBooking, markOnce, unmark, cancelBooking,
  bump, statsOn,
};
