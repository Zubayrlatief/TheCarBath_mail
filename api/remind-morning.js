// Cron, about 07:00 Cape Town: today's run sheet to the team.
const { handler, morning } = require('../lib/reminders');

module.exports = handler(morning);
