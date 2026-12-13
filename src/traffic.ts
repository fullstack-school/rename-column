import type { App } from './app.ts';

export type Op = {
  app: string;
  kind: 'read' | 'rename' | 'create';
  ok: boolean;
  /** The Postgres SQLSTATE of a failure, e.g. 42703 for a column that doesn't exist. */
  code?: string;
  /** Milliseconds since the traffic started. */
  start: number;
  ms: number;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let emails = 0;

/**
 * Sends a steady mix of requests from each app until stopped: 6 reads, 3 renames and 1 new user in every 10,
 * `workers` at a time per app, against users 1..`users`. Every request is recorded, failed or not.
 */
export function startTraffic(apps: Record<string, App>, o: { users: number; workers?: number }) {
  const workers = o.workers ?? 4;
  const t0 = performance.now();
  const ops: Op[] = [];
  let running = true;
  const loop = async (name: string, app: App, w: number) => {
    for (let i = w; running; i += workers) {
      const kind = i % 10 === 0 ? 'create' : i % 10 <= 3 ? 'rename' : 'read';
      const id = 1 + ((i * 7919) % o.users);
      const start = performance.now() - t0;
      let code: string | undefined;
      try {
        if (kind === 'read') await app.getName(id);
        else if (kind === 'rename') await app.rename(id, `${name} ${i}`);
        else await app.create(`new${++emails}-${process.pid}@example.com`, `${name} ${i}`);
      } catch (err) {
        code = (err as { code?: string }).code ?? 'error';
      }
      ops.push({ app: name, kind, ok: !code, code, start, ms: performance.now() - t0 - start });
    }
  };
  const loops = Object.entries(apps).flatMap(([name, app]) =>
    Array.from({ length: workers }, (_, w) => loop(name, app, w)),
  );
  return {
    ops,
    now: () => performance.now() - t0,
    /** Waits until every app has started `n` requests at or after `since`. */
    async until(since: number, n: number) {
      for (;;) {
        const counts = Object.keys(apps).map(
          (a) => ops.filter((op) => op.app === a && op.start >= since).length,
        );
        if (counts.every((c) => c >= n)) return;
        await sleep(5);
      }
    },
    async stop() {
      running = false;
      await Promise.all(loops);
      return ops;
    },
  };
}

export type Tally = {
  requests: number;
  failed: number;
  codes: Record<string, number>;
  slowestMs: number;
};

export function tally(ops: Op[]): Tally {
  const codes: Record<string, number> = {};
  for (const op of ops) if (op.code) codes[op.code] = (codes[op.code] ?? 0) + 1;
  return {
    requests: ops.length,
    failed: ops.filter((op) => !op.ok).length,
    codes,
    slowestMs: ops.reduce((m, op) => Math.max(m, op.ms), 0),
  };
}
