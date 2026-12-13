# rename-column

[![ci](https://github.com/fullstack-school/rename-column/actions/workflows/ci.yml/badge.svg)](https://github.com/fullstack-school/rename-column/actions/workflows/ci.yml) [![Node 24.7+](https://img.shields.io/badge/node-24.7%2B-2f6f4f)](https://nodejs.org) [![Article](https://img.shields.io/badge/article-fullstack.school-2f6f4f)](https://fullstack.school/postgres-rename-column-without-downtime/) [![Open in Codespaces](https://img.shields.io/badge/open_in-Codespaces-24292f?logo=github&logoColor=white)](https://codespaces.new/fullstack-school/rename-column)

A Postgres column rename applied while the old and new app versions both serve requests, counting what each migration breaks: six Claude Code migrations, expand and contract, two sync triggers, and `lock_timeout`.

```console
$ npm run measure
Each agent migration under a rolling deploy (1,000 requests per app after it)
run  migration                                 old app failed  new app failed
1    003_rename_users_name_to_display_name.sql 1000 of 1000    0 of 1000
…
5    003_add_users_display_name.sql            0 of 1000       0 of 1000
6    003_add_users_display_name.sql            0 of 1000       0 of 1000

Expand and contract (1,000 requests per app after each step)
step                                           old app failed  new app failed
deploy 1: expand, backfill, roll out new app   0 of 1000       0 of 1000
deploy 2: drop name (old app gone)             not running     0 of 1000
drop name while the old app still runs         1000 of 1000    0 of 1000
…
```

## What it shows

Measured on 13 December 2026 on an AMD EPYC 7B13 (8 cores, 31 GB), Linux 6.12, Node 24.23.0, Postgres 19.0, four runs of `npm run measure -- --save` (all in [`results/2026-12-13/`](results/2026-12-13)). The article is [How to rename a Postgres column without downtime](https://fullstack.school/postgres-rename-column-without-downtime/).

- Four of the six migrations Claude Code wrote were the one-line `RENAME COLUMN`. Each failed 1,000 of the old app's 1,000 requests after it, with SQLSTATE 42703, in all four runs; the new app failed none. The two runs that split the rename, from [`agent-runs/`](agent-runs) as written, failed none from either app.
- After the backfill, the NULL-only sync trigger from an answer engine's reply left 1,000 of 1,000 renames stale in each direction. The `IS DISTINCT FROM` trigger, and the triggers both agents wrote, left none.
- On 1,000,000 rows, run 5's backfill in the same transaction as `ADD COLUMN` held an old-app request for 9.4 to 13.0 s, as long as the migration ran; batches of 5,000 kept the slowest at 169 to 347 ms. Behind a 3-second transaction an ALTER with no `lock_timeout` held a request for 2.5 s; with 200 ms and retries, 201 to 222 ms.

## Run it

Needs Node 24.7 or later. Postgres 19 comes from the `embedded-postgres` package: no Docker.

<!-- run -->
```console
$ npm test
…
ℹ pass 18
ℹ fail 0
…
```

`npm run measure` runs every experiment, about a minute here; `BIG_TABLE=200000 npm run measure` makes the backfill table smaller and the run quicker. `npm run measure -- --save` also writes the numbers to `results/<date>/`.

## Use it in your project

The first deploy adds the new column and a trigger that copies each write to the other column, whichever app made it:

<!-- include: src/steps.ts#expand -->
```ts
/** Deploy 1, migration 1: add the new column and keep both columns in step, whichever app writes. */
export const EXPAND = `
alter table users add column display_name text;

create function users_sync_display_name() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.display_name := coalesce(new.display_name, new.name);
    new.name := coalesce(new.name, new.display_name);
  elsif new.display_name is distinct from old.display_name then
    new.name := new.display_name;   -- the new app wrote
  elsif new.name is distinct from old.name then
    new.display_name := new.name;   -- the old app wrote
  end if;
  return new;
end $$;

create trigger users_sync_display_name before insert or update on users
  for each row execute function users_sync_display_name();
`;
```

Run it, and every later step, the way `migrate()` does: one statement per transaction under a short `lock_timeout`, retried when the lock isn't free:

<!-- include: src/steps.ts#migrate -->
```ts
/**
 * Runs each statement in its own transaction with a short lock_timeout. If the lock isn't free in time
 * (SQLSTATE 55P03), it rolls back, waits and tries again, instead of queueing every query behind it.
 */
export async function migrate(
  url: string,
  statements: string[],
  o = { lockTimeout: '1s', tries: 20, pauseMs: 500 },
) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const attempts: { statement: number; start: number; end: number; ok: boolean }[] = [];
  const t0 = performance.now();
  try {
    await client.query(`set lock_timeout = '${o.lockTimeout}'`);
    for (const [i, sql] of statements.entries()) {
      for (let attempt = 1; ; attempt++) {
        const start = performance.now() - t0;
        try {
          await client.query('begin');
          await client.query(sql);
          await client.query('commit');
          attempts.push({ statement: i, start, end: performance.now() - t0, ok: true });
          break;
        } catch (err) {
          await client.query('rollback');
          attempts.push({ statement: i, start, end: performance.now() - t0, ok: false });
          if ((err as { code?: string }).code !== '55P03' || attempt === o.tries) throw err;
          await sleep(o.pauseMs);
        }
      }
    }
  } finally {
    await client.end();
  }
  return attempts;
}
```

## How it works

| File | What it does |
|---|---|
| [`src/app.ts`](src/app.ts) | The old app (reads and writes `name`) and the new app (`display_name`) |
| [`src/traffic.ts`](src/traffic.ts) | Sends 6 reads, 3 renames and 1 new user in every 10 requests from each app, 4 at a time, and records each one |
| [`src/deploy.ts`](src/deploy.ts) | A rolling deploy: the old app serves while the migration runs, then the old and new app serve side by side for 1,000 requests each |
| [`src/steps.ts`](src/steps.ts) | The expand and contract steps, the batched backfill and `migrate()` with `lock_timeout` and retries |
| [`src/triggers.ts`](src/triggers.ts) | The NULL-only trigger from an answer engine's reply, and the stale-read check |
| [`src/lock-queue.ts`](src/lock-queue.ts) | A 3-second transaction, an ALTER behind it, and the app's requests behind the ALTER |
| [`src/agents.ts`](src/agents.ts) | Loads an agent's `users.js` and `003_*.sql` as written and applies the file the way its `migrate.js` does |
| [`agent-runs/`](agent-runs) | The app the agents got (bare, or with a README that says deploys are rolling), and six runs: the files each agent wrote, its prompt and its reply |

## What the tests prove

- `test/agent-migrations.test.ts`: the one-line `RENAME COLUMN` from runs 1 to 4 fails every old-app request after it with SQLSTATE 42703; runs 5 and 6 fail none from either app.
- `test/expand-contract.test.ts`: deploy 1 fails no request from either app and leaves both columns equal on every row; deploy 2 fails no new-app request and leaves `display_name` NOT NULL; the same drop while the old app runs fails all of its requests.
- `test/triggers.test.ts`: after the backfill, the NULL-only trigger loses every rename in both directions; the `IS DISTINCT FROM` trigger and the triggers from runs 5 and 6 carry every one across.
- `test/backfill.test.ts` (200,000 rows): run 5's one-transaction backfill blocks an old-app request for more than half the migration; the batched one for less than a quarter, with no failures.
- `test/lock-timeout.test.ts`: an ALTER waiting for its lock queues a plain `SELECT` behind it, seen in `pg_stat_activity`; with `lock_timeout` the ALTER gives up with SQLSTATE 55P03; with no timeout a request waits as long as the long transaction, with 200 ms about 200 ms.

## Limits

- Node, both apps and Postgres share one 8-core machine, so the timings move between runs (the four runs are all kept). The failure counts never changed.
- The two apps are query modules called in one process, not servers behind a load balancer: one request is one query.
- The deploy window is 1,000 requests per app, not a length of time. Yours lasts as long as your rollout does.
- The retry in `migrate()` needs a migration runner that can retry one statement. A tool that wraps every file in one transaction needs `lock_timeout` set on its own connection, and a retry around the whole run.
- `results/reliability/summary.txt` has the stability check: the lock test 50 runs in a row and the suite 10 runs in a row, all passing, on the machine above.
- The agent runs are six samples from one model on one day, not a survey of what agents write.

MIT licence. Questions and corrections: [open an issue](https://github.com/fullstack-school/rename-column/issues).
