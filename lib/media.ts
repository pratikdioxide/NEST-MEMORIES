export type MediaItem = {
  id: number;
  kind: 'photo' | 'video';
  takenAt: string;
  caption: string | null;
  width: number | null;
  height: number | null;
  duration: number | null;
  size: number | null;
  name: string | null;
  mime: string | null;
  status: 'lobby' | 'timeline';
  albumId: number | null;
};

export const MEDIA_COLUMNS =
  'id, kind, taken_at, caption, width, height, duration, size, name, mime, status, album_id';

/** Never sends Telegram file ids to the browser. */
export function toItem(r: any): MediaItem {
  return {
    id: Number(r.id),
    kind: r.kind,
    takenAt: new Date(r.taken_at).toISOString(),
    caption: r.caption,
    width: r.width,
    height: r.height,
    duration: r.duration,
    size: r.size == null ? null : Number(r.size),
    name: r.name,
    mime: r.mime,
    status: r.status,
    albumId: r.album_id,
  };
}

export const thumbUrl = (id: number) => `/api/file/${id}?kind=thumb`;
export const fullUrl = (id: number) => `/api/file/${id}?kind=full`;
