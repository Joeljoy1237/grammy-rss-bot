require('dotenv').config();
const { bot, setupCommands } = require('./bot');
const { startScheduler, startMaintenance } = require('./scheduler');
const { startServer } = require('./server');

const PORT = process.env.PORT || 3000;

(async () => {
  // Set up Telegram command suggestions
  await setupCommands();

  // Start the analytics & health‑check server
  startServer(PORT);

  // Start periodic checking & maintenance
  startScheduler();
  startMaintenance();

  // Start the bot
  bot.start({
    onStart: () => console.log('Bot is running…'),
  });
})();