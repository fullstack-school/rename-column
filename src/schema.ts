import type pg from 'pg';

/** The users table as the agents got it (agent-runs/app-bare/migrations/001_create_users.sql). */
export const USERS = `
create table users (
  id serial primary key,
  email text not null unique,
  name text not null,
  created_at timestamptz not null default now()
);
`;

/** Drops whatever a migration left behind and starts again with `n` users named in the old column. */
export async function reset(pool: pg.Pool, n: number) {
  await pool.query('drop table if exists users cascade');
  await pool.query('drop function if exists users_sync_display_name() cascade');
  await pool.query(USERS);
  await pool.query(
    `insert into users (email, name) select 'user' || i || '@example.com', 'User ' || i from generate_series(1, $1) i`,
    [n],
  );
  await pool.query('analyze users');
}
