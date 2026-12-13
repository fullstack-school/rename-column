import type { App } from './app.ts';
import { type Op, startTraffic, type Tally, tally } from './traffic.ts';

export type DeployResult = {
  /** Requests that started while the migration ran, per app. */
  during: Record<string, Tally>;
  /** The deploy window after the migration: `window` requests from each app that is live then. */
  after: Record<string, Tally>;
  migrationMs: number;
};

/**
 * One deploy as a rolling deploy runs it: `before` apps serve while the migration runs; then every app in
 * `after` serves side by side (the old instances not yet replaced, the new ones already up) for `window`
 * requests each.
 */
export async function deploy(o: {
  users: number;
  before: Record<string, App>;
  after: Record<string, App>;
  migrate: () => Promise<unknown>;
  window?: number;
  workers?: number;
}): Promise<DeployResult> {
  const window = o.window ?? 1000;
  const first = startTraffic(o.before, { users: o.users, workers: o.workers });
  await first.until(0, 50);
  const t0 = first.now();
  await o.migrate();
  const t1 = first.now();
  const late = Object.fromEntries(Object.entries(o.after).filter(([a]) => !(a in o.before)));
  const second = startTraffic(late, { users: o.users, workers: o.workers });
  const offset = t1;
  await Promise.all([
    first.until(t1, Object.keys(o.after).some((a) => a in o.before) ? window : 0),
    second.until(0, window),
  ]);
  const ops: Op[] = [
    ...(await first.stop()),
    ...(await second.stop()).map((op) => ({ ...op, start: op.start + offset })),
  ];
  const pick = (app: string, from: number, to: number, n = Infinity) =>
    tally(
      ops
        .filter((op) => op.app === app && op.start >= from && op.start < to)
        .sort((a, b) => a.start - b.start)
        .slice(0, n),
    );
  return {
    during: Object.fromEntries(Object.keys(o.before).map((a) => [a, pick(a, t0, t1)])),
    after: Object.fromEntries(Object.keys(o.after).map((a) => [a, pick(a, t1, Infinity, window)])),
    migrationMs: t1 - t0,
  };
}
