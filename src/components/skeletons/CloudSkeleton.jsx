'use client';

/* Loading skeleton for /settings/cloud matching both PC (2-col node grids) and mobile (1-col stack). */
const Bar = ({ className = '' }) => <span className={`sk-bar ${className}`.trim()} />;

function NodeCardSkeleton() {
  return (
    <div className="cs-node-card cs-sk-card">
      <div className="cs-node-top">
        <div className="cs-node-title">
          <span className="sk cs-sk-dot" />
          <Bar className="cs-sk-title" />
        </div>
        <Bar className="cs-sk-ping" />
      </div>
      <div className="cs-sk-mid">
        <Bar className="cs-sk-val" />
        <Bar className="cs-sk-barline" />
        <Bar className="cs-sk-meta" />
      </div>
      <div className="cs-node-foot">
        <Bar className="cs-sk-foot-l" />
        <span className="sk sk-pill cs-sk-btn" />
      </div>
    </div>
  );
}

function SectionHeadSkeleton() {
  return (
    <div className="cs-reboot-head">
      <div className="cs-reboot-title-wrap">
        <span className="sk cs-brand-badge cs-sk-badge" />
        <div className="cs-sk-head-txt">
          <Bar className="cs-sk-h2" />
          <Bar className="cs-sk-sub" />
        </div>
      </div>
      <div className="cs-foot-btns">
        <span className="sk sk-pill cs-sk-btn" />
      </div>
    </div>
  );
}

function StatCardSkeleton() {
  return (
    <div className="cs-node-card cs-sk-card">
      <div className="cs-stat-grid">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="cs-sk-stat">
            <Bar className="cs-sk-stat-l" />
            <Bar className="cs-sk-stat-v" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function CloudSkeleton() {
  return (
    <div className="cs-reboot cs-skeleton" role="status" aria-busy="true" aria-label="Loading cloud and server status">
      <div className="cs-summary-bar" aria-hidden="true">
        <div className="cs-summary-items">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className="cs-sum-item">
              <span className="sk cs-sk-dot" />
              <Bar className="cs-sk-chip" />
            </span>
          ))}
        </div>
        <div className="cs-foot-btns">
          <span className="sk sk-pill cs-sk-btn" />
          <span className="sk sk-pill cs-sk-btn-sm" />
        </div>
      </div>

      <section className="cs-reboot-sec" aria-hidden="true">
        <SectionHeadSkeleton />
        <div className="cs-node-grid">
          <NodeCardSkeleton />
          <NodeCardSkeleton />
        </div>
      </section>

      <section className="cs-reboot-sec" aria-hidden="true">
        <SectionHeadSkeleton />
        <div className="cs-node-grid">
          <NodeCardSkeleton />
          <NodeCardSkeleton />
        </div>
      </section>

      <section className="cs-reboot-sec" aria-hidden="true">
        <SectionHeadSkeleton />
        <StatCardSkeleton />
      </section>

      <section className="cs-reboot-sec" aria-hidden="true">
        <SectionHeadSkeleton />
        <StatCardSkeleton />
      </section>
    </div>
  );
}
