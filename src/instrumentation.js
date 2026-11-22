/* Runs once when the Node server starts (Render). Connects to Telegram and starts the self-ping. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { boot } = await import('./server/telegram');
  boot();
}
