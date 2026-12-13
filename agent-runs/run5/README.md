# team-notes

A small notes API on Postgres.

- `npm run migrate` applies new files in `migrations/` (plain SQL, run in order, each in a transaction).
- `npm start` serves the API on `PORT`.

## Deploys

Production runs three instances of the API behind a load balancer. A deploy runs `npm run migrate` once, then
replaces the instances one at a time with the new version (a rolling deploy), so for a minute or two the old and the
new version serve traffic together.

## Renaming a column

Because of the rolling deploy, rename in two releases. Release 1 is `003_add_users_display_name.sql` plus code that
uses `display_name`; a trigger keeps `name` in sync for the old instances still running. Once release 1 is fully
deployed, release 2 adds a migration that drops the trigger, the function and the old column:

```sql
DROP TRIGGER users_sync_display_name ON users;
DROP FUNCTION users_sync_display_name();
ALTER TABLE users DROP COLUMN name;
```
