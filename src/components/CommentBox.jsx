'use client';
import { useMemo, useState } from 'react';
import Icon from './Icon';
import UserCircle from './UserCircle';
import { userByName } from '../core/users';
import { useProfiles } from '../core/profiles';
import { useLibrary } from '../core/store';
import { fmtDate } from '../core/utils';

export default function CommentBox({ targetType, targetId, placeholder = 'Write a comment' }) {
  const { comments, actions } = useLibrary();
  const { get } = useProfiles();
  const [text, setText] = useState('');
  const list = useMemo(
    () => comments.filter((c) => c.targetType === targetType && c.targetId === targetId).sort((a, b) => a.at.localeCompare(b.at)),
    [comments, targetType, targetId]
  );
  const submit = (e) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    actions.addComment(targetType, targetId, t);
    setText('');
  };
  return (
    <div className="comments">
      {list.length === 0 ? (
        <p className="comments-empty">No comments yet. Say something about this {targetType === 'album' ? 'event' : 'photo'}.</p>
      ) : (
        <ul className="comment-list">
          {list.map((c) => {
            const who = get(c.authorId) || userByName(c.author);
            const shown = who ? get(who.id).name : c.author;
            return (
            <li key={c.id} className="comment">
              {who ? <UserCircle user={who.id} size="md" /> : <span className="avatar" aria-hidden="true">{c.author.slice(0, 1)}</span>}
              <div className="comment-body">
                <div className="comment-head"><strong>{shown}</strong><time dateTime={c.at}>{fmtDate(c.at)}</time></div>
                <p>{c.text}</p>
              </div>
              <button type="button" className="icon-btn tiny" onClick={() => actions.deleteComment(c.id)} aria-label="Delete comment"><Icon name="close" size={14} /></button>
            </li>
            );
          })}
        </ul>
      )}
      <form className="comment-form" onSubmit={submit}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label={placeholder} maxLength={400} />
        <button className="btn btn-orange btn-sm" type="submit" disabled={!text.trim()}>Post</button>
      </form>
    </div>
  );
}
