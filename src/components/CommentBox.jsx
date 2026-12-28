'use client';
import { useEffect, useMemo, useRef } from 'react';
import { NoteComposer, NoteItem } from './NoteRich';
import { userByName } from '../core/users';
import { useProfiles } from '../core/profiles';
import { useSession } from '../core/session';
import { useLibrary } from '../core/store';
import { burnDelete, slideSiblingsUp, snapshotSiblings } from '../core/burnShred';
import { notify } from '../core/toast';

/* Shared rich Notes box for Timeline popovers, Album pages, and the Lightbox. */
export default function CommentBox({ targetType, targetId, placeholder = 'Write a note', compact = false, collapsibleComposer = false, focusKey, showInfo = false }) {
  const { comments, actions } = useLibrary();
  const { get } = useProfiles();
  const me = useSession();
  const listRef = useRef(null);

  const list = useMemo(
    () => comments.filter((c) => c.targetType === targetType && c.targetId === targetId).sort((a, b) => a.at.localeCompare(b.at)),
    [comments, targetType, targetId]
  );
  const count = list.length;

  useEffect(() => {
    if (focusKey == null) return;
    const ul = listRef.current;
    if (ul) ul.scrollTop = ul.scrollHeight;
  }, [focusKey]);

  useEffect(() => {
    const ul = listRef.current;
    if (compact && ul) ul.scrollTop = ul.scrollHeight;
  }, [count, compact]);

  return (
    <div className={`comments notes-box ${compact ? 'compact' : ''}`}>
      {list.length === 0 ? (
        <p className="comments-empty">
          {compact ? 'No notes yet.' : <>No notes yet. Add a note about this {targetType === 'album' ? 'event' : 'photo'}.</>}
        </p>
      ) : (
        <ul className="comment-list" ref={listRef}>
          {list.map((c) => {
            const who = get(c.authorId) || userByName(c.author);
            const shown = who ? get(who.id).name : c.author;
            const canModify = me?.role === 'admin' || !c.authorId || c.authorId === me?.id;
            return (
              <NoteItem
                key={c.id}
                note={c}
                authorName={shown}
                authorUser={who}
                compact={compact}
                canModify={canModify}
                onUpdate={async (id, nextText) => {
                  actions.updateComment(id, nextText);
                  return true;
                }}
                onDelete={async (id, el) => {
                  const ok = await actions.requestDeleteComment(id);
                  if (!ok) {
                    notify({ key: 'note-del-err', type: 'error', title: 'Could not delete note', text: 'Nothing was removed. Try again.' });
                    return false;
                  }
                  const snap = el ? snapshotSiblings(el) : null;
                  if (el) await burnDelete(el);
                  actions.commitDeleteComment(id);
                  if (snap) requestAnimationFrame(() => slideSiblingsUp(snap));
                  return true;
                }}
              />
            );
          })}
        </ul>
      )}
      <NoteComposer
        compact={compact}
        collapsible={collapsibleComposer}
        placeholder={placeholder}
        submitLabel="Save"
        focusKey={focusKey}
        emptyCount={count}
        showInfoInBar={showInfo}
        onSubmit={(clean) => {
          actions.addComment(targetType, targetId, clean);
          return true;
        }}
      />
    </div>
  );
}