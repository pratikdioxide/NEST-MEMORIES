/* Downloads numbered pieces a few at a time but hands them over strictly in order.
   Asking Telegram for one 512 KB piece, waiting, then asking for the next caps the speed at (piece size / round-trip time), which is too slow for
   high-bitrate video. Keeping `prefetch` requests in flight hides that waiting. Memory stays bounded: a piece is only requested when the viewer is
   at most `prefetch` pieces behind, and stopping early (seek / close) simply abandons the few requests already running. */
export async function* pipelineChunks(count, fetchAt, { prefetch = 6 } = {}) {
  const ahead = Math.max(1, Math.floor(prefetch));
  const pending = new Map();
  try {
    for (let index = 0; index < count; index += 1) {
      for (let k = 0; k < ahead && index + k < count; k += 1) {
        const i = index + k;
        if (pending.has(i)) continue;
        const p = Promise.resolve().then(() => fetchAt(i));
        p.catch(() => {}); // a piece we never get to must not raise "unhandled rejection"; one we do reach still throws below
        pending.set(i, p);
      }
      const buf = await pending.get(index);
      pending.delete(index);
      yield { index, buf };
    }
  } finally {
    pending.clear();
  }
}
