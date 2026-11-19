// Points Telegram at your site so posts in the channel land in the Lobby.
// Usage:
//   npm run webhook:set -- https://your-site.vercel.app
//   npm run webhook:info
const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
if (!token) {
  console.error('TELEGRAM_BOT_TOKEN is missing. Put it in .env.local first.');
  process.exit(1);
}
const api = (m, body) =>
  fetch(`https://api.telegram.org/bot${token}/${m}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  }).then((r) => r.json());

const arg = process.argv[2];
if (arg === '--info') {
  console.log(JSON.stringify(await api('getWebhookInfo'), null, 2));
  process.exit(0);
}
if (!arg || !arg.startsWith('https://')) {
  console.error('Give your https site URL, e.g. npm run webhook:set -- https://nest.vercel.app');
  process.exit(1);
}
if (!secret) {
  console.error('TELEGRAM_WEBHOOK_SECRET is missing. Put it in .env.local first.');
  process.exit(1);
}
const res = await api('setWebhook', {
  url: `${arg.replace(/\/$/, '')}/api/telegram`,
  secret_token: secret,
  allowed_updates: ['channel_post', 'edited_channel_post'],
  drop_pending_updates: true,
});
console.log(res);
