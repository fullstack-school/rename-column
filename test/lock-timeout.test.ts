import assert from 'node:assert/strict';
import { test } from 'node:test';
import pg from 'pg';
import { lockQueue, waitForLockWait } from '../src/lock-queue.ts';
import { reset } from '../src/schema.ts';
import { database } from './helpers.ts';

const db = database('locks');

test('an ALTER waiting for its lock queues a plain SELECT behind it (seen in pg_stat_activity)', async () => {
  await reset(db.pool, 100);
  const report = new pg.Client({ connectionString: db.url });
  const migration = new pg.Client({ connectionString: db.url });
  const reader = new pg.Client({ connectionString: db.url });
  await Promise.all([report.connect(), migration.connect(), reader.connect()]);
  await report.query('begin');
  await report.query('select count(*) from users');
  const alter = migration.query('alter table users add column display_name text');
  assert.equal(await waitForLockWait(db.url, 'alter table users%'), 1);
  const read = reader.query('select name from users where id = 1');
  assert.equal(await waitForLockWait(db.url, 'select name from users%'), 1);
  await report.query('commit');
  await alter;
  await read;
  await Promise.all([report.end(), migration.end(), reader.end()]);
});

test('with lock_timeout the ALTER gives up with 55P03 instead of waiting', async () => {
  await reset(db.pool, 100);
  const report = new pg.Client({ connectionString: db.url });
  const migration = new pg.Client({ connectionString: db.url });
  await Promise.all([report.connect(), migration.connect()]);
  await report.query('begin');
  await report.query('select count(*) from users');
  await migration.query(`set lock_timeout = '200ms'`);
  const started = performance.now();
  await assert.rejects(migration.query('alter table users add column display_name text'), {
    code: '55P03',
  });
  const waited = performance.now() - started;
  assert.ok(waited >= 190 && waited < 1000, `gave up after ${waited} ms`);
  await report.query('commit');
  await Promise.all([report.end(), migration.end()]);
});

test('without lock_timeout a request waits as long as the long transaction; with 200ms, about 200 ms', async () => {
  const waits = await lockQueue(db.pool, db.url, { holdMs: 2000, alterAt: 300, lockTimeout: '0' });
  const bounded = await lockQueue(db.pool, db.url, {
    holdMs: 2000,
    alterAt: 300,
    lockTimeout: '200ms',
  });
  assert.ok(waits.slowestMs > 1500, `slowest ${waits.slowestMs} ms`);
  assert.equal(waits.attempts.length, 1);
  assert.ok(bounded.slowestMs < 600, `slowest ${bounded.slowestMs} ms`);
  assert.ok(bounded.attempts.length >= 2);
  assert.equal(bounded.attempts.at(-1)?.ok, true);
  assert.equal(waits.failed + bounded.failed, 0);
});
