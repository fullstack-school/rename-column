import type pg from 'pg';

/** What the traffic driver calls. Every app version, ours or an agent's, is wrapped into this. */
export type App = {
  getName(id: number): Promise<string | undefined>;
  rename(id: number, name: string): Promise<void>;
  create(email: string, name: string): Promise<void>;
};

// #region apps
/** The release that is running when the deploy starts: it only knows `name`. */
export const oldApp = (pool: pg.Pool): App => ({
  getName: async (id) =>
    (await pool.query('select name from users where id = $1', [id])).rows[0]?.name,
  rename: async (id, name) => {
    await pool.query('update users set name = $2 where id = $1', [id, name]);
  },
  create: async (email, name) => {
    await pool.query('insert into users (email, name) values ($1, $2)', [email, name]);
  },
});

/** The release being rolled out: it only knows `display_name`. */
export const newApp = (pool: pg.Pool): App => ({
  getName: async (id) =>
    (await pool.query('select display_name from users where id = $1', [id])).rows[0]?.display_name,
  rename: async (id, name) => {
    await pool.query('update users set display_name = $2 where id = $1', [id, name]);
  },
  create: async (email, name) => {
    await pool.query('insert into users (email, display_name) values ($1, $2)', [email, name]);
  },
});
// #endregion apps
