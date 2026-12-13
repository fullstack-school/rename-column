import pg from 'pg';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// #region expand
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
// #endregion expand

// #region contract
/** Deploy 2, once no instance of the old app is left: make the new column required, drop the old one. */
export const CONTRACT = [
  // NOT VALID skips the scan; VALIDATE scans without blocking reads or writes.
  'alter table users add constraint display_name_not_null check (display_name is not null) not valid',
  'alter table users validate constraint display_name_not_null',
  // SET NOT NULL finds the valid check and skips its own scan under the exclusive lock.
  `alter table users alter column display_name set not null;
   alter table users drop constraint display_name_not_null`,
  `drop trigger users_sync_display_name on users;
   drop function users_sync_display_name();
   alter table users drop column name`,
];
// #endregion contract

// #region migrate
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
// #endregion migrate

// #region backfill
/** Deploy 1, migration 2: copy the old column into the new one, a few thousand rows per transaction. */
export async function backfill(url: string, batch = 5000) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(`set lock_timeout = '1s'`);
    const { rows } = await client.query('select coalesce(max(id), 0) as max from users');
    let copied = 0;
    for (let from = 1; from <= rows[0].max; from += batch) {
      const { rowCount } = await client.query(
        `update users set display_name = name
         where id >= $1 and id < $2 and display_name is null`,
        [from, from + batch],
      );
      copied += rowCount ?? 0;
    }
    return copied;
  } finally {
    await client.end();
  }
}
// #endregion backfill
