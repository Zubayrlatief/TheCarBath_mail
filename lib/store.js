// Where taken slots live. One car at a time, so a slot is just the date and the time:
// the location no longer matters.
//
// With Upstash Redis configured (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN, or the
// KV_REST_API_URL + KV_REST_API_TOKEN names the Vercel integration uses), slots survive cold
// starts and are shared by every function. Without it we fall back to process memory, which
// is what the site had before: it forgets on every cold start and is not shared, so the owner's
// confirmation step remains the safety net. `persistent` reports which one is in use.

const URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const persistent = Boolean(URL && TOKEN);
const memory = new Map();
const KEEP_SECONDS = 60 * 60 * 24 * 120; // a slot record outlives its date by plenty

const key = (date, time) => `carbath:slot:${date}:${time}`;

async function redis(command) {
  const res = await fetch(URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  if (!res.ok) throw new Error(`redis ${res.status}`);
  return (await res.json()).result;
}

/** Times already taken on a date, from the given candidate list. */
async function takenOn(date, times) {
  if (!times.length) return [];
  if (!persistent) return times.filter((t) => memory.has(key(date, t)));
  const values = await redis(['MGET', ...times.map((t) => key(date, t))]);
  return times.filter((_, i) => values[i] !== null);
}

/** Claims a slot. Resolves true if it was free and is now ours, false if someone has it. */
async function claim(date, time, record) {
  if (!persistent) {
    if (memory.has(key(date, time))) return false;
    memory.set(key(date, time), record);
    return true;
  }
  // SET NX is atomic, so two people pressing Book at the same moment cannot both win.
  const ok = await redis(['SET', key(date, time), JSON.stringify(record), 'NX', 'EX', KEEP_SECONDS]);
  return ok === 'OK';
}

/** Gives a slot back, for when the booking email could not be sent. */
async function release(date, time) {
  if (!persistent) return memory.delete(key(date, time));
  return redis(['DEL', key(date, time)]);
}

module.exports = { persistent, takenOn, claim, release };

/** Frees a slot only when the caller knows its booking ID (from the booking email). */
async function releaseIfOwner(date, time, bookingId) {
  if (!bookingId) return false;
  const k = key(date, time);
  if (!persistent) {
    const rec = memory.get(k);
    if (!rec || rec.bookingId !== bookingId) return false;
    return memory.delete(k);
  }
  const raw = await redis(['GET', k]);
  if (!raw) return false;
  let rec = {};
  try { rec = JSON.parse(raw); } catch { return false; }
  if (rec.bookingId !== bookingId) return false;
  await redis(['DEL', k]);
  return true;
}

module.exports.releaseIfOwner = releaseIfOwner;
