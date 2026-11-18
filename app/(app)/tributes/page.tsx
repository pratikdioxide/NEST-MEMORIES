import { q } from '@/lib/db';
import { LIMITS } from '@/lib/limits';
import { fmtDate } from '@/lib/format';
import { TributeForm } from '@/components/Forms';

export const dynamic = 'force-dynamic';

export default async function Tributes() {
  const rows = (await q`SELECT id, name, message, created_at FROM tributes ORDER BY created_at DESC LIMIT 100`) as any[];
  return (
    <div className="page">
      <div className="page-head"><div><h1>Tributes</h1><p className="muted">A few words from everyone who remembers.</p></div></div>
      <TributeForm maxChars={LIMITS.tributeMaxChars} />
      <div style={{ marginTop: 18 }}>
        {!rows.length && <div className="empty">No tributes yet. Be the first.</div>}
        {rows.map((t) => (
          <div key={t.id} className="tr">
            <b>{t.name}</b> <span className="muted" style={{ fontSize: 13 }}>{fmtDate(new Date(t.created_at).toISOString())}</span>
            <p style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{t.message}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
