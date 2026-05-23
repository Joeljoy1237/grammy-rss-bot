const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'data.db');
const db = new Database(dbPath);

// Enable WAL mode for better concurrent reads/writes
db.pragma('journal_mode = WAL');

// ----- Table creation (with label column for feed names) -----
db.exec(`
  CREATE TABLE IF NOT EXISTS subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL,
    feed_url TEXT NOT NULL,
    label TEXT,                         -- automatic / custom feed label
    UNIQUE(chat_id, feed_url)
  );
  CREATE TABLE IF NOT EXISTS sent_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    feed_url TEXT NOT NULL,
    item_identifier TEXT NOT NULL,      -- stable identifier (link, guid, or hash)
    sent_at INTEGER DEFAULT (strftime('%s','now')),
    UNIQUE(feed_url, item_identifier)
  );
`);

// ----- Prepared statements -----
const stmts = {
  addSub: db.prepare('INSERT OR IGNORE INTO subscriptions (chat_id, feed_url, label) VALUES (?, ?, ?)'),
  removeSub: db.prepare('DELETE FROM subscriptions WHERE chat_id = ? AND feed_url = ?'),
  getSubsByChat: db.prepare('SELECT feed_url, label FROM subscriptions WHERE chat_id = ?'),
  getAllSubs: db.prepare('SELECT chat_id, feed_url, label FROM subscriptions'),
  isSent: db.prepare('SELECT 1 FROM sent_items WHERE feed_url = ? AND item_identifier = ?'),
  markSent: db.prepare('INSERT OR IGNORE INTO sent_items (feed_url, item_identifier) VALUES (?, ?)'),
  pruneSent: db.prepare('DELETE FROM sent_items WHERE sent_at < unixepoch() - ?'),
};

// ----- Helper functions -----
function addSubscription(chatId, feedUrl, label = null) {
  return stmts.addSub.run(chatId, feedUrl, label).changes > 0;
}

function removeSubscription(chatId, feedUrl) {
  return stmts.removeSub.run(chatId, feedUrl).changes > 0;
}

function getSubscriptionsForChat(chatId) {
  return stmts.getSubsByChat.all(chatId).map(r => ({ url: r.feed_url, label: r.label }));
}

function getAllSubscriptions() {
  return stmts.getAllSubs.all().map(r => ({ chat_id: r.chat_id, feed_url: r.feed_url, label: r.label }));
}

function isItemSent(feedUrl, identifier) {
  return stmts.isSent.get(feedUrl, identifier) !== undefined;
}

function markItemSent(feedUrl, identifier) {
  stmts.markSent.run(feedUrl, identifier);
}

// Prune sent items older than `maxAgeSeconds` (default 30 days)
function pruneOldSentItems(maxAgeSeconds = 30 * 24 * 60 * 60) {
  const info = stmts.pruneSent.run(maxAgeSeconds);
  return info.changes;
}

// Vacuum database (call periodically)
function vacuumDatabase() {
  db.exec('VACUUM');
}

// ----- Analytics / Stats -----
const statsStmts = {
  totalSubscriptions: db.prepare('SELECT COUNT(*) AS count FROM subscriptions'),
  totalUniqueFeeds: db.prepare('SELECT COUNT(DISTINCT feed_url) AS count FROM subscriptions'),
  totalSentItems: db.prepare('SELECT COUNT(*) AS count FROM sent_items'),
};

function getStats() {
  const subs = statsStmts.totalSubscriptions.get().count;
  const feeds = statsStmts.totalUniqueFeeds.get().count;
  const sent = statsStmts.totalSentItems.get().count;
  return { totalSubscriptions: subs, totalUniqueFeeds: feeds, totalSentItems: sent };
}

module.exports = {
  addSubscription,
  removeSubscription,
  getSubscriptionsForChat,
  getAllSubscriptions,
  isItemSent,
  markItemSent,
  pruneOldSentItems,
  vacuumDatabase,
  getStats,
};