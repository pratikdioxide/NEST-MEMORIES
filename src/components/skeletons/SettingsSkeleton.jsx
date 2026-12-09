'use client';

/* Settings skeleton matching the two-column Instagram-style Settings Hub layout. */
const Bar = ({ className = '' }) => <span className={`sk-bar ${className}`} />;
const Fld = () => <span className="lbl"><Bar className="sk-st-lbl" /><span className="sk sk-field" /></span>;

export default function SettingsSkeleton() {
  return (
    <div className="manage sh-page is-mobile-menu sk-settings" role="status" aria-busy="true" aria-label="Loading settings">
      <header className="ap-head sh-page-head">
        <div>
          <p className="eyebrow">Your nest</p>
          <h1>Settings</h1>
          <p>Manage your profile, logged-in devices, storage and preferences.</p>
        </div>
        <span className="sk sk-pill sk-st-add sh-add-btn" aria-hidden="true" />
      </header>

      <div className="sh-shell" aria-hidden="true">
        <div className="sh-content">
          <section className="card-a m-profile m-account2">
            <span className="ucircle xl sk" />
            <div className="m-profile-body">
              <div className="m-account2-top">
                <div><Bar className="sk-st-h2" /><Bar className="sk-st-sub" /></div>
              </div>
              <div className="m-profile-fields m-profile-fields2"><Fld /></div>
              <div className="lbl" style={{ marginTop: 14 }}>
                <Bar className="sk-st-lbl" />
                <div className="photo-pick sk-st-photo"><span className="sk sk-pill sk-pill-btn" /><Bar className="sk-st-hint" /></div>
              </div>
              <div className="m-profile-actions">
                <span className="sk sk-pill sk-pill-btn" />
                <span className="sk sk-pill sk-pill-btn" style={{ marginLeft: 'auto' }} />
              </div>
            </div>
          </section>
        </div>

        <div className="sh-rail-slot">
          <aside className="sh-rail">
            <div className="sh-rail-user">
              <span className="ucircle md sk" />
              <div className="sh-rail-uinfo sk-rail-uinfo">
                <Bar className="sk-rail-name" />
                <Bar className="sk-rail-role" />
              </div>
            </div>
            <div className="sh-rail-groups">
              <div className="sh-group">
                <Bar className="sk-rail-grp" />
                {[0, 1].map((i) => (
                  <div key={i} className="sk-rail-row">
                    <span className="sk sk-rail-ico" />
                    <div className="sk-rail-txt">
                      <Bar className="sk-rail-t1" />
                      <Bar className="sk-rail-t2" />
                    </div>
                  </div>
                ))}
              </div>
              <div className="sh-group">
                <Bar className="sk-rail-grp" />
                {[0, 1, 2].map((i) => (
                  <div key={i} className="sk-rail-row">
                    <span className="sk sk-rail-ico" />
                    <div className="sk-rail-txt">
                      <Bar className="sk-rail-t1" />
                      <Bar className="sk-rail-t2" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
