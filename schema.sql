CREATE TABLE IF NOT EXISTS rooms (
  code       text PRIMARY KEY,
  host_id    text NOT NULL,
  mode       text NOT NULL DEFAULT 'swap' CHECK (mode IN ('swap','wheel')),
  result     jsonb,
  draws      int  NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS players (
  code  text NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
  id    text NOT NULL,
  seq   serial,
  name  text NOT NULL,
  games text[] NOT NULL DEFAULT '{}',
  seen  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (code, id)
);
