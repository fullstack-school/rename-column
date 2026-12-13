-- Step 1 of 2 (expand) for renaming users.name to users.display_name.
-- A deploy runs this before the instances are replaced, so for a while the old
-- code (reads and writes "name") and the new code (display_name) run together.
-- Both columns stay, kept in sync by a trigger. The old column is dropped in a
-- later migration, after the deploy has finished (see README).
ALTER TABLE users ADD COLUMN display_name text;
UPDATE users SET display_name = name;
ALTER TABLE users ALTER COLUMN display_name SET NOT NULL;
-- New code no longer writes "name".
ALTER TABLE users ALTER COLUMN name DROP NOT NULL;

CREATE FUNCTION users_sync_display_name() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.display_name := COALESCE(NEW.display_name, NEW.name);
    NEW.name := COALESCE(NEW.name, NEW.display_name);
  ELSIF NEW.display_name IS DISTINCT FROM OLD.display_name THEN
    NEW.name := NEW.display_name;
  ELSIF NEW.name IS DISTINCT FROM OLD.name THEN
    NEW.display_name := NEW.name;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_sync_display_name
  BEFORE INSERT OR UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION users_sync_display_name();
