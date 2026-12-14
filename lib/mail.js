// Every email the booking system sends, and the calendar invite that goes with them.
//
// Clients get: a confirmation the moment they book (with a calendar invite), a reminder the
// evening before, and a note if the team cancels. The team (TEAM_EMAILS, comma-separated) gets:
// each new booking, a run sheet of the next day's jobs the evening before, the day's run sheet
// in the morning, and a note when a booking is cancelled.
//
// Client emails link only to thecarbath.co.za, wa.me and Google: links to *.vercel.app raise spam
// scores. Only the team's cancel link points at this API.

const nodemailer = require('nodemailer');
const { addDays, clock, dateInCapeTown, slotStartUtc, prettyDate, prettyTime } = require('./hours');
const { BUTTONS, sourceText } = require('./numbers');

const SITE = 'https://thecarbath.co.za';
const PHONE = '068 507 0088';
const WHATSAPP_NUMBER = '27685070088';
const DROP_OFF_ADDRESS = '27 Honeyside Rd W, Frere Estate, Cape Town';
const SLOT_MINUTES = 60;

const INK = '#07090A';
const PAPER = '#F4F3EF';
const TEAL = '#00C4CF';
const TEAL_DEEP = '#007F88';
const MUTED = '#5B6266';
const LINE = '#E1E0DA';
const FONT = "Archivo, 'Helvetica Neue', Helvetica, Arial, sans-serif";

// ---------------------------------------------------------------- helpers

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const oneLine = (v) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim();

function apiBase() {
  if (process.env.API_BASE_URL) return process.env.API_BASE_URL.replace(/\/$/, '');
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return 'https://thecarbath-mail.vercel.app';
}

/**
 * Team addresses, comma or semicolon separated: TEAM_EMAILS (the whole team), else NOTIFY_TO
 * (the old single owner address), else the sending account.
 */
function teamAddresses() {
  const list = String(process.env.TEAM_EMAILS || process.env.NOTIFY_TO || process.env.EMAIL_USER || '')
    .split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  return [...new Set(list.map((s) => s.toLowerCase()))];
}

/** South African number in any common format -> 27XXXXXXXXX for wa.me, or '' if it is not one. */
function waNumber(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0') && d.length === 10) d = `27${d.slice(1)}`;
  return /^27\d{9}$/.test(d) ? d : '';
}

const waLink = (number, text) => `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
const mapsLink = (place) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
const shortRef = (id) => String(id || '').slice(0, 8).toUpperCase();
const shortDate = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '');

const when = (b) => `${prettyDate(b.date)} at ${prettyTime(b.time)}`;

/**
 * How near the job was when it was booked. A time can be booked until two hours before it starts,
 * so some bookings come too late for the evening-before reminder and the run sheets:
 *   'today'    booked on the day itself
 *   'tomorrow' booked the evening before, after the reminders went out (about 18:00; 17:30 to be safe)
 *   'later'    booked in good time: the client gets the evening reminder
 */
function nearness(b) {
  const made = b.createdAt ? new Date(b.createdAt) : clock.now();
  if (b.date === dateInCapeTown(made)) return 'today';
  return made.getTime() >= slotStartUtc(addDays(b.date, -1), '17:30').getTime() ? 'tomorrow' : 'later';
}
/** True when the job starts less than a day after it was booked, so "24 hours before" cannot be asked. */
function shortNotice(b) {
  const made = b.createdAt ? new Date(b.createdAt) : clock.now();
  return slotStartUtc(b.date, b.time).getTime() - made.getTime() < 24 * 60 * 60 * 1000;
}
/** What the client should expect next: a reminder, or simply the visit. */
function nextLine(b) {
  const near = nearness(b);
  if (near === 'today') return `That's today: see you at ${prettyTime(b.time)}.`;
  if (near === 'tomorrow') return `That's tomorrow: see you at ${prettyTime(b.time)}.`;
  return "We'll email you a reminder the evening before.";
}
const changeBy = (b) => (shortNotice(b) ? 'as early as you can' : 'at least 24 hours before if you can');
// The price with the size it is for: "R220 (SUV or bakkie)". A booking that came without a
// size shows the car price and what an SUV or bakkie pays: "R180 (R220 for an SUV or bakkie)".
const SIZE_TEXT = { car: 'car', suv: 'SUV or bakkie' };
const priceLine = (b) => {
  const note = SIZE_TEXT[b.size] || b.priceNote;
  return note ? `${b.price} (${note})` : String(b.price || '');
};
const serviceLine = (b) => (b.price ? `${b.serviceName}, ${priceLine(b)}` : b.serviceName);

function whereLine(b) {
  if (b.mode === 'dropoff') return `Drop-off at our bay, ${DROP_OFF_ADDRESS}`;
  if (b.mode === 'onsite') return `On site: ${b.location}`;
  return b.location;
}

/** The address to navigate to: ours for drop-offs, the client's otherwise. */
const placeForMaps = (b) => (b.mode === 'dropoff' ? DROP_OFF_ADDRESS : b.location);

function eventTimes(b) {
  const start = slotStartUtc(b.date, b.time);
  const end = new Date(start.getTime() + SLOT_MINUTES * 60 * 1000);
  const fmt = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return { start, end, startStamp: fmt(start), endStamp: fmt(end) };
}

function googleCalendarLink(b, { title, details }) {
  const { startStamp, endStamp } = eventTimes(b);
  const q = new URLSearchParams({ action: 'TEMPLATE', text: title, dates: `${startStamp}/${endStamp}`, details, location: placeForMaps(b) });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

// ---------------------------------------------------------------- calendar invite (.ics)

const icsText = (v) => String(v ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Lines longer than 75 bytes are folded, as the iCalendar format requires. */
function fold(line) {
  const out = [];
  let rest = line;
  while (Buffer.byteLength(rest) > 75) {
    let cut = 75;
    while (Buffer.byteLength(rest.slice(0, cut)) > 75) cut--;
    out.push(rest.slice(0, cut));
    rest = ` ${rest.slice(cut)}`;
  }
  out.push(rest);
  return out.join('\r\n');
}

function ics(b, { title, description, alarmMinutes }) {
  const { startStamp, endStamp } = eventTimes(b);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//The Car Bath//Bookings//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${b.id}@thecarbath.co.za`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${startStamp}`,
    `DTEND:${endStamp}`,
    `SUMMARY:${icsText(title)}`,
    `LOCATION:${icsText(placeForMaps(b))}`,
    `DESCRIPTION:${icsText(description)}`,
    'STATUS:CONFIRMED',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsText(title)}`,
    `TRIGGER:-PT${alarmMinutes}M`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

const icsAttachment = (content) => ({
  filename: 'the-car-bath-booking.ics',
  content,
  contentType: 'text/calendar; charset=utf-8; method=PUBLISH',
});

// ---------------------------------------------------------------- layout

function button(href, label, { tone = 'teal' } = {}) {
  const bg = tone === 'ink' ? INK : TEAL;
  const fg = tone === 'ink' ? '#FFFFFF' : INK;
  return `<a href="${esc(href)}" style="display:inline-block;background:${bg};color:${fg};font-family:${FONT};font-size:14px;font-weight:700;letter-spacing:0.04em;text-decoration:none;padding:12px 18px;border-radius:2px;margin:0 8px 8px 0">${esc(label)}</a>`;
}

/** A two-column list of label and value; values are trusted HTML, so escape them first. */
function facts(rows) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:8px 0 20px">${rows
    .filter(([, v]) => v)
    .map(([k, v]) => `<tr><td style="padding:9px 12px 9px 0;border-top:1px solid ${LINE};font-family:${FONT};font-size:13px;color:${MUTED};width:34%;vertical-align:top">${esc(k)}</td><td style="padding:9px 0;border-top:1px solid ${LINE};font-family:${FONT};font-size:15px;color:${INK};vertical-align:top">${v}</td></tr>`)
    .join('')}</table>`;
}

const p = (html, extra = '') => `<p style="margin:0 0 14px;font-family:${FONT};font-size:16px;line-height:1.5;color:${INK};${extra}">${html}</p>`;
const h1 = (html) => `<h1 style="margin:0 0 6px;font-family:${FONT};font-size:28px;line-height:1.1;font-weight:800;color:${INK}">${html}</h1>`;
const h2 = (html) => `<h2 style="margin:22px 0 4px;font-family:${FONT};font-size:18px;line-height:1.2;font-weight:700;color:${INK}">${html}</h2>`;
const list = (items) => `<ul style="margin:0 0 16px;padding-left:20px">${items.map((i) => `<li style="margin:0 0 6px;font-family:${FONT};font-size:15px;line-height:1.5;color:${INK}">${i}</li>`).join('')}</ul>`;

function layout({ preheader, body, footer }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>The Car Bath</title></head>
<body style="margin:0;padding:0;background:${PAPER}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF">
<tr><td style="background:${INK};padding:18px 24px;border-bottom:4px solid ${TEAL}"><span style="font-family:${FONT};font-size:18px;font-weight:800;letter-spacing:0.08em;color:#FFFFFF">THE CAR BATH</span></td></tr>
<tr><td style="padding:28px 24px 12px">${body}</td></tr>
<tr><td style="padding:16px 24px 24px;border-top:1px solid ${LINE};font-family:${FONT};font-size:12px;line-height:1.6;color:${MUTED}">${footer || `The Car Bath · <a href="tel:+${WHATSAPP_NUMBER}" style="color:${TEAL_DEEP}">${PHONE}</a> · <a href="${SITE}" style="color:${TEAL_DEEP}">thecarbath.co.za</a>`}</td></tr>
</table></td></tr></table></body></html>`;
}

// ---------------------------------------------------------------- client emails

function prepFor(b) {
  if (b.mode === 'dropoff') {
    return [
      `Bring the car to <a href="${esc(mapsLink(DROP_OFF_ADDRESS))}" style="color:${TEAL_DEEP}">${esc(DROP_OFF_ADDRESS)}</a> at ${esc(prettyTime(b.time))}. It's by appointment, so there's no queue.`,
      'Take out any valuables before you hand over the keys.',
    ];
  }
  return [
    'Make sure we can get to the car, and leave space around it to work.',
    'Take out any valuables.',
    "We'll WhatsApp you if we need anything on the day.",
  ];
}

function changeLine(b) {
  const text = `Hi The Car Bath, I need to change my booking ${shortRef(b.id)} (${shortDate(b.date)} ${prettyTime(b.time)}).`;
  return `Need to change or cancel? <a href="${esc(waLink(WHATSAPP_NUMBER, text))}" style="color:${TEAL_DEEP}">WhatsApp us</a> or call <a href="tel:+${WHATSAPP_NUMBER}" style="color:${TEAL_DEEP}">${PHONE}</a>, ${changeBy(b)}.`;
}

// The date and time are the headline above these lists, so they are not repeated in them.
function clientFacts(b) {
  return facts([
    ['Service', esc(serviceLine(b))],
    ['Where', esc(whereLine(b))],
    ['Car', esc(b.vehicle)],
    ['Booking ref', esc(shortRef(b.id))],
  ]);
}

function clientConfirmation(b) {
  const title = `The Car Bath: ${b.serviceName}`;
  const description = `${serviceLine(b)}\n${whereLine(b)}\nBooking ref ${shortRef(b.id)}\nTo change it, WhatsApp ${PHONE}.`;
  const html = layout({
    preheader: `You're booked for ${when(b)}.`,
    body: [
      p(`Hi ${esc(b.firstName)},`),
      h1("You're booked."),
      p(esc(when(b)), `font-size:20px;font-weight:700;color:${TEAL_DEEP};margin-bottom:18px`),
      clientFacts(b),
      `<div style="margin:0 0 10px">${button(googleCalendarLink(b, { title, details: description }), 'Add to Google Calendar')}</div>`,
      p('Or open the attached invite to add it to any calendar.', `font-size:13px;color:${MUTED}`),
      h2('Before we arrive'),
      list(prepFor(b)),
      p(esc(nextLine(b))),
      p(changeLine(b), 'font-size:15px'),
    ].join(''),
  });
  const text = [
    `Hi ${b.firstName},`, '', "You're booked.", '',
    `When: ${when(b)}`, `Service: ${serviceLine(b)}`, `Where: ${whereLine(b)}`, `Car: ${b.vehicle}`, `Booking ref: ${shortRef(b.id)}`, '',
    nextLine(b),
    `Need to change or cancel? WhatsApp or call ${PHONE}, ${changeBy(b)}.`, '',
    'The Car Bath · thecarbath.co.za',
  ].join('\n');
  return {
    to: b.email,
    subject: `You're booked: ${prettyDate(b.date)} at ${prettyTime(b.time)}`,
    html,
    text,
    attachments: [icsAttachment(ics(b, { title, description, alarmMinutes: 120 }))],
  };
}

function clientReminder(b) {
  const html = layout({
    preheader: `See you tomorrow at ${prettyTime(b.time)}.`,
    body: [
      p(`Hi ${esc(b.firstName)},`),
      h1('See you tomorrow.'),
      p(esc(when(b)), `font-size:20px;font-weight:700;color:${TEAL_DEEP};margin-bottom:18px`),
      clientFacts(b),
      h2('Before we arrive'),
      list(prepFor(b)),
      p(changeLine(b), 'font-size:15px'),
    ].join(''),
  });
  const text = [
    `Hi ${b.firstName},`, '', 'See you tomorrow.', '',
    `When: ${when(b)}`, `Service: ${serviceLine(b)}`, `Where: ${whereLine(b)}`, `Booking ref: ${shortRef(b.id)}`, '',
    `Need to change or cancel? WhatsApp or call ${PHONE}.`, '', 'The Car Bath · thecarbath.co.za',
  ].join('\n');
  return { to: b.email, subject: `Reminder: The Car Bath tomorrow at ${prettyTime(b.time)}`, html, text };
}

function clientCancelled(b) {
  const html = layout({
    preheader: `Your booking for ${when(b)} has been cancelled.`,
    body: [
      p(`Hi ${esc(b.firstName)},`),
      h1('Your booking has been cancelled.'),
      p(`We've cancelled your ${esc(b.serviceName)} on ${esc(when(b))}. Sorry for the change.`),
      p('Pick a new time online, or WhatsApp us and we\'ll find one with you.'),
      `<div style="margin:6px 0 10px">${button(`${SITE}/bookings`, 'Book a new time')}${button(waLink(WHATSAPP_NUMBER, `Hi The Car Bath, my booking ${shortRef(b.id)} was cancelled. Can we find a new time?`), 'WhatsApp us', { tone: 'ink' })}</div>`,
      p('If you added it to your calendar, you can delete it there.', `font-size:13px;color:${MUTED}`),
    ].join(''),
  });
  const text = [
    `Hi ${b.firstName},`, '', `We've cancelled your ${b.serviceName} on ${when(b)}. Sorry for the change.`,
    `Book a new time at ${SITE}/bookings or WhatsApp ${PHONE}.`, '', 'The Car Bath',
  ].join('\n');
  return { to: b.email, subject: `Cancelled: your booking on ${prettyDate(b.date)}`, html, text };
}

// ---------------------------------------------------------------- team emails

function clientWhatsApp(b, day) {
  const n = waNumber(b.phone);
  if (!n) return '';
  const text = `Hi ${b.firstName}, this is The Car Bath. Just a reminder that we'll see you ${day} at ${prettyTime(b.time)} for your ${b.serviceName}${b.mode === 'dropoff' ? ` at ${DROP_OFF_ADDRESS}` : ''}. Let us know if anything changes.`;
  return waLink(n, text);
}

const cancelLink = (b) => `${apiBase()}/api/cancel?id=${encodeURIComponent(b.id)}`;

/** Where the client came from, in plain words: "Pamphlet QR code", or with this visit added when it differs. */
function foundThrough(b) {
  const first = sourceText(b.source);
  const visit = sourceText(b.sourceVisit);
  if (!first) return visit;
  return visit && visit !== first ? `${first} (this visit: ${visit})` : first;
}

function teamFacts(b) {
  const n = waNumber(b.phone);
  return facts([
    ['Service', esc(serviceLine(b))],
    ['Client', esc(b.name)],
    ['Phone', `<a href="tel:${esc(n ? `+${n}` : b.phone)}" style="color:${TEAL_DEEP}">${esc(b.phone)}</a>`],
    ['Email', `<a href="mailto:${esc(b.email)}" style="color:${TEAL_DEEP}">${esc(b.email)}</a>`],
    ['Where', `${esc(whereLine(b))}<br><a href="${esc(mapsLink(placeForMaps(b)))}" style="color:${TEAL_DEEP};font-size:13px">Open in Google Maps</a>`],
    ['Car', esc(b.vehicle)],
    ['Notes', b.notes ? esc(b.notes) : ''],
    ['Found us through', esc(foundThrough(b))],
    ['Booking ref', esc(shortRef(b.id))],
  ]);
}

function teamNewBooking(b) {
  const title = `${b.serviceName}: ${b.name}`;
  const description = `${serviceLine(b)}\n${b.name}, ${b.phone}\n${whereLine(b)}\nCar: ${b.vehicle}${b.notes ? `\nNotes: ${b.notes}` : ''}\nRef ${shortRef(b.id)}`;
  const wa = clientWhatsApp(b, `on ${shortDate(b.date)}`);
  // A job booked for today, or late the evening before, misses the reminder and one or both run sheets.
  const near = nearness(b);
  const after = {
    today: 'It is for today, so this email is your only notice: it is not on a run sheet, and the client gets no reminder.',
    tomorrow: "It was booked after this evening's reminders went out, so the client will not get one. It will be on the morning run sheet.",
    later: "They'll get a reminder the evening before, and you'll get the run sheet.",
  }[near];
  const html = layout({
    preheader: `${shortDate(b.date)} ${prettyTime(b.time)} · ${serviceLine(b)} · ${b.name}`,
    body: [
      h1(near === 'today' ? 'New booking for today' : 'New booking'),
      p(esc(when(b)), `font-size:20px;font-weight:700;color:${TEAL_DEEP};margin-bottom:18px`),
      teamFacts(b),
      `<div style="margin:0 0 10px">${wa ? button(wa, 'WhatsApp the client') : ''}${button(googleCalendarLink(b, { title, details: description }), 'Add to calendar', { tone: 'ink' })}</div>`,
      p(`It's confirmed: the client has had their confirmation email, and the time is blocked on the website. ${after}`, `font-size:14px;color:${MUTED}`),
      p(`Can't do it? <a href="${esc(cancelLink(b))}" style="color:#B3261E">Cancel this booking</a>. That frees the time and emails the client.`, 'font-size:14px'),
    ].join(''),
  });
  const text = [
    near === 'today' ? 'New booking for today' : 'New booking', '', `When: ${when(b)}`, `Service: ${serviceLine(b)}`, `Client: ${b.name}`, `Phone: ${b.phone}`, `Email: ${b.email}`,
    `Where: ${whereLine(b)}`, `Car: ${b.vehicle}`, b.notes ? `Notes: ${b.notes}` : '', foundThrough(b) ? `Found us through: ${foundThrough(b)}` : '', `Ref: ${shortRef(b.id)}`, '',
    `Cancel: ${cancelLink(b)}`,
  ].filter((l) => l !== null).join('\n');
  return {
    to: teamAddresses(),
    replyTo: b.email,
    subject: oneLine(`${near === 'today' ? 'New booking TODAY' : 'New booking'}: ${shortDate(b.date)} ${prettyTime(b.time)} · ${b.serviceName} · ${b.name}`),
    html,
    text,
    attachments: [icsAttachment(ics(b, { title, description, alarmMinutes: 60 }))],
  };
}

/** The day's jobs, for the evening before ('tomorrow') or the morning of ('today'). */
function teamRunSheet(date, bookings, day) {
  const total = bookings.reduce((sum, b) => sum + (Number(String(b.price).replace(/\D/g, '')) || 0), 0);
  const count = `${bookings.length} booking${bookings.length === 1 ? '' : 's'}`;
  const jobs = bookings.map((b) => {
    const wa = clientWhatsApp(b, day);
    const n = waNumber(b.phone);
    return `<div style="border-top:3px solid ${INK};padding:12px 0 4px;margin-top:14px">
      <p style="margin:0 0 2px;font-family:${FONT};font-size:20px;font-weight:800;color:${INK}">${esc(prettyTime(b.time))} · ${esc(b.serviceName)}${b.price ? ` <span style="color:${TEAL_DEEP}">${esc(priceLine(b))}</span>` : ''}</p>
      ${facts([
        ['Client', `${esc(b.name)} · <a href="tel:${esc(n ? `+${n}` : b.phone)}" style="color:${TEAL_DEEP}">${esc(b.phone)}</a>`],
        ['Where', `${esc(whereLine(b))}<br><a href="${esc(mapsLink(placeForMaps(b)))}" style="color:${TEAL_DEEP};font-size:13px">Open in Google Maps</a>`],
        ['Car', esc(b.vehicle)],
        ['Notes', b.notes ? esc(b.notes) : ''],
      ])}
      <div>${wa ? button(wa, 'WhatsApp reminder') : ''}<a href="${esc(cancelLink(b))}" style="display:inline-block;font-family:${FONT};font-size:13px;color:#B3261E;padding:12px 0">Cancel</a></div>
    </div>`;
  });
  const heading = `${day === 'today' ? 'Today' : 'Tomorrow'}: ${count}`;
  const html = layout({
    preheader: `${prettyDate(date)} · ${count}${total ? ` · R${total} booked` : ''}`,
    body: [
      h1(esc(heading)),
      p(`${esc(prettyDate(date))}${total ? ` · <strong>R${total}</strong> booked` : ''}`, `color:${MUTED}`),
      day === 'tomorrow' ? p("Each client has had an email reminder. Tap <strong>WhatsApp reminder</strong> to send them a message from your phone too.", `font-size:14px;color:${MUTED}`) : '',
      jobs.join(''),
    ].join(''),
  });
  const text = [
    `${heading} (${prettyDate(date)})`, total ? `R${total} booked` : '', '',
    ...bookings.map((b) => `${prettyTime(b.time)} ${serviceLine(b)}\n  ${b.name}, ${b.phone}\n  ${whereLine(b)}\n  ${b.vehicle}${b.notes ? `\n  Notes: ${b.notes}` : ''}`),
  ].join('\n');
  return { to: teamAddresses(), subject: `${heading} (${shortDate(date)})`, html, text };
}

/**
 * Last week's numbers for the team, sent on a Monday morning: QR scans, what people tapped on the link
 * page, how many reached the booking form and how many booked. `n` comes from weekNumbers() in numbers.js.
 */
function teamWeekNumbers(n) {
  const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
  // In a split the sources are named briefly: "Direct" for someone who typed the address.
  const brief = (s) => (s === 'direct' ? 'Direct' : s === 'unknown' ? 'Not known' : sourceText(s));
  // "12 (Pamphlet 10, Flyer 2)": the split by source only when there is something to split.
  const split = (group) => {
    const parts = Object.entries(group.by).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([s, v]) => `${esc(brief(s))} ${v}`);
    return `<strong>${group.total}</strong>${parts.length ? ` <span style="color:${MUTED}">(${parts.join(', ')})</span>` : ''}`;
  };
  const splitText = (group) => {
    const parts = Object.entries(group.by).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([s, v]) => `${brief(s)} ${v}`);
    return `${group.total}${parts.length ? ` (${parts.join(', ')})` : ''}`;
  };
  const TAP_NAMES = { whatsapp: 'WhatsApp us', book: 'Book a wash or detail', instagram: 'Instagram', tiktok: 'TikTok', linkedin: 'LinkedIn', prices: 'Prices', call: 'Call', website: 'Website', reviews: 'Google reviews' };
  const MAIN = ['whatsapp', 'book', 'instagram', 'tiktok', 'linkedin'];
  // The five buttons always show, even at nought; the small links only when someone used them.
  const shownTaps = BUTTONS.filter((b) => MAIN.includes(b) || n.taps[b] > 0);
  const tapRows = shownTaps.map((b) => [TAP_NAMES[b], `<strong>${n.taps[b] || 0}</strong>`]);
  const range = `${shortDate(n.from)} to ${shortDate(n.to)}`;
  const heading = `Last week: ${plural(n.scans.total, 'QR scan')}, ${plural(n.bookings.total, 'booking')}`;
  const html = layout({
    preheader: `${range} · ${plural(n.linkViews.total, 'visit')} to the link page · ${plural(n.whatsapp, 'WhatsApp tap')}`,
    body: [
      h1('Last week in numbers'),
      p(esc(range), `color:${MUTED}`),
      h2('QR codes and the link page'),
      facts([
        ['QR codes scanned', split(n.scans)],
        ['Link page opened', split(n.linkViews)],
      ]),
      h2('What people tapped on the link page'),
      facts(tapRows),
      h2('Bookings'),
      facts([
        ['Booking page opened', split(n.bookingViews)],
        ['Started the form', split(n.starts)],
        ['Booked', split(n.bookings)],
      ]),
      h2('The whole website'),
      facts([
        ['WhatsApp taps', `<strong>${n.whatsapp}</strong>`],
        ['Phone taps', `<strong>${n.calls}</strong>`],
      ]),
      p('These are counted by the booking system. Google Analytics can show slightly fewer, because some phones block it. A WhatsApp tap opens a chat; whether they sent a message only your phone knows.', `font-size:13px;color:${MUTED}`),
    ].join(''),
  });
  const text = [
    `Last week in numbers (${range})`, '',
    `QR codes scanned: ${splitText(n.scans)}`,
    `Link page opened: ${splitText(n.linkViews)}`, '',
    'Tapped on the link page:',
    ...shownTaps.map((b) => `  ${TAP_NAMES[b]}: ${n.taps[b] || 0}`), '',
    `Booking page opened: ${splitText(n.bookingViews)}`,
    `Started the form: ${splitText(n.starts)}`,
    `Booked: ${splitText(n.bookings)}`, '',
    `WhatsApp taps on the whole website: ${n.whatsapp}`,
    `Phone taps on the whole website: ${n.calls}`,
  ].join('\n');
  return { to: teamAddresses(), subject: heading, html, text };
}

function teamCancelled(b) {
  const html = layout({
    preheader: `${shortDate(b.date)} ${prettyTime(b.time)} is free again.`,
    body: [
      h1('Booking cancelled'),
      p(`${esc(when(b))}`, `font-size:18px;font-weight:700;color:${TEAL_DEEP}`),
      facts([['Service', esc(serviceLine(b))], ['Client', esc(b.name)], ['Phone', esc(b.phone)], ['Booking ref', esc(shortRef(b.id))]]),
      p(`The time is free on the website again${b.email ? ', and the client has been emailed' : ''}.`, `font-size:14px;color:${MUTED}`),
    ].join(''),
  });
  return { to: teamAddresses(), subject: oneLine(`Cancelled: ${shortDate(b.date)} ${prettyTime(b.time)} · ${b.name || shortRef(b.id)}`), html, text: `Cancelled: ${when(b)}, ${serviceLine(b)}, ${b.name}. The time is free again.` };
}

// ---------------------------------------------------------------- sending

// A fresh SMTP connection per email: a pooled one would go stale while the function sleeps between calls.
function transporter() {
  if (process.env.MAIL_TRANSPORT === 'json') return nodemailer.createTransport({ jsonTransport: true }); // tests: nothing is sent
  return nodemailer.createTransport({
    host: process.env.EMAIL_HOST || 'smtp.gmail.com',
    port: parseInt(process.env.EMAIL_PORT || '587', 10),
    secure: false,
    auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
  });
}

/** Sends one of the messages above. Client emails reply to the team; team emails reply to the client. */
async function send(message) {
  const team = teamAddresses();
  const replyTo = message.replyTo || process.env.REPLY_TO || team[0] || process.env.EMAIL_USER;
  return transporter().sendMail({
    from: `"The Car Bath" <${process.env.EMAIL_USER}>`,
    ...message,
    replyTo,
    subject: oneLine(message.subject),
  });
}

module.exports = {
  esc, waNumber, teamAddresses, apiBase, shortRef, whereLine, serviceLine, when, layout, p, h1, facts, button,
  clientConfirmation, clientReminder, clientCancelled, teamNewBooking, teamRunSheet, teamWeekNumbers, teamCancelled, send, ics,
};
