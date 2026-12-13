import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import type { App } from './app.ts';

export const AGENT_RUNS = join(import.meta.dirname, '..', 'agent-runs');

type AgentUsers = {
  createUser(email: string, name: string): Promise<unknown>;
  getUser(id: number): Promise<Record<string, unknown> | null>;
  renameUser(id: number, name: string): Promise<unknown>;
};

/**
 * Loads an agent's src/users.js exactly as written. Its db.js builds a Pool from DATABASE_URL when imported,
 * so the URL is set first. Returns the app and that pool, to close it at the end.
 */
export async function loadAgentApp(folder: string, url: string) {
  process.env.DATABASE_URL = url;
  const users: AgentUsers = await import(join(AGENT_RUNS, folder, 'src', 'users.js'));
  const db: { pool: pg.Pool } = await import(join(AGENT_RUNS, folder, 'src', 'db.js'));
  // An idle connection that drops when Postgres stops must not crash the process.
  db.pool.on('error', () => {});
  const app: App = {
    // Runs 2 and 6 return display_name AS name; the others return display_name.
    getName: async (id) => {
      const row = await users.getUser(id);
      return (row?.display_name ?? row?.name) as string | undefined;
    },
    rename: async (id, name) => {
      await users.renameUser(id, name);
    },
    create: async (email, name) => {
      await users.createUser(email, name);
    },
  };
  return { app, pool: db.pool };
}

/** The migration a run added (its 003 file), as written. */
export async function agentMigration(run: number) {
  const dir = join(AGENT_RUNS, `run${run}`, 'migrations');
  const file = (await readdir(dir)).find((f) => f.startsWith('003_'));
  if (!file) throw new Error(`run${run} has no 003 migration`);
  return { file, sql: await readFile(join(dir, file), 'utf8') };
}

/** How the agents' app applies a migration file (agent-runs/app-bare/migrate.js): one transaction per file. */
export async function applyLikeMigrateJs(url: string, sql: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('COMMIT');
  } finally {
    await client.end();
  }
}
