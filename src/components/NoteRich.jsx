'use client';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import UserCircle from './UserCircle';
import {
  HIGHLIGHT_COLORS,
  applyHighlightFormat,
  applyWrapFormat,
  handleNoteEnterKey,
  parseNoteBlocks,
  toggleBulletLines,
} from '../core/noteFormat.mjs';
import { fmtDate } from '../core/utils';

function renderInline(tokens, keyPrefix = 'n') {
  return tokens.map((tok, i) => {
    const k = `${keyPrefix}-${i}`;
    switch (tok.type) {
      case 'bold':
        return <strong key={k} className="note-b">{renderInline(tok.children, k)}</strong>;
      case 'underline':
        return <u key={k} className="note-u">{renderInline(tok.children, k)}</u>;
      case 'quote':
        return <q key={k} className="note-quote-inline">{renderInline(tok.children, k)}</q>;
      case 'highlight':
        return <mark key={k} className={`note-hl hl-${tok.color}`}>{renderInline(tok.children, k)}</mark>;
      case 'text':
      default:
        return <Fragment key={k}>{tok.text}</Fragment>;
    }
  });
}

/* Safe React renderer for rich notes (never uses innerHTML). */
export function NoteContent({ text }) {
  const blocks = parseNoteBlocks(text);
  if (!blocks.length) return null;

  return (
    <div className="note-rich">
      {blocks.map((b, bi) => {
        if (b.type === 'list') {
          return (
            <ul key={bi} className="note-ul">
              {b.items.map((itemTokens, ii) => (
                <li key={ii}>{renderInline(itemTokens, `l${bi}-${ii}`)}</li>
              ))}
            </ul>
          );
        }
        if (b.type === 'blockquote') {
          return (
            <blockquote key={bi} className="note-quote-block">
              <span className="note-quote-mark" aria-hidden="true">“</span>
              <span>{renderInline(b.children, `q${bi}`)}</span>
            </blockquote>
          );
        }
        return (
          <p key={bi} className="note-p">
            {b.lines.map((lineTokens, li) => (
              <Fragment key={li}>
                {li > 0 && <br />}
                {renderInline(lineTokens, `p${bi}-${li}`)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

/* Point-wise formatting guide triggered by hover (desktop) or tap (touch), portaled above lightboxes & popovers. */
export function NoteFormatInfo({ compact = false, label = 'Note formatting guide' }) {
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState(null);
  const wrapRef = useRef(null);
  const btnRef = useRef(null);
  const popRef = useRef(null);
  const leaveTimer = useRef(0);
  const open = hover || pinned;

  const clearLeave = () => {
    if (leaveTimer.current) {
      clearTimeout(leaveTimer.current);
      leaveTimer.current = 0;
    }
  };

  useLayoutEffect(() => {
    if (!open || !btnRef.current) {
      setPos(null);
      return;
    }
    const r = btnRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const m = 12;
    const w = Math.min(316, vw - m * 2);
    const left = Math.max(m, Math.min(r.left + r.width / 2 - w / 2, vw - w - m));
    const h = popRef.current ? popRef.current.offsetHeight : 260;
    const below = vh - r.bottom - 8 - m;
    const up = below < h && r.top - 8 - m > below;
    setPos({
      left,
      width: w,
      ...(up ? { bottom: vh - r.top + 8 } : { top: r.bottom + 8 }),
      arrow: Math.max(14, Math.min(w - 14, r.left + r.width / 2 - left)),
      up,
    });
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onScroll = (e) => {
      if (popRef.current?.contains(e.target)) return;
      setPinned(false);
      setHover(false);
    };
    const onResize = () => { setPinned(false); setHover(false); };
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!wrapRef.current?.contains(e.target) && !popRef.current?.contains(e.target)) {
        setPinned(false);
        setHover(false);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setPinned(false);
        setHover(false);
      }
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => () => clearLeave(), []);

  const scheduleLeave = () => {
    clearLeave();
    leaveTimer.current = setTimeout(() => setHover(false), 130);
  };

  return (
    <span
      ref={wrapRef}
      className={`note-info ${compact ? 'compact' : ''}`}
      onPointerEnter={(e) => {
        if (e.pointerType && e.pointerType !== 'mouse') return;
        clearLeave();
        setHover(true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType && e.pointerType !== 'mouse') return;
        scheduleLeave();
      }}
    >
      <button
        ref={btnRef}
        type="button"
        className={`note-info-btn ${open ? 'on' : ''}`}
        aria-label={label}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setPinned((p) => {
            if (p) setHover(false);
            return !p;
          });
        }}
      >
        <Icon name="info" size={compact ? 15 : 16} />
      </button>
      {open && typeof document !== 'undefined' && createPortal(
        <div
          ref={popRef}
          className={`note-info-pop ${pos?.up ? 'up' : ''} ${pinned ? 'is-pinned' : 'is-hover-only'}`}
          role="dialog"
          aria-label="Note features guide"
          style={pos ? { left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, '--ar': `${pos.arrow}px` } : { visibility: 'hidden' }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="note-info-title">Notes guide</div>
          <ul className="note-info-list">
            <li>
              <code className="note-info-key">- point</code>
              <span>Dash saves lines as bullet points (continues on Enter).</span>
            </li>
            <li>
              <code className="note-info-key">&quot;quote&quot;</code>
              <span>Double quotes at start &amp; end style a quote.</span>
            </li>
            <li>
              <code className="note-info-key">*bold*</code>
              <span>Asterisks make <strong className="note-b">bold</strong> text (WhatsApp style).</span>
            </li>
            <li>
              <code className="note-info-key">_text_</code>
              <span>Underscores add <u className="note-u">underline</u> cleanly.</span>
            </li>
            <li>
              <mark className="note-hl hl-yellow note-info-hl">Color</mark>
              <span>Select a word &amp; tap a color swatch (or <code className="note-info-inline">==color:word==</code>).</span>
            </li>
            <li>
              <span className="note-info-tag">Edit &amp; Delete</span>
              <span>Edit anytime inline, or confirm under a note to delete.</span>
            </li>
            <li>
              <span className="note-info-tag">Save</span>
              <span>Press <kbd>Enter</kbd> for a new line, <kbd>Ctrl/⌘+Enter</kbd> or <b>Save</b>.</span>
            </li>
          </ul>
        </div>,
        document.body,
      )}
    </span>
  );
}

/* Inline formatting toolbar: 5 color highlighters + Bold (*), Underline (_), Quote ("), Bullet (-). */
export function NoteFormatBar({
  textareaRef,
  value,
  onChange,
  activeColor,
  onColorChange,
  compact = false,
  showInfo = false,
  disabled = false,
}) {
  const runTransform = (fn) => {
    const ta = textareaRef.current;
    const start = ta ? ta.selectionStart : value.length;
    const end = ta ? ta.selectionEnd : value.length;
    const res = fn(value, start, end);
    onChange(res.value);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      try {
        el.setSelectionRange(res.start, res.end);
      } catch {
        // ignore if input became unmounted
      }
    });
  };

  return (
    <div className={`note-toolbar ${compact ? 'compact' : ''}`} role="toolbar" aria-label="Note formatting options">
      <div className="note-hl-group" title="Highlight selected word or cursor word">
        <span className="note-hl-ico" aria-hidden="true">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
            <path d="m9 11-6 6v3h9l3-3" />
            <path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
          </svg>
        </span>
        {HIGHLIGHT_COLORS.map((c) => (
          <button
            key={c.id}
            type="button"
            disabled={disabled}
            className={`note-hl-dot hl-${c.id} ${activeColor === c.id ? 'on' : ''}`}
            aria-label={`Highlight ${c.label}`}
            title={`Highlight ${c.label} (select a word first or click at word)`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onColorChange(c.id);
              runTransform((v, s, e) => applyHighlightFormat(v, s, e, c.id));
            }}
          />
        ))}
      </div>

      <span className="note-tool-sep" aria-hidden="true" />

      <button
        type="button"
        disabled={disabled}
        className="note-tool-btn"
        aria-label="Bold (*word*)"
        title="Bold (*word*)"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => runTransform((v, s, e) => applyWrapFormat(v, s, e, '*', '*', 'bold'))}
      >
        <b>B</b>
      </button>

      <button
        type="button"
        disabled={disabled}
        className="note-tool-btn"
        aria-label="Underline (_word_)"
        title="Underline (_word_)"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => runTransform((v, s, e) => applyWrapFormat(v, s, e, '_', '_', 'underline'))}
      >
        <u>U</u>
      </button>

      <button
        type="button"
        disabled={disabled}
        className="note-tool-btn"
        aria-label='Quote ("statement")'
        title='Quote ("statement")'
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => runTransform((v, s, e) => applyWrapFormat(v, s, e, '"', '"', 'quote'))}
      >
        <span className="note-tool-q">”</span>
      </button>

      <button
        type="button"
        disabled={disabled}
        className="note-tool-btn"
        aria-label="Bullet point (- statement)"
        title="Bullet point (- statement)"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => runTransform((v, s, e) => toggleBulletLines(v, s, e))}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="4.5" cy="7" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="4.5" cy="12" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="4.5" cy="17" r="1.4" fill="currentColor" stroke="none" />
          <path d="M9.5 7h10M9.5 12h10M9.5 17h10" />
        </svg>
      </button>

      {showInfo && <NoteFormatInfo compact />}
    </div>
  );
}

/* Multi-line auto-growing Note composer with bullet Enter continuation and inline formatting options. */
export function NoteComposer({
  initialValue = '',
  placeholder = 'Write a note',
  submitLabel = 'Save',
  compact = false,
  collapsible = false,
  autoFocus = false,
  focusKey,
  emptyCount,
  busy = false,
  showInfoInBar = false,
  onSubmit,
  onCancel,
}) {
  const [text, setText] = useState(initialValue);
  const [hlColor, setHlColor] = useState('yellow');
  const [expanded, setExpanded] = useState(!collapsible || Boolean(onCancel) || Boolean(initialValue));
  const taRef = useRef(null);
  const formRef = useRef(null);
  const isCollapsible = Boolean(collapsible && !onCancel);
  const isExpanded = !isCollapsible || expanded;

  useLayoutEffect(() => {
    const el = taRef.current;
    if (!el) return;
    if (isCollapsible && !expanded) {
      el.style.height = '22px';
      return;
    }
    el.style.height = 'auto';
    const minH = compact ? 48 : 66;
    const maxH = compact ? 150 : 210;
    el.style.height = `${Math.max(minH, Math.min(el.scrollHeight, maxH))}px`;
  }, [text, compact, isCollapsible, expanded]);

  useEffect(() => {
    if (!autoFocus || !taRef.current) return;
    const el = taRef.current;
    if (isCollapsible) setExpanded(true);
    el.focus({ preventScroll: true });
    const len = el.value.length;
    try { el.setSelectionRange(len, len); } catch { /* ignore */ }
  }, [autoFocus, isCollapsible]);

  useEffect(() => {
    if (focusKey == null) return;
    if (isCollapsible) {
      if (!text.trim()) setExpanded(false);
      return;
    }
    if (emptyCount === 0) taRef.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  const submitForm = async () => {
    const clean = text.trim();
    if (!clean || busy) return;
    const ok = await onSubmit(clean);
    if (ok !== false && !onCancel) {
      setText('');
      if (isCollapsible) {
        setExpanded(false);
        taRef.current?.blur();
      }
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      if (onCancel) {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
        return;
      }
      if (isCollapsible && expanded && !text.trim()) {
        e.preventDefault();
        e.stopPropagation();
        setExpanded(false);
        taRef.current?.blur();
        return;
      }
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      submitForm();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !e.nativeEvent?.isComposing) {
      const el = taRef.current;
      if (!el) return;
      const res = handleNoteEnterKey(text, el.selectionStart, el.selectionEnd);
      if (res) {
        e.preventDefault();
        setText(res.value);
        requestAnimationFrame(() => {
          const cur = taRef.current;
          if (!cur) return;
          try { cur.setSelectionRange(res.start, res.end); } catch { /* ignore */ }
        });
      }
    }
  };

  const handleFormBlur = (e) => {
    if (!isCollapsible || text.trim()) return;
    const next = e.relatedTarget;
    if (next && formRef.current?.contains(next)) return;
    setExpanded(false);
  };

  return (
    <form
      ref={formRef}
      className={`note-compose ${compact ? 'compact' : ''} ${onCancel ? 'editing' : ''} ${isCollapsible ? 'is-collapsible' : ''} ${isExpanded ? 'is-expanded' : 'is-collapsed'}`}
      onBlur={handleFormBlur}
      onSubmit={(e) => {
        e.preventDefault();
        submitForm();
      }}
    >
      <div className="note-ta-row">
        <textarea
          ref={taRef}
          className="note-ta"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (isCollapsible && !expanded) setExpanded(true);
          }}
          onFocus={() => {
            if (isCollapsible) setExpanded(true);
          }}
          onClick={() => {
            if (isCollapsible && !expanded) setExpanded(true);
          }}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-label={placeholder}
          rows={isCollapsible && !expanded ? 1 : (compact ? 2 : 3)}
          maxLength={2000}
          disabled={busy}
        />
        {isCollapsible && !isExpanded && (
          <span className="note-mini-hint" aria-hidden="true">
            <Icon name="edit" size={13} strokeWidth={2.1} />
          </span>
        )}
      </div>
      <div className="note-compose-fold" aria-hidden={isCollapsible && !isExpanded}>
        <div className="note-compose-fold-inner">
          <div className="note-compose-bar">
            <NoteFormatBar
              textareaRef={taRef}
              value={text}
              onChange={setText}
              activeColor={hlColor}
              onColorChange={setHlColor}
              compact={compact}
              showInfo={showInfoInBar}
              disabled={busy || (isCollapsible && !isExpanded)}
            />
            <div className="note-compose-acts">
              {onCancel && (
                <button type="button" className="btn btn-ghost btn-xs" onClick={onCancel} disabled={busy}>
                  Cancel
                </button>
              )}
              <button
                className={`btn btn-orange ${compact || onCancel ? 'btn-xs' : 'btn-sm'} note-save-btn`}
                type="submit"
                disabled={busy || !text.trim()}
              >
                {busy ? 'Saving…' : submitLabel}
              </button>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
}

/* Single saved Note card with inline Edit mode and inline Delete confirmation right underneath. */
export function NoteItem({
  note,
  authorName,
  authorUser,
  compact = false,
  canModify = true,
  onUpdate,
  onDelete,
}) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const itemRef = useRef(null);

  useEffect(() => {
    setEditing(false);
    setConfirming(false);
  }, [note.id]);

  return (
    <li ref={itemRef} className={`comment note-item ${editing ? 'is-editing' : ''}`}>
      {authorUser
        ? <UserCircle user={authorUser.id} size={compact ? 'sm' : 'md'} />
        : <span className="avatar" aria-hidden="true">{String(note.author || '?').slice(0, 1)}</span>}
      <div className="comment-body note-body">
        <div className="comment-head note-head">
          <strong>{authorName}</strong>
          <time dateTime={note.at}>{fmtDate(note.at)}</time>
        </div>

        {editing ? (
          <NoteComposer
            initialValue={note.text}
            placeholder="Edit note"
            submitLabel="Save"
            compact={compact}
            autoFocus
            showInfoInBar
            busy={busy}
            onCancel={() => setEditing(false)}
            onSubmit={async (nextText) => {
              if (nextText === note.text) {
                setEditing(false);
                return true;
              }
              setBusy(true);
              try {
                const ok = await onUpdate(note.id, nextText);
                if (ok !== false) setEditing(false);
                return ok;
              } finally {
                setBusy(false);
              }
            }}
          />
        ) : (
          <>
            <NoteContent text={note.text} />
            {canModify && (
              <div className="note-foot-acts">
                {confirming ? (
                  <div className="note-del-confirm" role="group" aria-label="Confirm delete note">
                    <span>Delete note?</span>
                    <button
                      type="button"
                      className="note-act-btn"
                      onClick={() => setConfirming(false)}
                      disabled={busy}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="note-act-btn is-confirm"
                      disabled={busy}
                      onClick={async () => {
                        if (busy) return;
                        setBusy(true);
                        try {
                          await onDelete(note.id, itemRef.current);
                        } finally {
                          setBusy(false);
                          setConfirming(false);
                        }
                      }}
                    >
                      {busy ? 'Deleting…' : 'Confirm'}
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      className="note-act-btn"
                      onClick={() => { setConfirming(false); setEditing(true); }}
                    >
                      <Icon name="edit" size={compact ? 11 : 12} />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      className="note-act-btn is-danger"
                      onClick={() => setConfirming(true)}
                    >
                      <Icon name="trash" size={compact ? 11 : 12} />
                      <span>Delete</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </li>
  );
}
