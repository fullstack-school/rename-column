import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentMigration, applyLikeMigrateJs } from '../src/agents.ts';
import { EXPAND } from '../src/steps.ts';
import { expandWith, NULL_ONLY, staleReads } from '../src/triggers.ts';
import { database } from './helpers.ts';

const db = database('triggers');

test('the NULL-only trigger loses every rename after the backfill, in both directions', async () => {
  const s = await staleReads(db.pool, expandWith(db.url, NULL_ONLY), 100);
  assert.deepEqual(s, { oldToNew: 100, newToOld: 100, renames: 100 });
});

test('the IS DISTINCT FROM trigger carries every rename across', async () => {
  const s = await staleReads(db.pool, expandWith(db.url, EXPAND), 100);
  assert.deepEqual(s, { oldToNew: 0, newToOld: 0, renames: 100 });
});

for (const run of [5, 6]) {
  test(`run ${run}'s trigger, as written, carries every rename across`, async () => {
    const { sql } = await agentMigration(run);
    const s = await staleReads(db.pool, () => applyLikeMigrateJs(db.url, sql), 100);
    assert.deepEqual(s, { oldToNew: 0, newToOld: 0, renames: 100 });
  });
}
