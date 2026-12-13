import type pg from 'pg';
import { newApp, oldApp } from './app.ts';
import { reset } from './schema.ts';
import { backfill, migrate } from './steps.ts';

// #region nullOnly
/**
 * The sync trigger from one answer engine's reply (Gemini with Google Search, 2026-12-12), with this table's
 * names. It copies a value only into a column that is NULL. After the backfill neither column is NULL, so an
 * UPDATE from either app changes one column and leaves the other as it was.
 */
export const NULL_ONLY = `
alter table users add column display_name text;

create or replace function users_sync_display_name() returns trigger as $$
begin
  if new.display_name is null then
    new.display_name := new.name;
  elsif new.name is null then
    new.name := new.display_name;
  end if;
  return new;
end; $$ language plpgsql;

create trigger trg_sync_user_name before insert or update on users
  for each row execute function users_sync_display_name();
`;
// #endregion nullOnly

export type Stale = { oldToNew: number; newToOld: number; renames: number };

/**
 * After the expand step and the backfill, the old app renames `n` users and the new app reads them; then the new
 * app renames `n` others and the old app reads them. Counts the reads that don't show the rename.
 */
export async function staleReads(pool: pg.Pool, expand: () => Promise<unknown>, n = 1000) {
  await reset(pool, 2 * n);
  await expand();
  const oldA = oldApp(pool);
  const newA = newApp(pool);
  let oldToNew = 0;
  let newToOld = 0;
  for (let id = 1; id <= n; id++) {
    await oldA.rename(id, `Renamed by old ${id}`);
    if ((await newA.getName(id)) !== `Renamed by old ${id}`) oldToNew++;
  }
  for (let id = n + 1; id <= 2 * n; id++) {
    await newA.rename(id, `Renamed by new ${id}`);
    if ((await oldA.getName(id)) !== `Renamed by new ${id}`) newToOld++;
  }
  return { oldToNew, newToOld, renames: n } satisfies Stale;
}

export const expandWith = (url: string, sql: string) => async () => {
  await migrate(url, [sql]);
  await backfill(url);
};
