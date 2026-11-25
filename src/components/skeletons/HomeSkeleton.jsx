'use client';
import { useEffect, useRef, useState } from 'react';

/* The home page while the library is still loading. It uses the real page's own classes, so it lines up with the finished page at every
   screen size: slideshow with title / chips / controls, the thumbnail row (6 on PC, 4 on phones), the "Recent" list (as many rows as fit,
   worked out the same way as the real list) and the Lobby box. */
export default function HomeSkeleton() {
  const listRef = useRef(null);
  const [cap, setCap] = useState(4);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return undefined;
    const calc = () => setCap(Math.max(1, Math.min(8, Math.floor(el.clientHeight / 68))));
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="home sk-home" role="status" aria-busy="true" aria-label="Loading your nest">
      <div className="home-main">
        <div className="stage sk sk-stage" aria-hidden="true">
          <div className="stage-title"><span className="sk-bar" /><span className="sk-bar" /></div>
          <div className="stage-chips"><span className="sk-bar" /><span className="sk-bar" /></div>
          <div className="stage-ctrl"><span className="ctrl sk-dot" /><span className="ctrl sk-dot" /><span className="ctrl sk-dot" /></div>
        </div>
        <div className="home-rail two" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className="sk sk-tile" />)}
        </div>
      </div>

      <aside className="home-side" aria-hidden="true">
        <section className="recent card-a">
          <div className="card-head">
            <div><span className="sk-bar" /><span className="sk-bar" /></div>
            <span className="sk-bar sk-link" />
          </div>
          <ul className="recent-list" ref={listRef}>
            {Array.from({ length: cap }, (_, i) => (
              <li key={i}>
                <div className="recent-item">
                  <span className="recent-thumb sk" />
                  <span className="recent-text"><span className="sk-bar" /><span className="sk-bar" /></span>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <div className="lobbybox card-a">
          <span className="lobbybox-fan"><span className="fan f0" /><span className="fan f1" /><span className="fan f2" /></span>
          <span className="lobbybox-text"><span className="sk-bar" /><span className="sk-bar" /></span>
          <span className="sk-bar sk-arrow" />
        </div>
      </aside>
    </div>
  );
}