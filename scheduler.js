const db = require('./db');
const { fetchFeed, getItemIdentifier } = require('./parser');
const { sendDigest, bot } = require('./bot');
const { setLastCheckTime } = require('./server');

// Check interval from environment (default 10 minutes)
const CHECK_INTERVAL = (parseInt(process.env.CHECK_INTERVAL_MINUTES) || 10) * 60 * 1000;

async function checkAllFeeds() {
  console.log('Running feed check…');
  const subs = db.getAllSubscriptions();

  // Group by feed URL to avoid duplicate parsing
  const feedMap = new Map();
  for (const sub of subs) {
    if (!feedMap.has(sub.feed_url)) {
      feedMap.set(sub.feed_url, { chatIds: new Set(), label: sub.label });
    }
    feedMap.get(sub.feed_url).chatIds.add(sub.chat_id);
  }

  for (const [feedUrl, meta] of feedMap.entries()) {
    try {
      const { feed, error } = await fetchFeed(feedUrl);
      if (error || !feed) {
        console.warn(`Skipping ${feedUrl}: ${error}`);
        continue; // Graceful handling: skip unresponsive feeds
      }

      const newItemsByChat = new Map();

      for (const item of feed.items) {
        const identifier = getItemIdentifier(item);
        if (!identifier) continue;

        if (!db.isItemSent(feedUrl, identifier)) {
          db.markItemSent(feedUrl, identifier);
          for (const chatId of meta.chatIds) {
            if (!newItemsByChat.has(chatId)) newItemsByChat.set(chatId, []);
            newItemsByChat.get(chatId).push(item);
          }
        }
      }

      for (const [chatId, items] of newItemsByChat.entries()) {
        if (items.length > 0) {
          // Use the label stored in DB (meta.label may be from first sub, but it's the feed label)
          await sendDigest(bot, chatId, feedUrl, items, meta.label);
        }
      }
    } catch (err) {
      console.error(`Unrecoverable error for feed ${feedUrl}:`, err.message);
    }
  }
  setLastCheckTime(new Date());
  console.log('Feed check complete.');
}

// Start scheduler
let intervalId;
function startScheduler() {
  if (intervalId) clearInterval(intervalId);
  intervalId = setInterval(checkAllFeeds, CHECK_INTERVAL);
  checkAllFeeds(); // initial run
}

// ----- Database maintenance tasks -----
function startMaintenance() {
  // Prune old sent items every 6 hours
  setInterval(() => {
    const removed = db.pruneOldSentItems();
    console.log(`Pruned ${removed} old sent items.`);
  }, 6 * 60 * 60 * 1000);

  // Vacuum once a day
  setInterval(() => {
    db.vacuumDatabase();
    console.log('Database vacuum completed.');
  }, 24 * 60 * 60 * 1000);
}

module.exports = { startScheduler, startMaintenance };