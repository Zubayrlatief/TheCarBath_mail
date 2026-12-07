// The website's own counters, and the week's numbers built from them.
//
// The website reports plain happenings to POST /api/seen: "the link page was opened from a QR code",
// "someone tapped WhatsApp". Each adds one to a counter for that day (Cape Town time). A booking adds
// one itself when it goes through. Nothing about a person is kept: no name, number or address, only
// how many times a thing happened and the label of where the visitor came from ("pamphlet").
//
// A day's counters (store.js keeps them under carbath:stats:{date}):
//   qr|<source>             the link page opened from a QR code
//   view:links|<source>     the link page opened at all (QR codes and profile links)
//   view:bookings|<source>  the booking page opened
//   start|<source>          someone began filling in the booking form
//   tap:<button>|<source>   a tap on the link page (whatsapp, book, instagram, ...)
//   wa, call                a WhatsApp or phone link tapped anywhere on the site
//   booking|<source>        a booking went through
const { addDays } = require('./hours');
const { statsOn } = require('./store');

const BUTTONS = ['whatsapp', 'book', 'instagram', 'tiktok', 'linkedin', 'prices', 'call', 'website', 'reviews'];
const WITH_SOURCE = ['qr', 'view:links', 'view:bookings', 'start'];
const PLAIN = ['wa', 'call'];
// Programs that load pages are not people.
const NOT_A_PERSON = /bot|crawl|spider|preview|headless|lighthouse|facebookexternalhit|slurp|monitor/i;

const cleanSource = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 30);
/** A source label as the website sends it with a booking: "pamphlet / qr", "google.com / search", "direct". */
const cleanLabel = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9._ /-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 64);
/** The part of a label the counters are kept under: "pamphlet / qr" -> "pamphlet". */
const sourceKey = (label) => cleanSource(String(label || '').split('/')[0]) || 'unknown';

/** The counter a report from the website belongs to, or '' if it is not one we keep. */
function counterField(event, source, userAgent) {
  if (NOT_A_PERSON.test(String(userAgent || ''))) return '';
  const e = String(event || '');
  const s = cleanSource(source) || 'unknown';
  if (PLAIN.includes(e)) return e;
  if (WITH_SOURCE.includes(e)) return `${e}|${s}`;
  if (e.startsWith('tap:') && BUTTONS.includes(e.slice(4))) return `${e}|${s}`;
  return '';
}

/** A source in plain words, for an email: "pamphlet / qr" -> "Pamphlet QR code". */
function sourceText(label) {
  const l = cleanLabel(label);
  if (!l) return '';
  const [source, medium = ''] = l.split('/').map((x) => x.trim());
  const name = source.charAt(0).toUpperCase() + source.slice(1);
  if (medium === 'qr') return `${name} QR code`;
  if (source === 'direct') return 'Typed the address or used a saved link';
  if (source.includes('instagram')) return 'Instagram';
  if (source.includes('tiktok')) return 'TikTok';
  if (source.includes('facebook') || source === 'fb.com' || source.includes('fb.me')) return 'Facebook';
  if (source.includes('linkedin') || source === 'lnkd.in') return 'LinkedIn';
  if (source.includes('whatsapp') || source === 'wa.me') return 'WhatsApp';
  if (source.startsWith('google.') || source === 'google') return medium === 'search' ? 'Google search' : 'Google';
  if (medium === 'search') return `${name} search`;
  if (medium === 'link') return `A link on ${source}`;
  return medium ? `${name} (${medium})` : name;
}

/**
 * The seven days before `today`, added up. A Monday run reports the Monday to Sunday just gone.
 * Each group is { total, by: { source: n } }.
 */
async function weekNumbers(today) {
  const days = [];
  for (let i = 7; i >= 1; i--) days.push(addDays(today, -i));
  const sum = {};
  for (const day of days) {
    const stats = await statsOn(day);
    for (const [field, n] of Object.entries(stats)) sum[field] = (sum[field] || 0) + (Number(n) || 0);
  }
  const group = (prefix) => {
    const by = {};
    let total = 0;
    for (const [field, n] of Object.entries(sum)) {
      if (!field.startsWith(`${prefix}|`)) continue;
      by[field.slice(prefix.length + 1)] = n;
      total += n;
    }
    return { total, by };
  };
  const taps = {};
  for (const b of BUTTONS) taps[b] = group(`tap:${b}`).total;
  return {
    from: days[0],
    to: days[6],
    scans: group('qr'),
    linkViews: group('view:links'),
    taps,
    whatsapp: sum.wa || 0,
    calls: sum.call || 0,
    bookingViews: group('view:bookings'),
    starts: group('start'),
    bookings: group('booking'),
  };
}

module.exports = { BUTTONS, counterField, cleanLabel, sourceKey, sourceText, weekNumbers };
