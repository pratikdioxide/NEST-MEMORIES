'use client';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import { IconDrop, ColorPicker, KindPicker, useCircleColor } from './CircleLook';
import { useLibrary } from '../core/store';

/* The quick editor behind the pencil in "Edit circles": just the circle's name, image and colour.
   (Which events belong to it is chosen in the other dialog, "Events".) */
export default function CircleLookDialog({ circle, onClose, onEvents }) {
  const { actions } = useLibrary();
  const [name, setName] = useState(circle.name || '');
  const [icon, setIcon] = useState(circle.icon || '');
  const [kind, setKind] = useState(circle.kind === 'person' ? 'person' : 'other');
  const st = useCircleColor(circle);
  const [closing, setClosing] = useState(false);
  const close = () => { if (closing) return; setClosing(true); setTimeout(onClose, 180); };

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }); // eslint-disable-line

  const can = name.trim().length > 0;
  const save = () => {
    if (!can) return;
    actions.updateCircle(circle.id, { name: circle.builtin ? circle.name : name.trim(), tint: st.tint, icon, color: st.color, ...(circle.builtin ? {} : { kind }) });
    close();
  };

  return createPortal(
    <div className={`modal ${closing ? 'closing' : ''}`} role="dialog" aria-modal="true" aria-labelledby="circ-look-title">
      <div className="lb-scrim" onClick={close} />
      <div className="modal-card sm cl-card">
        <div className="modal-head">
          <h2 id="circ-look-title">Customise circle</h2>
          <button type="button" className="icon-btn" onClick={close} aria-label="Close"><Icon name="close" /></button>
        </div>
        <div className="modal-body">
          <IconDrop icon={icon} setIcon={setIcon} name={name} vars={st.vars} />
          <label className="lbl">Circle name
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()}
              placeholder="Trips, Friends, Family…" maxLength={24} disabled={!!circle.builtin} autoFocus />
          </label>
          {!circle.builtin && <KindPicker value={kind} onChange={setKind} />}
          <ColorPicker st={st} hasIcon={!!icon} />
          {onEvents && (
            <button type="button" className="cl-events" onClick={onEvents}>
              <Icon name="layers" size={16} />
              <span><strong>Choose events &amp; days</strong><small>Decide what shows in this circle</small></span>
              <Icon name="right" size={16} />
            </button>
          )}
        </div>
        <div className="modal-foot spread">
          <span className="cl-live" style={st.vars} aria-hidden="true"><i />{name.trim() || 'Preview'}</span>
          <span style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
            <button type="button" className="btn btn-orange" disabled={!can} onClick={save}>Save</button>
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
}
