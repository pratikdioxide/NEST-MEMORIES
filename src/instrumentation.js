/* Runs once when the Node server starts (Render). Connects to Telegram and starts the self-ping.
   NOTE: the import must sit INSIDE an `if (NEXT_RUNTIME === 'nodejs')` block. Next replaces that
   expression with a literal at build time, so webpack drops the branch from the Edge bundle.
   An early `return` does NOT get pruned, and the Edge compile then tries to bundle `telegram`. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { boot } = await import('./server/telegram');
    boot();
  }
}