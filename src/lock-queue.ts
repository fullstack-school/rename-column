import pg from 'pg';
import { oldApp } from './app.ts';
import { reset } from './schema.ts';
import { migrate } from './steps.ts';
import { startTraffic } from './traffic.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type QueueResult = {
  /** When the long transaction held its lock, ms from the start. */
  longTx: { start: number; end: number };
  /** Each try of the ALTER: when it started and ended, and whether it got its lock. */
  attempts: { start: number; end: number; ok: boolean }[];
  /** The slowest old-app request, and how many waited longer than 100 ms. */
  slowestMs: number;
  over100ms: number;
  requests: number;
  failed: number;
};

/**
 * A report holds a transaction open on users (it read the table, so it holds a lock that only conflicts with
 * ACCESS EXCLUSIVE) for `holdMs`. At `alterAt` the migration runs ALTER TABLE ADD COLUMN, which needs ACCESS
 * EXCLUSIVE and waits. The old app keeps sending requests the whole time.
 */
export async function lockQueue(
  pool: pg.Pool,
  url: string,
  o: { holdMs: number; alterAt: number; lockTimeout: string; pauseMs?: number },
): Promise<QueueResult> {
  await reset(pool, 1000);
  const traffic = startTraffic({ old: oldApp(pool) }, { users: 1000 });
  await traffic.until(0, 50);
  const report = new pg.Client({ connectionString: url });
  await report.connect();
  await report.query('begin');
  await report.query('select count(*) from users');
  const longStart = traffic.now();
  const commitLater = sleep(o.holdMs).then(async () => {
    await report.query('commit');
    return traffic.now();
  });
  await sleep(o.alterAt);
  const migrationStart = traffic.now();
  // #region alter
  const attempts = await migrate(url, ['alter table users add column display_name text'], {
    lockTimeout: o.lockTimeout, // '0' waits forever, the Postgres default
    tries: 100,
    pauseMs: o.pauseMs ?? 500,
  });
  // #endregion alter
  const longEnd = await commitLater;
  await report.end();
  const done = traffic.now();
  await traffic.until(done, 50);
  const ops = await traffic.stop();
  const inWindow = ops.filter((op) => op.start >= longStart);
  return {
    longTx: { start: longStart, end: longEnd },
    attempts: attempts.map((a) => ({
      start: a.start + migrationStart,
      end: a.end + migrationStart,
      ok: a.ok,
    })),
    slowestMs: inWindow.reduce((m, op) => Math.max(m, op.ms), 0),
    over100ms: inWindow.filter((op) => op.ms > 100).length,
    requests: inWindow.length,
    failed: inWindow.filter((op) => !op.ok).length,
  };
}

/**
 * Polls pg_stat_activity until a backend running `like` is waiting on a lock. The tests use it to know the
 * ALTER (or a read) is really queued before they measure, instead of trusting a sleep.
 */
export async function waitForLockWait(url: string, like: string, timeoutMs = 5000) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      const { rows } = await client.query(
        `select count(*)::int as n from pg_stat_activity
         where wait_event_type = 'Lock' and query ilike $1 and pid <> pg_backend_pid()`,
        [like],
      );
      if (rows[0].n > 0) return rows[0].n as number;
      await sleep(10);
    }
    return 0;
  } finally {
    await client.end();
  }
}
