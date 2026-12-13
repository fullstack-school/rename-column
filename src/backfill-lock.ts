import type pg from 'pg';
import { oldApp } from './app.ts';
import { deploy } from './deploy.ts';
import { reset } from './schema.ts';

/**
 * Runs a migration on a table of `users` rows while the old app serves, and returns the slowest request that
 * started during it and how long the migration took.
 */
export async function blockedDuring(pool: pg.Pool, users: number, run: () => Promise<unknown>) {
  await reset(pool, users);
  const result = await deploy({
    users,
    before: { old: oldApp(pool) },
    after: { old: oldApp(pool) },
    migrate: run,
    window: 100,
  });
  const during = result.during.old;
  return {
    migrationMs: result.migrationMs,
    slowestMs: during.slowestMs,
    requests: during.requests,
    failed: during.failed,
  };
}
