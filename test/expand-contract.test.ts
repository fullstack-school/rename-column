import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newApp, oldApp } from '../src/app.ts';
import { deploy } from '../src/deploy.ts';
import { reset } from '../src/schema.ts';
import { backfill, CONTRACT, EXPAND, migrate } from '../src/steps.ts';
import { database } from './helpers.ts';

const db = database('expand');

test('deploy 1 (expand, backfill, new app) fails no request from either app, and the columns agree', async () => {
  await reset(db.pool, 2000);
  const r = await deploy({
    users: 2000,
    before: { old: oldApp(db.pool) },
    after: { old: oldApp(db.pool), new: newApp(db.pool) },
    migrate: async () => {
      await migrate(db.url, [EXPAND]);
      await backfill(db.url);
    },
    window: 300,
  });
  assert.equal(r.during.old.failed + r.after.old.failed + r.after.new.failed, 0);
  const { rows } = await db.pool.query(
    'select count(*)::int as n from users where display_name is null or name is distinct from display_name',
  );
  assert.equal(rows[0].n, 0);
});

test('deploy 2 (contract) fails no new-app request and leaves display_name NOT NULL', async () => {
  const r = await deploy({
    users: 2000,
    before: { new: newApp(db.pool) },
    after: { new: newApp(db.pool) },
    migrate: () => migrate(db.url, CONTRACT),
    window: 300,
  });
  assert.equal(r.during.new.failed + r.after.new.failed, 0);
  const { rows } = await db.pool.query(
    `select column_name, is_nullable from information_schema.columns
     where table_name = 'users' and column_name in ('name', 'display_name')`,
  );
  assert.deepEqual(rows, [{ column_name: 'display_name', is_nullable: 'NO' }]);
});

test('the same drop while the old app still runs fails every old-app request', async () => {
  await reset(db.pool, 2000);
  await migrate(db.url, [EXPAND]);
  await backfill(db.url);
  const r = await deploy({
    users: 2000,
    before: { old: oldApp(db.pool), new: newApp(db.pool) },
    after: { old: oldApp(db.pool), new: newApp(db.pool) },
    migrate: () => migrate(db.url, CONTRACT),
    window: 200,
  });
  assert.equal(r.after.old.failed, r.after.old.requests);
  assert.equal(r.after.new.failed, 0);
});
