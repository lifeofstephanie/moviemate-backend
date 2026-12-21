CREATE TABLE IF NOT EXISTS users (
  uid uuid PRIMARY KEY,
  email text,
  display_name text NOT NULL,
  created_at bigint NOT NULL,
  password_hash text,
  recovery_hash text,
  profile_image text,
  preferences jsonb,
  social_identity text UNIQUE
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_idx ON users (lower(email));
CREATE TABLE IF NOT EXISTS sessions (
  digest text PRIMARY KEY,
  uid uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  expires bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
CREATE INDEX IF NOT EXISTS session_owner ON sessions(uid);
CREATE TABLE IF NOT EXISTS watchlist (
  uid uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  media_type text NOT NULL CHECK (media_type IN ('movie','tv')),
  id bigint NOT NULL,
  category text NOT NULL CHECK (category IN ('toWatch','watching','watched')),
  added_at bigint NOT NULL,
  item jsonb NOT NULL,
  insertion_order bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY(uid, media_type, id)
);
CREATE TABLE IF NOT EXISTS oauth_requests (
  state text PRIMARY KEY,
  provider text NOT NULL,
  verifier text NOT NULL,
  expires bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS throttle (
  key text PRIMARY KEY,
  count integer NOT NULL,
  window_end bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS data_migrations (
  name text PRIMARY KEY,
  completed_at timestamptz NOT NULL DEFAULT now()
);
