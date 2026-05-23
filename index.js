require('dotenv').config();
const { bot, setupCommands } = require('./bot');
const { startScheduler, startMaintenance } = require('./scheduler');

(async () => {
  // Set up Telegram command suggestions
  await setupCommands();

  // Start periodic checking & maintenance
  startScheduler();
  startMaintenance();

  // Start the bot (graceful shutdown on SIGINT)
  bot.start({
    onStart: () => console.log('Bot is running…'),
  });
})();