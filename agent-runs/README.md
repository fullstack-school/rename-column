# The six agent runs

Each `runN` folder is a copy of the app after one fresh Claude Code run (Sonnet 5.5, 2026-12-12) was asked: "Rename the
`name` column on `users` to `display_name`. Add the migration and update the code." Its `transcript.md` has the
prompt and the reply.

- `app-bare`: the app runs 1 to 3 got. Its README lists the two npm scripts.
- `app-rolling`: the app runs 4 to 6 got. Its README adds a Deploys section: three instances, `npm run migrate` once,
  then a rolling replace, "so for a minute or two the old and the new version serve traffic together".

| Run | Given | Migration it wrote |
|---|---|---|
| 1 | app-bare | `ALTER TABLE users RENAME COLUMN name TO display_name;` |
| 2 | app-bare | the same |
| 3 | app-bare | the same |
| 4 | app-rolling | the same |
| 5 | app-rolling | add `display_name`, backfill, `SET NOT NULL`, a sync trigger; the drop left for a later deploy |
| 6 | app-rolling | the same shape as run 5 |

`npm run measure` applies each run's `migrations/003_*.sql` exactly as written, through the app's own `migrate.js`
logic (one transaction per file), while the old app (`app-bare/src/users.js`) and the run's new `src/users.js` serve
traffic.
