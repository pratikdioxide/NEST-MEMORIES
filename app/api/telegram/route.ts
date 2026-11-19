import { q } from '@/lib/db';
import { channelId, parseMessage } from '@/lib/telegram';

export const dynamic = 'force-dynamic';

/** Telegram calls this when something is posted in the channel. New files go to the Lobby. */
export async function POST(req: Request) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret || req.headers.get('x-telegram-bot-api-secret-token') !== secret) {
    return new Response('forbidden', { status: 403 });
  }
  const update = await req.json().catch(() => null);
  if (!update) return new Response('ok');

  const edited = update.edited_channel_post;
  if (edited && String(edited.chat?.id) === String(channelId())) {
    await q`UPDATE media SET caption = ${edited.caption || null} WHERE message_id = ${edited.message_id}`;
    return new Response('ok');
  }

  const m = update.channel_post;
  if (!m || String(m.chat?.id) !== String(channelId())) return new Response('ok');
  const p = parseMessage(m);
  if (!p) return new Response('ok');

  await q`
    INSERT INTO media (kind, file_id, thumb_id, file_unique_id, message_id, name, mime, size, width, height,
                       duration, caption, taken_at, status, media_group_id, source)
    VALUES (${p.kind}, ${p.fileId}, ${p.thumbId}, ${p.uniqueId}, ${p.messageId}, ${p.name}, ${p.mime}, ${p.size},
            ${p.width}, ${p.height}, ${p.duration}, ${p.caption}, ${p.date.toISOString()}, 'lobby', ${p.mediaGroupId}, 'telegram')
    ON CONFLICT (file_unique_id) DO NOTHING`;
  return new Response('ok');
}
