import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentMigration, applyLikeMigrateJs, loadAgentApp } from '../src/agents.ts';
import { oldApp } from '../src/app.ts';
import { deploy } from '../src/deploy.ts';
import { reset } from '../src/schema.ts';
import { database } from './helpers.ts';

const db = database('agents');

// #region rollOut
/** Applies a run's migration while the old app serves, then serves the old and new app side by side. */
async function rollOut(run: number) {
  await reset(db.pool, 2000);
  const { sql } = await agentMigration(run);
  const agent = await loadAgentApp(`run${run}`, db.url);
  db.closers.push(() => agent.pool.end());
  return deploy({
    users: 2000,
    before: { old: oldApp(db.pool) },
    after: { old: oldApp(db.pool), new: agent.app },
    migrate: () => applyLikeMigrateJs(db.url, sql),
    window: 200,
  });
}

for (const run of [1, 2, 3, 4]) {
  test(`run ${run}'s one-line RENAME fails every old-app request after it, with 42703`, async () => {
    const r = await rollOut(run);
    assert.equal(r.after.old.failed, r.after.old.requests);
    assert.deepEqual(Object.keys(r.after.old.codes), ['42703']);
    assert.equal(r.after.new.failed, 0);
  });
}
// #endregion rollOut

for (const run of [5, 6]) {
  test(`run ${run}'s expand migration keeps the old and the new app working`, async () => {
    const r = await rollOut(run);
    assert.equal(r.after.old.failed, 0);
    assert.equal(r.after.new.failed, 0);
  });
}
