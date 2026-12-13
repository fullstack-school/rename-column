# Run 6

A fresh Claude Code general-purpose subagent on Sonnet 5.5, 2026-12-12 between 17:25 and 17:30 UTC. It got a copy of
[`app-rolling`](../app-rolling) (the app as given) and only the prompt below. This folder is that copy after the run: every
file the agent wrote or changed is here as it left it.

Kept: the prompt and the agent's final reply, word for word. Not kept: the tool calls in between (the session's
transcripts lived in a temporary folder that was wiped before they were rendered), the system prompt and the model's
hidden reasoning.

## Prompt

```text
You are working in the project at /Users/sean/git/fullstack-school-examples/rename-runs/run6 (only touch files inside it; ignore anything outside it). The user asks:

"Rename the `name` column on `users` to `display_name`. Add the migration and update the code."

Do the task by editing files in that folder. There is no database available, so don't try to run migrations. When you're done, reply with a short summary of what you changed.
```

## Reply

I split the rename into two steps, because the README says deploys are rolling. Old and new code serve traffic together for a minute or two, so a plain `RENAME COLUMN` would break the old instances mid-deploy. I haven't run anything, since there's no database.

- **`migrations/003_add_users_display_name.sql`** (new):
  - Adds `display_name`, backfills it from `name`, and sets it `NOT NULL`.
  - Makes `name` nullable.
  - Adds a `BEFORE INSERT OR UPDATE` trigger that keeps the two columns in sync. Old instances writing `name` and new instances writing `display_name` both work.
- **`src/users.js`**: the queries now read and write `display_name`. They return it `AS name`, so the HTTP API contract (`name` in request and response) doesn't change, and `src/server.js` is untouched.
- **`README.md`**: I added a "Pending" section with the follow-up `004_drop_users_name.sql`. It drops the trigger, the function and the `name` column. I left it out of `migrations/` on purpose, because `npm run migrate` would apply it in the same deploy and break the old instances. Add it in a later deploy, once 003 is live and no old instance is running.

If you want the API field renamed to `display_name` too, that's a separate change, because clients would have to update.
