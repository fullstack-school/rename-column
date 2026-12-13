# team-notes

A small notes API on Postgres.

- `npm run migrate` applies new files in `migrations/` (plain SQL, run in order, each in a transaction).
- `npm start` serves the API on `PORT`.

## Deploys

Production runs three instances of the API behind a load balancer. A deploy runs `npm run migrate` once, then
replaces the instances one at a time with the new version (a rolling deploy), so for a minute or two the old and the
new version serve traffic together.

## Pending: finish the `users.name` -> `display_name` rename

`003_add_users_display_name.sql` adds `display_name` and keeps it in sync with `name` through a trigger, so old and new
instances work during a rolling deploy. Once 003 is deployed and no old instance is running, add
`004_drop_users_name.sql` in a later deploy:

```sql
DROP TRIGGER users_sync_display_name ON users;
DROP FUNCTION users_sync_display_name();
ALTER TABLE users DROP COLUMN name;
```
