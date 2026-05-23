const { Bot } = require('grammy');
const db = require('./db');
const { fetchFeed, getContentPreview, getImageUrl } = require('./parser');

// Markdown escaping utility
function escapeMarkdown(text) {
  return text.replace(/[_*[\]()~`>#+\-=|{}.!]/g, '\\$&');
}

// Helper to send a digest message for one feed (with Markdown error recovery)
async function sendDigest(bot, chatId, feedUrl, newItems, feedLabel) {
  if (newItems.length === 0) return;
  const title = feedLabel || feedUrl;
  const escapedTitle = escapeMarkdown(title);
  let digest = `📰 *${escapedTitle}* – ${newItems.length} new item${newItems.length > 1 ? 's' : ''}\n\n`;

  for (let i = 0; i < Math.min(newItems.length, 10); i++) {
    const item = newItems[i];
    const title = escapeMarkdown(item.title || 'Untitled').substring(0, 60);
    const preview = getContentPreview(item, 120);
    const imageUrl = getImageUrl(item);
    const extra = preview ? `\n_${escapeMarkdown(preview)}_` : '';
    const img = imageUrl ? '🖼️ ' : '';
    digest += `${i + 1}\\. ${img}[${title}](${item.link})${extra}\n`;
  }

  if (newItems.length > 10) {
    digest += `\n_…and ${newItems.length - 10} more\\. Use /list to manage your feeds\\._`;
  }

  // Error recovery: try Markdown, fall back to plain text
  try {
    await bot.api.sendMessage(chatId, digest, {
      parse_mode: 'MarkdownV2',  // grammY uses MarkdownV2
      disable_web_page_preview: false, // allow link preview (may show image)
    });
  } catch (e) {
    // If Markdown fails, send plain text
    console.warn(`Markdown failed for feed ${feedUrl}, sending plain text:`, e.message);
    await bot.api.sendMessage(chatId, digest.replace(/[*_`[\]()~>#+\-=|{}.!]/g, ''), {
      disable_web_page_preview: false,
    });
  }
}

// Create bot instance
const bot = new Bot(process.env.BOT_TOKEN);

// ----- Set bot commands (auto‑complete) -----
async function setupCommands() {
  await bot.api.setMyCommands([
    { command: 'start', description: 'Show welcome message' },
    { command: 'help', description: 'Display help' },
    { command: 'subscribe', description: 'Add a new RSS feed' },
    { command: 'unsubscribe', description: 'Remove a feed' },
    { command: 'list', description: 'List your feeds' },
  ]);
}

// ----- /start -----
bot.command('start', (ctx) => ctx.reply(
  '📰 *RSS Feed Bot*\n\n' +
  'I monitor your feeds and send digests.\n\n' +
  'Commands:\n' +
  '/subscribe `<url>` – Add a feed\n' +
  '/unsubscribe `<url>` – Remove a feed\n' +
  '/list – Your subscriptions\n' +
  '/help – Help',
  { parse_mode: 'Markdown' }
));

// ----- /help -----
bot.command('help', (ctx) => ctx.reply(
  'Commands:\n/subscribe `<url>`\n/unsubscribe `<url>`\n/list\n/help',
  { parse_mode: 'Markdown' }
));

// ----- /subscribe (with preview & automatic label) -----
bot.command('subscribe', async (ctx) => {
  const args = ctx.message.text.split(' ').slice(1);
  if (args.length === 0) {
    return ctx.reply('❌ Please provide an RSS URL.\nExample: `/subscribe https://example.com/rss`', { parse_mode: 'Markdown' });
  }
  const feedUrl = args[0];
  if (!/^https?:\/\//.test(feedUrl)) {
    return ctx.reply('❌ Invalid URL. Must start with http:// or https://');
  }

  const chatId = ctx.chat.id;
  await ctx.reply(`🔍 Checking feed…`);

  // Fetch and validate the feed
  const { feed, error } = await fetchFeed(feedUrl);
  if (error) {
    return ctx.reply(`❌ ${error}`);
  }

  // Automatic label: feed.title or domain name
  const label = feed.title || new URL(feedUrl).hostname;

  // Preview: show title + last 2 items
  const previewItems = feed.items.slice(0, 2);
  let previewText = `📰 *${escapeMarkdown(label)}*\n`;
  previewItems.forEach((item, i) => {
    previewText += `\n${i + 1}. ${escapeMarkdown(item.title || 'No title')}`;
    const snippet = getContentPreview(item, 80);
    if (snippet) previewText += `\n   _${escapeMarkdown(snippet)}_`;
  });

  previewText += '\n\nDo you want to subscribe?';

  // Use inline keyboard for confirmation
  const keyboard = {
    inline_keyboard: [[
      { text: '✅ Yes', callback_data: `sub_confirm:${feedUrl}` },
      { text: '❌ No', callback_data: 'sub_cancel' },
    ]],
  };
  await ctx.reply(previewText, { parse_mode: 'Markdown', reply_markup: keyboard });
});

// Callback query handler for subscription confirmation
bot.callbackQuery(/^sub_confirm:(.+)/, async (ctx) => {
  const feedUrl = ctx.match[1];
  const chatId = ctx.chat.id;

  // Extract label again (we could store temporarily, but re-fetch is fine)
  const { feed, error } = await fetchFeed(feedUrl);
  if (error) {
    await ctx.answerCallbackQuery('Feed no longer accessible.');
    return ctx.editMessageText(`❌ Feed failed.`);
  }
  const label = feed.title || new URL(feedUrl).hostname;

  const added = db.addSubscription(chatId, feedUrl, label);
  if (added) {
    await ctx.editMessageText(`✅ Subscribed to *${escapeMarkdown(label)}*\nThe next update will bring new items.`, { parse_mode: 'Markdown' });
    // Pre‑mark last 3 items as sent so no false positive on next check
    for (const item of feed.items.slice(0, 3)) {
      const ident = require('./parser').getItemIdentifier(item);
      if (ident) db.markItemSent(feedUrl, ident);
    }
  } else {
    await ctx.editMessageText(`⚠️ Already subscribed to *${escapeMarkdown(label)}*.`, { parse_mode: 'Markdown' });
  }
  await ctx.answerCallbackQuery();
});

bot.callbackQuery('sub_cancel', async (ctx) => {
  await ctx.editMessageText('Subscription cancelled.');
  await ctx.answerCallbackQuery();
});

// ----- /unsubscribe -----
// /unsubscribe – now shows an inline keyboard if no URL is provided
bot.command('unsubscribe', async (ctx) => {
  const args = ctx.message.text.split(' ').slice(1);
  const chatId = ctx.chat.id;

  // If a URL was provided, handle directly (backward compatible)
  if (args.length > 0) {
    const feedUrl = args[0];
    const removed = db.removeSubscription(chatId, feedUrl);
    await ctx.reply(removed ? `🗑️ Unsubscribed from\n\`${feedUrl}\`` : '❌ Not subscribed to that URL.');
    return;
  }

  // No URL – show interactive feed list
  const feeds = db.getSubscriptionsForChat(chatId);
  if (feeds.length === 0) {
    return ctx.reply('You have no subscriptions. Use /subscribe to add one.');
  }

  // Build an inline keyboard: one button per feed (using callback data with the URL)
  const buttons = feeds.map((feed) => {
    const label = feed.label || feed.url;
    // Limit label length to avoid huge buttons
    const shortLabel = label.length > 40 ? label.substring(0, 37) + '…' : label;
    return [{ text: `❌ ${shortLabel}`, callback_data: `unsub:${feed.url}` }];
  });

  // Add a "Cancel" button
  buttons.push([{ text: '↩️ Cancel', callback_data: 'unsub_cancel' }]);

  await ctx.reply('Select the feed you want to remove:', {
    reply_markup: { inline_keyboard: buttons },
  });
});

// Callback handler for unsubscription confirmation
bot.callbackQuery(/^unsub:(.+)/, async (ctx) => {
  const feedUrl = ctx.match[1];
  const chatId = ctx.chat.id;

  // Remove the subscription
  const removed = db.removeSubscription(chatId, feedUrl);

  // Re‑read the feeds after deletion to check if any remain
  const remaining = db.getSubscriptionsForChat(chatId);
  const feedLabel = feedUrl; // could retrieve from DB, but it's fine

  if (removed) {
    // Edit the original message to show success and refresh the list if any left
    let newText = `🗑️ Unsubscribed from:\n\`${feedLabel}\``;
    if (remaining.length > 0) {
      // Build an updated keyboard with remaining feeds
      const newButtons = remaining.map((feed) => {
        const label = feed.label || feed.url;
        const shortLabel = label.length > 40 ? label.substring(0, 37) + '…' : label;
        return [{ text: `❌ ${shortLabel}`, callback_data: `unsub:${feed.url}` }];
      });
      newButtons.push([{ text: '↩️ Cancel', callback_data: 'unsub_cancel' }]);
      await ctx.editMessageText(newText + '\n\nYou can remove another:', {
        reply_markup: { inline_keyboard: newButtons },
      });
    } else {
      await ctx.editMessageText('🗑️ All subscriptions removed.');
    }
  } else {
    await ctx.answerCallbackQuery('Feed not found or already removed.');
  }
  await ctx.answerCallbackQuery();
});

// Cancel callback
bot.callbackQuery('unsub_cancel', async (ctx) => {
  await ctx.editMessageText('Unsubscription cancelled.');
  await ctx.answerCallbackQuery();
});
// ----- /list -----
bot.command('list', async (ctx) => {
  const feeds = db.getSubscriptionsForChat(ctx.chat.id);
  if (feeds.length === 0) return ctx.reply('No subscriptions.');
  const lines = feeds.map((f, i) => `${i + 1}. *${escapeMarkdown(f.label || f.url)}*\n  \`${f.url}\``);
  await ctx.reply(`📋 *Your feeds:*\n${lines.join('\n')}`, { parse_mode: 'Markdown' });
});

// Export bot instance and setupCommands
module.exports = { bot, sendDigest, setupCommands };