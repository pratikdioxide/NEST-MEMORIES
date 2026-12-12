'use client';
import { Fragment, useEffect, useMemo, useState } from 'react';
import Icon from './Icon';
import InfoTip from './InfoTip';
import PhotoImg from './PhotoImg';
import { useLibrary } from '../core/store';
import { useUI } from '../core/ui';
import { useSession } from '../core/session';
import { isAdmin, ownerOf } from '../core/users';
import { confirmDialog } from '../core/confirm';
import { notify } from '../core/toast';
import { fmtBytes, fmtDate, fmtDur, plural } from '../core/utils';
import { findDuplicateGroups } from '../core/duplicates.mjs';

const IGNORE_KEY = 'nest:dup-ignored:v1';

function readIgnored() {
  try {
    const raw = localStorage.getItem(IGNORE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeIgnored(keys) {
  try {
    if (keys.length) localStorage.setItem(IGNORE_KEY, JSON.stringify(keys));
    else localStorage.removeItem(IGNORE_KEY);
  } catch { /* ignore storage quota issues */ }
}

const PAGE = 12; // groups drawn at first, and added per "Show more"
const MATCH_LABEL = { exact: 'Exact duplicate', likely: 'Likely duplicate' };

/* Old versions kept picture fingerprints on this device. Pictures are never compared any more, so remove them. */
const OLD_FINGERPRINT_KEYS = ['nest:dup-hash:v1', 'nest:dup-hash:v2'];

/* Settings → Storage → Duplicate photos & videos box.
   Each group is ONE line of small copies with "=" between them. Tap the copy you want to keep; the rest move to
   Recently deleted for 30 days. Duplicates are found from file details only (size, dimensions, name, capture time, video length). Preview pictures are never compared. */
export default function DuplicateMediaCard() {
  const { photos, albums, albumMap, favPhotos, commentCount, actions } = useLibrary();
  const { openViewer } = useUI();
  const me = useSession();
  const admin = isAdmin(me);

  const [filter, setFilter] = useState('all'); // 'all' | 'image' | 'video'
  const [keepByGroup, setKeepByGroup] = useState({}); // groupKey -> photoId
  const [ignoredList, setIgnoredList] = useState([]);
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    setIgnoredList(readIgnored());
    try { OLD_FINGERPRINT_KEYS.forEach((k) => localStorage.removeItem(k)); } catch { /* storage unavailable: nothing to clean */ }
  }, []);

  const canDelete = useMemo(() => (p) => admin || ownerOf(p) === me?.id, [admin, me?.id]);
  const favSet = useMemo(() => new Set(favPhotos || []), [favPhotos]);
  const ignoredSet = useMemo(() => new Set(ignoredList), [ignoredList]);

  const { groups, ignoredCount, summary } = useMemo(
    () => findDuplicateGroups(photos, { albums, albumMap, favPhotos: favSet, commentCount, canDelete, ignoredKeys: ignoredSet }),
    [photos, albums, albumMap, favSet, commentCount, canDelete, ignoredSet]
  );

  useEffect(() => { setShown(PAGE); }, [filter]);

  // Reset filter to 'all' if current filtered tab becomes empty after cleanup
  useEffect(() => {
    if (filter === 'image' && summary.photoGroups === 0) setFilter('all');
    if (filter === 'video' && summary.videoGroups === 0) setFilter('all');
  }, [filter, summary.photoGroups, summary.videoGroups]);

  const visibleGroups = useMemo(() => {
    if (filter === 'all') return groups;
    return groups.filter((g) => g.kind === filter);
  }, [groups, filter]);

  const displayedGroups = visibleGroups.slice(0, shown);

  const chosenKeepId = (group) => {
    const picked = keepByGroup[group.key];
    if (picked && group.items.some((p) => p.id === picked)) return picked;
    return group.recommendedId || group.items[0]?.id;
  };

  const removableFor = (group) => {
    const keepId = chosenKeepId(group);
    return group.items.filter((p) => p.id !== keepId && canDelete(p));
  };

  const setKeep = (groupKey, photoId) => {
    setKeepByGroup((cur) => (cur[groupKey] === photoId ? cur : { ...cur, [groupKey]: photoId }));
  };

  const dismissGroup = (groupKey) => {
    const next = [...new Set([...ignoredList, groupKey])];
    setIgnoredList(next);
    writeIgnored(next);
    notify({ key: 'dup-ignore', type: 'info', title: 'Marked as not duplicates' });
  };

  const resetIgnored = () => {
    setIgnoredList([]);
    writeIgnored([]);
  };

  const removeOneGroup = async (group) => {
    const toRemove = removableFor(group);
    if (!toRemove.length) return;
    const keepId = chosenKeepId(group);
    const keepItem = group.items.find((p) => p.id === keepId);
    const bytes = toRemove.reduce((s, p) => s + (Number(p.size) || 0), 0);
    const kindWord = group.kind === 'video' ? 'video' : 'photo';
    const ok = await confirmDialog({
      title: `Keep 1 ${kindWord} and remove ${plural(toRemove.length, 'copy', 'copies')}?`,
      text: `Keeping “${keepItem?.name || 'selected copy'}”. The ${plural(toRemove.length, 'extra copy', 'extra copies')} (${fmtBytes(bytes)}) will move to Recently deleted for 30 days.`,
      confirmLabel: `Keep 1 & remove ${toRemove.length}`,
      cancelLabel: 'Cancel',
      danger: true,
    });
    if (!ok) return;
    actions.deletePhotos(toRemove.map((p) => p.id));
  };

  // "Remove all" only ever covers EXACT duplicates (the same file). Likely / look-alike groups are always decided one by one.
  const bulkRemovable = useMemo(() => {
    const ids = [];
    let bytes = 0;
    let groupsN = 0;
    for (const g of visibleGroups) {
      if (g.matchType !== 'exact') continue;
      const rm = removableFor(g);
      if (rm.length) groupsN += 1;
      for (const p of rm) {
        ids.push(p.id);
        bytes += Number(p.size) || 0;
      }
    }
    return { ids, bytes, groupsN };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleGroups, keepByGroup, canDelete]);

  const removeAllVisible = async () => {
    if (!bulkRemovable.ids.length) return;
    const ok = await confirmDialog({
      title: `Remove ${plural(bulkRemovable.ids.length, 'extra copy', 'extra copies')}?`,
      text: `The same file was found more than once. 1 selected copy is kept in each of the ${plural(bulkRemovable.groupsN, 'exact-duplicate group')}. The removed copies (${fmtBytes(bulkRemovable.bytes)}) go to Recently deleted for 30 days. Look-alike groups are not touched.`,
      confirmLabel: `Remove ${bulkRemovable.ids.length} extras`,
      cancelLabel: 'Cancel',
      danger: true,
    });
    if (!ok) return;
    actions.deletePhotos(bulkRemovable.ids);
  };

  const locationLabel = (p) => {
    if (!p.albumId) return 'Lobby';
    const al = albumMap?.get(p.albumId);
    if (!al) return 'Lobby';
    return al.type === 'event' ? `Event: ${al.title}` : `Day: ${al.title}`;
  };

  return (
    <section className="card-a m-storage m-dups" aria-label="Duplicate photos and videos">
      <div className="ss-head">
        <div>
          <h2 className="vp-title">
            Duplicate photos &amp; videos
            <InfoTip label="About duplicate detection">
              Exact = the very same file (identical size and dimensions, or same name and size). Likely = same capture time and name. Pictures are never compared, only file details, so separate shots of the same scene are never grouped. Tap the 1 copy to keep in each group — extra copies move safely to Recently deleted for 30 days.
            </InfoTip>
          </h2>
          <p className="card-sub">
            {summary.totalGroups > 0
              ? `Found ${plural(summary.totalGroups, 'duplicate group')}. Copies on one line are the same picture — tap the 1 to keep.`
              : 'Checks your photos and videos for repeated uploads so you can keep just 1 copy.'}
          </p>
        </div>
        {bulkRemovable.ids.length > 0 && (
          <div className="ss-total dup-reclaim" aria-label="Space that can be freed">
            <b>{fmtBytes(bulkRemovable.bytes)}</b>
            <span>{plural(bulkRemovable.ids.length, 'extra copy', 'extra copies')}</span>
          </div>
        )}
      </div>

      {summary.totalGroups === 0 ? (
        <div className="ss-thumbs done dup-empty" role="status">
          <Icon name="check" size={16} strokeWidth={2.3} />
          <p>
            No duplicate photos or videos found.
            {ignoredCount > 0 && (
              <>
                {' '}
                <button type="button" className="dup-link" onClick={resetIgnored}>
                  Show {plural(ignoredCount, 'ignored group')}
                </button>
              </>
            )}
          </p>
        </div>
      ) : (
        <>
          <div className="dup-toolbar">
            {(summary.photoGroups > 0 && summary.videoGroups > 0) ? (
              <div className="seg dup-seg" role="group" aria-label="Filter duplicates by type">
                <button type="button" className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
                  All ({summary.totalGroups})
                </button>
                <button type="button" className={filter === 'image' ? 'on' : ''} onClick={() => setFilter('image')}>
                  Photos ({summary.photoGroups})
                </button>
                <button type="button" className={filter === 'video' ? 'on' : ''} onClick={() => setFilter('video')}>
                  Videos ({summary.videoGroups})
                </button>
              </div>
            ) : (
              <span className="dup-toolbar-meta">
                {plural(visibleGroups.length, 'group')} · {plural(bulkRemovable.ids.length, 'extra copy', 'extra copies')}
              </span>
            )}

            <div className="dup-toolbar-acts">
              {ignoredCount > 0 && (
                <button type="button" className="btn btn-ghost btn-xs" onClick={resetIgnored}>
                  Reset ignored ({ignoredCount})
                </button>
              )}
              {bulkRemovable.groupsN > 1 && (
                <button type="button" className="btn btn-primary btn-xs" onClick={removeAllVisible}>
                  <Icon name="trash" size={13} />
                  <span>Keep chosen &amp; remove {bulkRemovable.ids.length} exact</span>
                </button>
              )}
            </div>
          </div>

          <div className="dup-groups">
            {displayedGroups.map((group) => {
              const keepId = chosenKeepId(group);
              const toRemove = removableFor(group);
              const groupBytes = toRemove.reduce((s, p) => s + (Number(p.size) || 0), 0);
              const groupIds = group.items.map((p) => p.id);

              return (
                <article key={group.key} className="dup-group">
                  <div className="dup-group-head">
                    <div className="dup-group-meta">
                      <div className="dup-group-title">
                        <span className="dup-group-lead">
                          <Icon name={group.kind === 'video' ? 'video' : 'image'} size={15} />
                          <strong>{MATCH_LABEL[group.matchType]}</strong>
                        </span>
                        <span className="dup-group-stats">
                          {plural(group.items.length, 'copy', 'copies')}
                          {groupBytes > 0 ? ` · ${fmtBytes(groupBytes)} to free` : ''}
                        </span>
                      </div>
                      <p className="dup-group-why">{group.reason}{group.matchType === 'exact' ? '.' : ' — check the pictures before removing.'}</p>
                    </div>

                    <div className="dup-group-acts">
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        onClick={() => dismissGroup(group.key)}
                      >
                        Not duplicates
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-xs"
                        disabled={toRemove.length === 0}
                        onClick={() => removeOneGroup(group)}
                      >
                        <Icon name="check" size={13} strokeWidth={2.5} />
                        <span>Keep 1 &amp; remove {toRemove.length}</span>
                      </button>
                    </div>
                  </div>

                  <div className="dup-strip" role="radiogroup" aria-label="Choose 1 copy to keep">
                    {group.items.map((p, idx) => {
                      const keeping = p.id === keepId;
                      const deletable = canDelete(p);
                      const dims = Number(p.w) > 1 && Number(p.h) > 1 ? `${p.w}×${p.h}` : '';
                      const dur = p.kind === 'video' && p.duration ? fmtDur(p.duration) : '';
                      const al = p.albumId ? albumMap?.get(p.albumId) : null;
                      const tip = [p.name || 'Untitled', locationLabel(p), p.takenAt ? fmtDate(p.takenAt) : 'No date', deletable ? '' : 'Protected: only its owner can remove it'].filter(Boolean).join(' · ');

                      const onSelect = () => setKeep(group.key, p.id);
                      const onKeyDown = (e) => {
                        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onSelect(); }
                      };

                      return (
                        <Fragment key={p.id}>
                          {idx > 0 && <span className="dup-eq" aria-hidden="true">{group.matchType === 'exact' ? '=' : '≈'}</span>}
                          <div
                            role="radio"
                            tabIndex={0}
                            aria-checked={keeping}
                            aria-label={`${keeping ? 'Keeping' : deletable ? 'Remove' : 'Protected'}: ${tip}`}
                            title={tip}
                            className={`dup-chip ${keeping ? 'is-keep' : 'is-remove'}`}
                            onClick={onSelect}
                            onKeyDown={onKeyDown}
                          >
                            <div className="dup-thumb">
                              <PhotoImg photo={p} badge="none" />
                              <span className="dup-pick" aria-hidden="true">
                                {keeping ? <Icon name="check" size={11} strokeWidth={3} /> : !deletable ? <Icon name="lock" size={10} strokeWidth={2.4} /> : null}
                              </span>
                              {p.id === group.recommendedId && <span className="dup-best">Best</span>}
                              <button
                                type="button"
                                className="dup-preview-btn"
                                aria-label={`Preview ${p.name || 'item'}`}
                                title="Open full preview"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openViewer(groupIds, idx, al ? { albumId: al.id } : {});
                                }}
                              >
                                <Icon name="eye" size={12} strokeWidth={2.2} />
                              </button>
                            </div>
                            <span className="dup-chip-size">{Number(p.size) > 0 ? fmtBytes(p.size) : '—'}</span>
                            <span className="dup-chip-sub">{p.kind === 'video' ? (dur || 'Video') : dims}</span>
                          </div>
                        </Fragment>
                      );
                    })}
                  </div>

                  {(() => {
                    const k = group.items.find((p) => p.id === keepId);
                    return k ? (
                      <p className="dup-keeping" title={k.name}>
                        <Icon name={k.albumId ? 'folder' : 'lobby'} size={12} />
                        <span>Keeping “{k.name || 'Untitled'}” · {locationLabel(k)}{k.takenAt ? ` · ${fmtDate(k.takenAt)}` : ''}</span>
                      </p>
                    ) : null;
                  })()}
                </article>
              );
            })}
          </div>

          {visibleGroups.length > shown && (
            <div className="dup-more">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShown((n) => n + 20)}>
                Show {Math.min(20, visibleGroups.length - shown)} more · {visibleGroups.length - shown} left
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
