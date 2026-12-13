import { after, before } from 'node:test';
import pg from 'pg';
import { type Postgres, startPostgres } from '../src/postgres.ts';

/** One embedded Postgres per test file, with a pool big enough for both apps' traffic. */
export function database(name: string) {
  const ctx: {
    postgres?: Postgres;
    pool?: pg.Pool;
    url: string;
    closers: (() => Promise<void>)[];
  } = { url: '', closers: [] };
  before(async () => {
    const postgres = await startPostgres();
    ctx.postgres = postgres;
    ctx.url = await postgres.createDatabase(name);
    const pool = new pg.Pool({ connectionString: ctx.url, max: 20 });
    pool.on('error', () => {});
    ctx.pool = pool;
  });
  after(async () => {
    for (const close of ctx.closers) await close();
    await ctx.pool?.end();
    await ctx.postgres?.stop();
  });
  return ctx as typeof ctx & { postgres: Postgres; pool: pg.Pool };
}
