const Parser = require('rss-parser');

// Configure parser to tolerate malformed XML
const parser = new Parser({
  timeout: 8000,              // 8-second timeout (graceful handling)
  headers: { 'User-Agent': 'GrammyRSSBot/2.0' },
  xml2js: {
    ignoreAttributes: true,
    emptyTag: '',
  },
  customFields: {
    item: [
      ['media:content', 'media'],
      ['media:thumbnail', 'thumbnail'],
      ['enclosure', 'enclosure'],
    ],
  },
});

// ----- Helper: extract stable identifier for deduplication -----
function getItemIdentifier(item) {
  // Preferred: <link>
  if (item.link) return item.link.trim();

  // Fallback 1: <guid> (often a permalink)
  if (item.guid) return item.guid.trim();

  // Fallback 2: hash of title + pubDate (Smart deduplication)
  const crypto = require('crypto');
  const hash = crypto.createHash('sha1');
  if (item.title) hash.update(item.title);
  if (item.pubDate) hash.update(item.pubDate);
  // If nothing else, fallback to a hash of the whole object (rare)
  if (!item.title && !item.pubDate) hash.update(JSON.stringify(item));
  return hash.digest('hex');
}

// ----- Sort items by date (newest first) -----
function sortItemsByDate(items) {
  return [...items].sort((a, b) => {
    const dateA = a.isoDate ? new Date(a.isoDate).getTime() : 0;
    const dateB = b.isoDate ? new Date(b.isoDate).getTime() : 0;
    return dateB - dateA; // descending
  });
}

// ----- Content preview (first 200 characters, stripped of HTML) -----
function getContentPreview(item, maxLength = 200) {
  const text = item.contentSnippet || item.content || item.summary || '';
  const plain = text.replace(/<[^>]+>/g, ''); // simple HTML strip
  if (plain.length <= maxLength) return plain;
  return plain.substring(0, maxLength - 3) + '…';
}

// ----- Extract a representative image URL from media/enclosures -----
function getImageUrl(item) {
  // media:content or media:thumbnail (RSS 2.0)
  if (item.media && item.media.$ && item.media.$.url) return item.media.$.url;
  if (item.thumbnail && item.thumbnail.$ && item.thumbnail.$.url) return item.thumbnail.$.url;
  // enclosure with image mime type
  if (item.enclosure && item.enclosure.type && item.enclosure.type.startsWith('image/'))
    return item.enclosure.url;
  return null;
}

// ----- Fetch and validate a feed (returns { feed, error? }) -----
async function fetchFeed(url) {
  try {
    const feed = await parser.parseURL(url);
    if (!feed || !feed.items || feed.items.length === 0) {
      return { error: 'No items found in feed. This might not be a valid RSS/Atom feed.' };
    }
    // Sort items by date
    feed.items = sortItemsByDate(feed.items);
    return { feed };
  } catch (err) {
    return { error: `Failed to fetch/parse feed: ${err.message}` };
  }
}

module.exports = { parser, fetchFeed, getItemIdentifier, getContentPreview, getImageUrl };