CREATE TABLE tree_content_artifacts (
  namespace text NOT NULL CHECK (namespace IN ('md','xml','blob')),
  id text NOT NULL,
  locators jsonb NOT NULL,
  checksum text NOT NULL,
  bytes integer NOT NULL CHECK (bytes BETWEEN 0 AND 67108864),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (namespace, id)
);
