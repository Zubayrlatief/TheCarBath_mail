// Cron, about 18:00 Cape Town: reminders to tomorrow's clients and tomorrow's run sheet to the team.
const { handler, evening } = require('../lib/reminders');

module.exports = handler(evening);
