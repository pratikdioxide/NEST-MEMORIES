'use client';
import Link from 'next/link';
import Icon from './Icon';
import { SETTINGS_GROUPS } from '../core/settingsNav';

/* Shared collapsible right-side Settings navigation rail used by both /settings and /settings/cloud. */
export default function SettingsRail({
  activeTab,
  admin = false,
  railOpen = false,
  onEnter,
  onLeave,
  onFocus,
  onBlur,
  onPickTab,
  countFor,
}) {
  return (
    <div className="sh-rail-slot">
      <nav
        className={`sh-rail ${railOpen ? 'is-open' : ''}`}
        aria-label="Settings menu"
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
        onFocus={onFocus}
        onBlur={onBlur}
      >
        <div role="tablist" aria-orientation="vertical" aria-label="Settings categories" className="sh-rail-groups">
          {SETTINGS_GROUPS.map((grp) => (
            <div key={grp.group} className="sh-group">
              <p className="sh-group-title">
                <span className="sh-group-title-txt">{grp.group}</span>
              </p>
              {grp.items.filter((t) => !t.adminOnly || admin).map((t) => {
                const on = activeTab === t.id;
                const cnt = typeof countFor === 'function' ? countFor(t.id) : null;
                if (t.href) {
                  return (
                    <Link
                      key={t.id}
                      href={t.href}
                      aria-label={t.label}
                      aria-current={on ? 'page' : undefined}
                      className={`sh-nav-btn ${on ? 'on' : ''}`}
                    >
                      <span className="sh-nav-ico" aria-hidden="true">
                        <Icon name={t.icon} size={18} strokeWidth={2} />
                      </span>
                      <span className="sh-nav-text">
                        <strong>{t.label}</strong>
                        <small>{t.desc}</small>
                      </span>
                      <span className="sh-nav-chev" aria-hidden="true">
                        <Icon name="right" size={16} strokeWidth={2.2} />
                      </span>
                    </Link>
                  );
                }
                if (typeof onPickTab === 'function') {
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      id={`sh-tab-${t.id}`}
                      aria-selected={on}
                      aria-controls={`sh-panel-${t.id}`}
                      aria-label={t.label}
                      className={`sh-nav-btn ${on ? 'on' : ''}`}
                      onClick={(e) => onPickTab(t.id, e)}
                    >
                      <span className="sh-nav-ico" aria-hidden="true">
                        <Icon name={t.icon} size={18} strokeWidth={2} />
                        {cnt !== null && cnt > 0 && <span className="sh-nav-dot" />}
                      </span>
                      <span className="sh-nav-text">
                        <strong>{t.label}</strong>
                        <small>{t.desc}</small>
                      </span>
                      {cnt !== null && <span className="sh-nav-count">{cnt}</span>}
                      <span className="sh-nav-chev" aria-hidden="true">
                        <Icon name="right" size={16} strokeWidth={2.2} />
                      </span>
                    </button>
                  );
                }
                return (
                  <Link
                    key={t.id}
                    href={`/settings?tab=${encodeURIComponent(t.id)}`}
                    aria-label={t.label}
                    className={`sh-nav-btn ${on ? 'on' : ''}`}
                  >
                    <span className="sh-nav-ico" aria-hidden="true">
                      <Icon name={t.icon} size={18} strokeWidth={2} />
                      {cnt !== null && cnt > 0 && <span className="sh-nav-dot" />}
                    </span>
                    <span className="sh-nav-text">
                      <strong>{t.label}</strong>
                      <small>{t.desc}</small>
                    </span>
                    {cnt !== null && <span className="sh-nav-count">{cnt}</span>}
                    <span className="sh-nav-chev" aria-hidden="true">
                      <Icon name="right" size={16} strokeWidth={2.2} />
                    </span>
                  </Link>
                );
              })}
            </div>
          ))}
        </div>
      </nav>
    </div>
  );
}
