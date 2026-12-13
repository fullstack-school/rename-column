import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

/**
 * A real Postgres server for the tests and the measure script, from the embedded-postgres package: no Docker,
 * the same binaries on a laptop and in CI.
 */
/** A port the OS says is free right now. */
function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

/** Starts Postgres, trying again on a new port if one is taken between the check and the start. */
export async function startPostgres(tries = 3): Promise<Awaited<ReturnType<typeof startOnce>>> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await startOnce();
    } catch (err) {
      if (attempt >= tries) throw err;
    }
  }
}

async function startOnce() {
  const dir = await mkdtemp(join(tmpdir(), 'rename-column-pg-'));
  const port = await freePort();
  const server = new EmbeddedPostgres({
    databaseDir: join(dir, 'data'),
    user: 'postgres',
    password: 'postgres',
    port,
    persistent: false,
    onLog: () => {},
    onError: () => {},
  });
  try {
    await server.initialise();
    await server.start();
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
  const url = (db: string) => `postgres://postgres:postgres@127.0.0.1:${port}/${db}`;

  return {
    url,
    async createDatabase(name: string) {
      const admin = new pg.Client({ connectionString: url('postgres') });
      await admin.connect();
      await admin.query(`drop database if exists "${name}"`);
      await admin.query(`create database "${name}"`);
      await admin.end();
      return url(name);
    },
    async version() {
      const client = new pg.Client({ connectionString: url('postgres') });
      await client.connect();
      const { rows } = await client.query('show server_version');
      await client.end();
      return rows[0].server_version as string;
    },
    async stop() {
      await server.stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export type Postgres = Awaited<ReturnType<typeof startOnce>>;
