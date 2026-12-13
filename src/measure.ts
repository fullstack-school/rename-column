import { mkdir, writeFile } from 'node:fs/promises';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import pg from 'pg';
import { agentMigration, applyLikeMigrateJs, loadAgentApp } from './agents.ts';
import { newApp, oldApp } from './app.ts';
import { blockedDuring } from './backfill-lock.ts';
import { deploy } from './deploy.ts';
import { lockQueue } from './lock-queue.ts';
import { startPostgres } from './postgres.ts';
import { reset } from './schema.ts';
import { backfill, CONTRACT, EXPAND, migrate } from './steps.ts';
import { expandWith, NULL_ONLY, staleReads } from './triggers.ts';

const USERS = 10_000;
const BIG = Number(process.env.BIG_TABLE ?? 1_000_000);
const save = process.argv.includes('--save');

const pgs = await startPostgres();
const url = await pgs.createDatabase('rename');
const pool = new pg.Pool({ connectionString: url, max: 20 });
pool.on('error', () => {});
const results: Record<string, unknown> = {};
const pad = (s: unknown, n: number) => String(s).padEnd(n);
const failed = (t: { failed: number; requests: number }) => `${t.failed} of ${t.requests}`;
const agree = async () =>
  (
    await pool.query(
      'select count(*)::int as n from users where name is distinct from display_name',
    )
  ).rows[0].n as number;

// 1. Each agent's migration, applied as its migrate.js would, while the old app serves; then the old app and
// the run's own new users.js serve side by side for 1,000 requests each.
console.log('Each agent migration under a rolling deploy (1,000 requests per app after it)');
console.log(`${pad('run', 5)}${pad('migration', 24)}${pad('old app failed', 16)}new app failed`);
const agentRows = [];
const agentPools: pg.Pool[] = [];
for (const run of [1, 2, 3, 4, 5, 6]) {
  await reset(pool, USERS);
  const { file, sql } = await agentMigration(run);
  const agent = await loadAgentApp(`run${run}`, url);
  agentPools.push(agent.pool);
  const r = await deploy({
    users: USERS,
    before: { old: oldApp(pool) },
    after: { old: oldApp(pool), new: agent.app },
    migrate: () => applyLikeMigrateJs(url, sql),
  });
  const row = { run, file, during: r.during.old, old: r.after.old, new: r.after.new };
  agentRows.push(row);
  const kind = file.includes('rename') ? 'one-line RENAME' : 'add, backfill, trigger';
  console.log(`${pad(run, 5)}${pad(kind, 24)}${pad(failed(row.old), 16)}${failed(row.new)}`);
}
results.agents = agentRows;

// 2. Expand and contract, two deploys, the same traffic.
console.log('\nExpand and contract (1,000 requests per app after each step)');
await reset(pool, USERS);
const deploy1 = await deploy({
  users: USERS,
  before: { old: oldApp(pool) },
  after: { old: oldApp(pool), new: newApp(pool) },
  migrate: async () => {
    await migrate(url, [EXPAND]);
    await backfill(url);
  },
});
const disagree1 = await agree();
const deploy2 = await deploy({
  users: USERS,
  before: { new: newApp(pool) },
  after: { new: newApp(pool) },
  migrate: () => migrate(url, CONTRACT),
});
await reset(pool, USERS);
await migrate(url, [EXPAND]);
await backfill(url);
const tooEarly = await deploy({
  users: USERS,
  before: { old: oldApp(pool), new: newApp(pool) },
  after: { old: oldApp(pool), new: newApp(pool) },
  migrate: () => migrate(url, CONTRACT),
});
console.log(`${pad('step', 47)}${pad('old app failed', 16)}new app failed`);
console.log(
  `${pad('deploy 1: expand, backfill, roll out new app', 47)}${pad(failed(deploy1.after.old), 16)}${failed(deploy1.after.new)}`,
);
console.log(
  `${pad('deploy 2: drop name (old app gone)', 47)}${pad('not running', 16)}${failed(deploy2.after.new)}`,
);
console.log(
  `${pad('drop name while the old app still runs', 47)}${pad(failed(tooEarly.after.old), 16)}${failed(tooEarly.after.new)}`,
);
console.log(`rows where name and display_name differ after deploy 1: ${disagree1}`);
results.expandContract = { deploy1, deploy2, tooEarly, disagree1 };

// 3. The sync trigger: renames by one app, read by the other, after the backfill.
console.log('\nSync trigger: stale reads of 1,000 renames each way after the backfill');
console.log(`${pad('trigger', 34)}${pad('old -> new', 15)}new -> old`);
const triggers = [
  ['NULL-only (Gemini, 2026-12-12)', expandWith(url, NULL_ONLY)],
  ['IS DISTINCT FROM (src/steps.ts)', expandWith(url, EXPAND)],
  [
    'run 5 migration, as written',
    async () => applyLikeMigrateJs(url, (await agentMigration(5)).sql),
  ],
  [
    'run 6 migration, as written',
    async () => applyLikeMigrateJs(url, (await agentMigration(6)).sql),
  ],
] as const;
const triggerRows = [];
for (const [label, expand] of triggers) {
  const s = await staleReads(pool, expand, 1000);
  triggerRows.push({ label, ...s });
  console.log(
    `${pad(label, 34)}${pad(`${s.oldToNew} of ${s.renames}`, 15)}${s.newToOld} of ${s.renames}`,
  );
}
results.triggers = triggerRows;

// 4. The agents' one-transaction backfill against a batched one, on a big table, old app serving.
console.log(`\nBackfill on ${BIG.toLocaleString('en-US')} rows while the old app serves`);
console.log(`${pad('migration', 42)}${pad('took', 10)}slowest request`);
const run5 = await agentMigration(5);
const backfills = [
  ['run 5, one transaction (as written)', () => applyLikeMigrateJs(url, run5.sql)],
  [
    'expand, then batches of 5,000',
    async () => {
      await migrate(url, [EXPAND]);
      await backfill(url);
    },
  ],
] as const;
const backfillRows = [];
for (const [label, run] of backfills) {
  const b = await blockedDuring(pool, BIG, run);
  backfillRows.push({ label, ...b });
  console.log(
    `${pad(label, 42)}${pad(`${(b.migrationMs / 1000).toFixed(1)} s`, 10)}${b.slowestMs.toFixed(0)} ms`,
  );
}
results.backfill = { rows: BIG, runs: backfillRows };

// 5. An ALTER behind a 3-second transaction, without and with lock_timeout.
console.log('\nALTER TABLE behind a 3 s transaction, old app serving');
console.log(
  `${pad('lock_timeout', 14)}${pad('tries', 7)}${pad('slowest request', 17)}requests served`,
);
const queues = [];
for (const lockTimeout of ['0', '200ms']) {
  const q = await lockQueue(pool, url, { holdMs: 3000, alterAt: 500, lockTimeout });
  queues.push({ lockTimeout, ...q });
  console.log(
    `${pad(lockTimeout === '0' ? '0 (default)' : lockTimeout, 14)}${pad(q.attempts.length, 7)}${pad(`${q.slowestMs.toFixed(0)} ms`, 17)}${q.requests}`,
  );
}
results.lockQueue = queues;

const version = await pgs.version();
for (const p of agentPools) await p.end();
await pool.end();
await pgs.stop();

if (save) {
  const now = new Date();
  const dir = `results/${now.toISOString().slice(0, 10)}`;
  await mkdir(dir, { recursive: true });
  const machine = `${cpus()[0].model.trim()} (${cpus().length} cores), ${Math.round(totalmem() / 2 ** 30)} GB, ${platform()} ${release()} ${arch()}`;
  const file = `${dir}/${now.toISOString().slice(11, 19).replaceAll(':', '')}.json`;
  await writeFile(
    file,
    `${JSON.stringify({ at: now.toISOString(), machine, node: process.version, postgres: version, ...results }, null, 2)}\n`,
  );
  console.log(`\nsaved ${file}`);
}
