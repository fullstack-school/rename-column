import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentMigration, applyLikeMigrateJs } from '../src/agents.ts';
import { blockedDuring } from '../src/backfill-lock.ts';
import { backfill, EXPAND, migrate } from '../src/steps.ts';
import { database } from './helpers.ts';

const db = database('backfill');
const ROWS = 200_000;

test("run 5's one-transaction backfill blocks the old app for most of the migration", async () => {
  const { sql } = await agentMigration(5);
  const b = await blockedDuring(db.pool, ROWS, () => applyLikeMigrateJs(db.url, sql));
  assert.ok(b.slowestMs > b.migrationMs * 0.5, `slowest ${b.slowestMs} ms of ${b.migrationMs} ms`);
});

test('a batched backfill never blocks the old app for long', async () => {
  const b = await blockedDuring(db.pool, ROWS, async () => {
    await migrate(db.url, [EXPAND]);
    await backfill(db.url);
  });
  assert.ok(b.slowestMs < b.migrationMs * 0.25, `slowest ${b.slowestMs} ms of ${b.migrationMs} ms`);
  assert.equal(b.failed, 0);
});
