'use client';
import { useSession } from '../../core/session';
import { isAdmin } from '../../core/users';

/* Settings while the library is loading. Same classes as the real page (.manage, .manage-grid, .m-profile, .m-pw, .m-appearance),
   so the cards, the two-column fields and the phone layout match. */
const Bar = ({ className = '' }) => <span className={`sk-bar ${className}`} />;
const Fld = ({ w }) => <span className="lbl"><Bar className="sk-st-lbl" style={w} /><span className="sk sk-field" /></span>;

export default function SettingsSkeleton() {
  const admin = isAdmin(useSession());
  const seg = admin ? <span className="sk sk-pill sk-st-seg" /> : null;
  return (
    <div className="manage sk-settings" role="status" aria-busy="true" aria-label="Loading settings">
      <header className="ap-head">
        <div>
          <p className="eyebrow">Your nest</p>
          <h1>Settings</h1>
          <p>Your profile, your password and the theme.</p>
        </div>
        <span className="sk sk-pill sk-st-add" aria-hidden="true" />
      </header>

      <div className="manage-grid" aria-hidden="true">
        <section className="card-a m-profile m-account2">
          <span className="ucircle xl sk" />
          <div className="m-profile-body">
            <div className="m-account2-top">
              <div><Bar className="sk-st-h2" /><Bar className="sk-st-sub" /></div>
              {seg}
            </div>
            <div className="m-profile-fields m-profile-fields2"><Fld /><Fld /></div>
            <div className="lbl" style={{ marginTop: 14 }}>
              <Bar className="sk-st-lbl" />
              <div className="photo-pick sk-st-photo"><span className="sk sk-pill sk-pill-btn" /><Bar className="sk-st-hint" /></div>
            </div>
            <div className="m-profile-actions"><span className="sk sk-pill sk-pill-btn" /></div>
          </div>
        </section>

        <section className="card-a m-pw">
          <div className="m-account2-top">
            <div><Bar className="sk-st-h2" /><Bar className="sk-st-sub w2" /></div>
            {seg}
          </div>
          <div className="m-pw-fields own"><Fld /><Fld /><Fld /></div>
          <div className="m-profile-actions"><span className="sk sk-pill sk-pill-btn" /><span className="sk sk-pill sk-st-show" /></div>
        </section>

        <section className="card-a m-appearance">
          <Bar className="sk-st-h2" /><Bar className="sk-st-sub w3" />
          <span className="sk sk-pill sk-st-seg" />
        </section>
      </div>
    </div>
  );
}