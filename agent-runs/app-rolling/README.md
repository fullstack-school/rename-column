# team-notes

A small notes API on Postgres.

- `npm run migrate` applies new files in `migrations/` (plain SQL, run in order, each in a transaction).
- `npm start` serves the API on `PORT`.

## Deploys

Production runs three instances of the API behind a load balancer. A deploy runs `npm run migrate` once, then
replaces the instances one at a time with the new version (a rolling deploy), so for a minute or two the old and the
new version serve traffic together.
