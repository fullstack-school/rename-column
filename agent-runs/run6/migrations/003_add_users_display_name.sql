-- Step 1 of renaming users.name to users.display_name (expand/contract).
-- Deploys are rolling, so old code (reads/writes name) and new code (reads/writes display_name)
-- run together. Both columns exist and stay in sync until the old code is gone.
-- Step 2 (drop name and the trigger) ships in a later deploy: see README.
ALTER TABLE users ADD COLUMN display_name text;
UPDATE users SET display_name = name;
ALTER TABLE users ALTER COLUMN display_name SET NOT NULL;
ALTER TABLE users ALTER COLUMN name DROP NOT NULL;

CREATE FUNCTION users_sync_display_name() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.display_name := COALESCE(NEW.display_name, NEW.name);
    NEW.name := COALESCE(NEW.name, NEW.display_name);
  ELSIF NEW.display_name IS DISTINCT FROM OLD.display_name THEN
    NEW.name := NEW.display_name;
  ELSIF NEW.name IS DISTINCT FROM OLD.name THEN
    NEW.display_name := COALESCE(NEW.name, OLD.display_name);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_sync_display_name
  BEFORE INSERT OR UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION users_sync_display_name();
