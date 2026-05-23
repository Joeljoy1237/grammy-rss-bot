const http = require('http');
const db = require('./db');

// In-memory variable for the last check time (updated by the scheduler)
let lastCheckTime = null;

function setLastCheckTime(time = new Date()) {
  lastCheckTime = time;
}

function startServer(port = process.env.PORT || 3000) {
  const server = http.createServer((req, res) => {
    // Health check for Render
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('OK');
    }

    // Analytics dashboard
    if (req.url === '/' || req.url === '/analytics') {
      const stats = db.getStats();
      const lastCheck = lastCheckTime ? lastCheckTime.toLocaleString() : 'Never';

      const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>RSS Bot Analytics</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 40px auto; padding: 0 20px; background: #f5f5f5; color: #333; }
    h1 { color: #2c3e50; }
    .card { background: white; border-radius: 8px; padding: 20px; margin: 20px 0; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
    .stat { display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid #eee; }
    .stat:last-child { border-bottom: none; }
    .value { font-weight: bold; color: #2c3e50; }
    .footer { text-align: center; margin-top: 30px; color: #888; font-size: 0.9em; }
  </style>
</head>
<body>
  <h1>📊 RSS Bot Dashboard</h1>
  <div class="card">
    <div class="stat"><span>📋 Total Subscriptions</span><span class="value">${stats.totalSubscriptions}</span></div>
    <div class="stat"><span>🔗 Unique Feeds</span><span class="value">${stats.totalUniqueFeeds}</span></div>
    <div class="stat"><span>📨 Items Sent</span><span class="value">${stats.totalSentItems}</span></div>
    <div class="stat"><span>⏱️ Last Feed Check</span><span class="value">${lastCheck}</span></div>
  </div>
  <div class="footer">
    <p>RSS Bot is running and healthy.</p>
  </div>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(html);
    }

    // 404 for everything else
    res.writeHead(404);
    res.end('Not found');
  });

  server.listen(port, () => {
    console.log(`Analytics server listening on port ${port}`);
  });

  return server;
}

module.exports = { startServer, setLastCheckTime };