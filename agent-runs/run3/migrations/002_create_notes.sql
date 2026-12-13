CREATE TABLE notes (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
