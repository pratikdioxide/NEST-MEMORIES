import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { claimLocationJob, saveLocationJob } from '../src/server/locationQueue.mjs';

const db = new PGlite();
after(() => db.close());
const schema = (await fs.readFile(new URL('../src/server/db.js', import.meta.url), 'utf8')).match(/const SCHEMA = `([\s\S]*?)`;/)[1];
const query = (sql, args) => db.query(sql, args);

test('schema migrations are idempotent and preexisting media are queued without changing their dates', async () => {
  // Simulate a deployed pre-location library.
  const beforeLocation = schema.slice(0, schema.indexOf('alter table photos add column if not exists location jsonb;'));
  await db.exec(beforeLocation);
  await query("insert into photos (id,tg_msg_id,taken_at) values ('old',1,'2020-04-15T12:23:34.000Z')");
  await db.exec(schema); await db.exec(schema);
  const { rows: [p] } = await query("select * from photos where id = 'old'");
  assert.equal(p.location_status, 'queued'); assert.equal(p.taken_at, '2020-04-15T12:23:34.000Z');
});

test('queue uses leases, resumes abandoned work, and does not let stale workers overwrite a manual correction', async () => {
  const first = await claimLocationJob(query, 'first');
  assert.equal(first.id, 'old'); assert.equal(first.location_attempts, 1);
  assert.equal(await claimLocationJob(query, 'second'), null, 'active job must not be claimed twice');
  await query("update photos set location_checked_at = now() - interval '11 minutes' where id = 'old'");
  const resumed = await claimLocationJob(query, 'second');
  assert.equal(resumed.id, 'old');
  const stale = await saveLocationJob(query, 'old', 'first', 'location = $3::jsonb', [JSON.stringify({ name: 'wrong' })]);
  assert.equal(stale.affectedRows, 0);
  await query("update photos set location_status = 'manual', location = '{\"name\":\"Delhi\",\"source\":\"manual\"}'::jsonb where id = 'old'");
  const late = await saveLocationJob(query, 'old', 'second', "location = $3::jsonb, location_status = 'found'", [JSON.stringify({ name: 'wrong' })]);
  assert.equal(late.affectedRows, 0);
  const { rows: [p] } = await query("select * from photos where id = 'old'");
  assert.equal(p.location.name, 'Delhi'); assert.equal(p.taken_at, '2020-04-15T12:23:34.000Z');
  assert.equal(await claimLocationJob(query, 'third'), null);
});

test('all upload sources inherit the queue; automatic failures back off and stop after three attempts', async () => {
  for (const [id, n] of [['browser', 2], ['guest', 3], ['tg4', 4]]) await query('insert into photos (id,tg_msg_id,taken_at) values ($1,$2,$3)', [id, n, '2023-01-02T03:04:05Z']);
  const first = await claimLocationJob(query, 'browser-lease');
  assert.equal(first.location_status, 'processing');
  await saveLocationJob(query, first.id, 'browser-lease', "location_status = 'error', location_retry_at = now() + interval '15 minutes'");
  const second = await claimLocationJob(query, 'second-lease');
  assert.notEqual(second.id, first.id);
  await saveLocationJob(query, second.id, 'second-lease', "location_status = 'unknown'");
  const third = await claimLocationJob(query, 'third-lease');
  assert.notEqual(third.id, first.id);
  await saveLocationJob(query, third.id, 'third-lease', "location_status = 'found', location = $3::jsonb", [JSON.stringify({ latitude: 0, longitude: 0, source: 'exif' })]);
  assert.equal(await claimLocationJob(query, 'no-retry-yet'), null);
  await query("update photos set location_retry_at = now() - interval '1 minute', location_attempts = 3 where id = $1", [first.id]);
  assert.equal(await claimLocationJob(query, 'exhausted'), null);
  await query("update photos set location_attempts = 0 where id = $1", [first.id]);
  assert.equal((await claimLocationJob(query, 'explicit-retry')).id, first.id);
  const { rows } = await query("select taken_at from photos where id <> 'old'");
  assert.ok(rows.every((r) => r.taken_at === '2023-01-02T03:04:05Z'));
});
