/* Database-only helpers, separated so the real queue SQL can be tested on PostgreSQL. */
export async function claimLocationJob(query, lease) {
  const { rows } = await query(`
    update photos set location_status = 'processing', location_checked_at = now(), location_lease = $1,
      location_attempts = location_attempts + 1
    where id = (select id from photos where
      (location_status in ('queued','error') and location_attempts < 3 and (location_retry_at is null or location_retry_at <= now()))
      or (location_status = 'processing' and location_checked_at < now() - interval '10 minutes')
      order by created_at asc limit 1 for update skip locked)
    returning *`, [lease]);
  return rows[0] || null;
}
export function saveLocationJob(query, id, lease, sql, args = []) {
  return query(`update photos set ${sql} where id = $1 and location_status = 'processing' and location_lease = $2`, [id, lease, ...args]);
}
