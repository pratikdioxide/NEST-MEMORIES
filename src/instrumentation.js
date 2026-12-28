/* Runs once when the Node server starts (Render). Connects to Telegram, starts the self-ping and the channel watcher.
   NOTE: the imports must sit INSIDE an `if (NEXT_RUNTIME === 'nodejs')` block. Next replaces that expression with a
   literal at build time, so webpack drops the branch from the Edge bundle. An early `return` does NOT get pruned,
   and the Edge compile then tries to bundle `telegram`. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { shouldRunWorkers } = await import('./core/mediaPolicy.mjs');
    if (!shouldRunWorkers(process.env.APP_ROLE)) {
      console.log('[boot] APP_ROLE=web: background workers disabled (running on Vercel / frontend tier).');
      return;
    }
    const { boot } = await import('./server/telegram');
    boot();
    const { startChannelSync } = await import('./server/channelSync');
    startChannelSync();
    const { startTrashPurge } = await import('./server/trash');
    startTrashPurge();
    const { startSpriteWorker } = await import('./server/spriteWorker'); // continues making video previews after a restart (only while the Video previews switch is ON)
    startSpriteWorker();
    const { startThumbWorker } = await import('./server/thumbWorker'); // continues server thumbnail making (images + videos <= 500 MB)
    startThumbWorker();
    const { startSyncWorker } = await import('./server/syncWorker'); // two-way Telegram <-> Backblaze B2 sync + Dual Neon mirror
    startSyncWorker();
    const { startFaceWorker } = await import('./server/faceWorker'); // server-side auto face detection (falls back to browser only if servers are down)
    startFaceWorker();
  }
}